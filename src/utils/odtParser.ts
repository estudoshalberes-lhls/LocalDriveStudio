import { sanitizeHtmlContent } from './fileHelpers';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, Math.min(i + chunk, bytes.length))
    );
  }
  return btoa(binary);
}

function guessImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/png';
}

/**
 * Extracts and renders an OpenDocument Text (.odt) archive locally using JSZip + DOMParser.
 */
export async function parseOdtToSafeHtml(arrayBuffer: ArrayBuffer): Promise<{
  html: string;
  plainText: string;
  imageCount: number;
}> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(arrayBuffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Arquivo .odt inválido: content.xml ausente.');
  }
  const xmlText = await contentFile.async('text');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');

  const imageMap = new Map<string, string>();
  const pictureFiles = Object.keys(zip.files).filter(
    (name) =>
      name.startsWith('Pictures/') &&
      !zip.files[name].dir &&
      /\.(png|jpe?g|webp|gif)$/i.test(name)
  );
  for (const picPath of pictureFiles.slice(0, 40)) {
    const file = zip.file(picPath);
    if (!file) continue;
    const bytes = await file.async('uint8array');
    const mime = guessImageMime(picPath);
    imageMap.set(picPath, `data:${mime};base64,${uint8ToBase64(bytes)}`);
  }

  const plainChunks: string[] = [];

  const renderInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const local = el.localName;

    if (local === 's') {
      const count = Number(el.getAttribute('text:c') ?? '1');
      return '&nbsp;'.repeat(Math.min(12, Math.max(1, count)));
    }
    if (local === 'tab') return '&emsp;';
    if (local === 'line-break') return '<br/>';

    if (local === 'a') {
      const href = el.getAttribute('xlink:href') ?? '#';
      const inner = Array.from(el.childNodes).map(renderInline).join('');
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
    }

    if (local === 'frame') {
      const imgEl = Array.from(el.children).find((c) => c.localName === 'image');
      const href = imgEl?.getAttribute('xlink:href') ?? '';
      const dataUrl = imageMap.get(href);
      if (dataUrl) {
        return `<img src="${dataUrl}" alt="${escapeHtml(href)}" />`;
      }
      return '';
    }

    const inner = Array.from(el.childNodes).map(renderInline).join('');
    if (local === 'span') {
      const styleName = (el.getAttribute('text:style-name') ?? '').toLowerCase();
      if (styleName.includes('bold')) return `<strong>${inner}</strong>`;
      if (styleName.includes('italic')) return `<em>${inner}</em>`;
    }
    return inner;
  };

  const renderBlock = (el: Element): string => {
    const local = el.localName;
    if (local === 'h') {
      const lvl = Math.min(
        4,
        Math.max(1, Number(el.getAttribute('text:outline-level') ?? '1'))
      );
      const inner = Array.from(el.childNodes).map(renderInline).join('');
      plainChunks.push(el.textContent?.trim() ?? '');
      return `<h${lvl}>${inner || '<br/>'}</h${lvl}>`;
    }
    if (local === 'p') {
      const inner = Array.from(el.childNodes).map(renderInline).join('');
      const txt = el.textContent?.trim() ?? '';
      if (txt) plainChunks.push(txt);
      return `<p>${inner || '<br/>'}</p>`;
    }
    if (local === 'list') {
      const items = Array.from(el.children)
        .filter((c) => c.localName === 'list-item')
        .map((li) => {
          const liHtml = Array.from(li.children).map(renderBlock).join('');
          return `<li>${liHtml}</li>`;
        })
        .join('');
      return `<ul>${items}</ul>`;
    }
    if (local === 'table') {
      const rows = Array.from(el.children)
        .filter((c) => c.localName === 'table-row' || c.localName === 'table-header-rows')
        .flatMap((r) =>
          r.localName === 'table-header-rows'
            ? Array.from(r.children).filter((c) => c.localName === 'table-row')
            : [r]
        )
        .map((row) => {
          const cells = Array.from(row.children)
            .filter((c) => c.localName === 'table-cell')
            .map((cell) => {
              const cellHtml = Array.from(cell.children).map(renderBlock).join('');
              return `<td>${cellHtml || '&nbsp;'}</td>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table><tbody>${rows}</tbody></table>`;
    }
    if (local === 'section') {
      return Array.from(el.children).map(renderBlock).join('\n');
    }
    return '';
  };

  const bodyEl =
    xmlDoc.getElementsByTagName('office:text')[0] ??
    xmlDoc.getElementsByTagNameNS('*', 'text')[0] ??
    xmlDoc.documentElement;

  const htmlBlocks = Array.from(bodyEl.children).map(renderBlock).filter(Boolean);

  return {
    html: sanitizeHtmlContent(htmlBlocks.join('\n') || '<p><br/></p>'),
    plainText: plainChunks.join('\n'),
    imageCount: imageMap.size,
  };
}
