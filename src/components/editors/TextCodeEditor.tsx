import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import mermaid from 'mermaid';
import {
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Columns2,
  Copy,
  Eye,
  FileCode2,
  FolderTree,
  GitCompareArrows,
  Replace,
  Search,
  Sparkles,
  WrapText,
  X,
} from 'lucide-react';
import {
  readEntryAsDecodedText,
  readEntryTextSlice,
} from '../../services/fileSystem';
import { parseStructuredTreeInWorker } from '../../services/workerParser';
import {
  ENCODING_LABELS,
  type SupportedTextEncoding,
} from '../../utils/encoding';
import { formatBytes, sanitizeHtmlContent } from '../../utils/fileHelpers';
import type { TreeNodeData } from '../../utils/structuredTree';
import { isEventInActiveEditorPane, type BaseEditorProps, type EditorHandle } from './types';

type MarkdownMode = 'edit' | 'split' | 'preview';

const TREE_EXTENSIONS = new Set(['json', 'xml', 'html', 'htm', 'yaml', 'yml']);
const STREAM_TEXT_THRESHOLD_BYTES = 4 * 1024 * 1024;
const STREAM_INITIAL_BYTES = 1024 * 1024;
const STREAM_STEP_BYTES = 2 * 1024 * 1024;

function buildDomTreeNode(
  el: Element,
  path: string,
  indexInParent: number
): TreeNodeData {
  const nodePath = `${path}/${el.tagName}[${indexInParent}]`;
  const attrs: [string, string][] = Array.from(el.attributes).map((a) => [
    a.name,
    a.value,
  ]);
  const children: TreeNodeData[] = [];
  let childIdx = 0;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      children.push(buildDomTreeNode(child as Element, nodePath, childIdx++));
    } else if (child.nodeType === Node.TEXT_NODE) {
      const trimmed = child.textContent?.trim();
      if (trimmed) {
        children.push({
          id: `${nodePath}#text${childIdx++}`,
          key: '#text',
          path: `${nodePath}/#text`,
          valueType: 'string',
          displayValue: trimmed,
        });
      }
    }
  }
  return {
    id: nodePath,
    key: `<${el.tagName}>`,
    path: nodePath,
    valueType: 'element',
    attributes: attrs.length > 0 ? attrs : undefined,
    children,
  };
}

function parseDomStructuredTree(
  raw: string,
  ext: string
): { root: TreeNodeData | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { root: null, error: 'Documento vazio.' };
  try {
    if (ext === 'xml' || ext === 'html' || ext === 'htm') {
      const parser = new DOMParser();
      const mime = ext === 'xml' ? 'text/xml' : 'text/html';
      const doc = parser.parseFromString(trimmed, mime);
      if (ext === 'xml') {
        const parseErr = doc.querySelector('parsererror');
        if (parseErr) {
          return {
            root: null,
            error: parseErr.textContent?.trim() || 'XML inválido.',
          };
        }
      }
      const targetEl =
        ext === 'xml' ? doc.documentElement : doc.documentElement || doc.body;
      if (!targetEl) return { root: null, error: 'Nó raiz não encontrado.' };
      return { root: buildDomTreeNode(targetEl, '', 0), error: null };
    }
    return { root: null, error: 'Formato não suportado para árvore.' };
  } catch (err) {
    return {
      root: null,
      error:
        err instanceof Error ? err.message : 'Erro de sintaxe ao interpretar.',
    };
  }
}

function nodeMatchesFilter(node: TreeNodeData, filter: string): boolean {
  if (!filter) return true;
  const f = filter.toLowerCase();
  if (
    node.key.toLowerCase().includes(f) ||
    node.displayValue?.toLowerCase().includes(f) ||
    node.attributes?.some(
      ([k, v]) => k.toLowerCase().includes(f) || v.toLowerCase().includes(f)
    )
  ) {
    return true;
  }
  return Boolean(node.children?.some((c) => nodeMatchesFilter(c, filter)));
}

function StructuredTreeNode({
  node,
  depth,
  expandSignal,
  filterQuery,
  onCopyPath,
}: {
  node: TreeNodeData;
  depth: number;
  expandSignal: { mode: 'expand' | 'collapse'; seq: number };
  filterQuery: string;
  onCopyPath: (text: string) => void;
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const [expanded, setExpanded] = useState(depth < 2);

  useEffect(() => {
    if (expandSignal.seq > 0) {
      setExpanded(expandSignal.mode === 'expand');
    }
  }, [expandSignal]);

  useEffect(() => {
    if (filterQuery.trim()) {
      setExpanded(true);
    }
  }, [filterQuery]);

  if (!nodeMatchesFilter(node, filterQuery.trim())) {
    return null;
  }

  const valueColor =
    node.valueType === 'string'
      ? 'text-emerald-700 dark:text-emerald-400'
      : node.valueType === 'number'
        ? 'text-amber-600 dark:text-amber-400'
        : node.valueType === 'boolean'
          ? 'text-blue-600 dark:text-blue-400'
          : 'text-slate-400 dark:text-slate-500 italic';

  return (
    <div className="select-text">
      <div
        className="group flex items-center gap-1.5 py-1 px-2 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/70 text-xs font-mono"
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
            aria-label={expanded ? 'Recolher nó' : 'Expandir nó'}
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}

        <span
          className={`font-semibold shrink-0 ${
            node.valueType === 'element'
              ? 'text-indigo-600 dark:text-indigo-400'
              : 'text-sky-700 dark:text-sky-300'
          }`}
        >
          {node.key}
        </span>

        {node.attributes && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {node.attributes.map(([k, v]) => `${k}="${v}"`).join(' ')}
          </span>
        )}

        {hasChildren ? (
          <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
            {node.valueType === 'array'
              ? `[${node.children!.length}]`
              : node.valueType === 'object'
                ? `{${node.children!.length}}`
                : `(${node.children!.length})`}
          </span>
        ) : (
          <>
            <span className="text-slate-400">:</span>
            <span className={`truncate max-w-xl ${valueColor}`}>
              {node.valueType === 'string'
                ? `"${node.displayValue ?? ''}"`
                : node.displayValue ?? ''}
            </span>
          </>
        )}

        <button
          type="button"
          onClick={() =>
            onCopyPath(
              node.displayValue !== undefined ? node.displayValue : node.path
            )
          }
          className="ml-auto p-1 rounded text-slate-400 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity shrink-0"
          title={`Copiar ${node.displayValue !== undefined ? 'valor' : 'caminho'} (${node.path})`}
        >
          <Copy className="w-3 h-3" />
        </button>
      </div>

      {hasChildren && expanded && (
        <div>
          {node.children!.map((child) => (
            <StructuredTreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              expandSignal={expandSignal}
              filterQuery={filterQuery}
              onCopyPath={onCopyPath}
            />
          ))}
        </div>
      )}
    </div>
  );
}

type TokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'tag'
  | 'property';

interface CodeToken {
  text: string;
  kind: TokenKind;
}

const CODE_EXTENSIONS = new Set([
  'js',
  'jsx',
  'ts',
  'tsx',
  'json',
  'html',
  'htm',
  'xml',
  'css',
  'scss',
  'py',
  'sql',
  'sh',
  'bash',
  'yaml',
  'yml',
]);

const KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'import',
  'export',
  'from',
  'default',
  'async',
  'await',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'class',
  'extends',
  'interface',
  'type',
  'enum',
  'true',
  'false',
  'null',
  'undefined',
  'def',
  'elif',
  'None',
  'True',
  'False',
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'TABLE',
  'ORDER',
  'BY',
  'GROUP',
]);

function tokenizeLine(line: string, ext: string): CodeToken[] {
  if (!line) return [{ text: '', kind: 'plain' }];
  const tokens: CodeToken[] = [];
  const isJson = ext === 'json';
  const isHtml = ext === 'html' || ext === 'htm' || ext === 'xml';
  const isPy = ext === 'py' || ext === 'sh' || ext === 'bash' || ext === 'yaml' || ext === 'yml';

  let i = 0;
  while (i < line.length) {
    // Line comments
    if (
      (!isJson && line.slice(i, i + 2) === '//') ||
      (isPy && line[i] === '#') ||
      (ext === 'sql' && line.slice(i, i + 2) === '--')
    ) {
      tokens.push({ text: line.slice(i), kind: 'comment' });
      break;
    }

    // Strings
    if (line[i] === '"' || line[i] === "'" || line[i] === '`') {
      const quote = line[i];
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      const str = line.slice(i, j);
      const after = line.slice(j).trimStart();
      const kind: TokenKind =
        isJson && quote === '"' && after.startsWith(':')
          ? 'property'
          : 'string';
      tokens.push({ text: str, kind });
      i = j;
      continue;
    }

    // HTML/XML tags
    if (isHtml && line[i] === '<') {
      const end = line.indexOf('>', i);
      if (end !== -1) {
        tokens.push({ text: line.slice(i, end + 1), kind: 'tag' });
        i = end + 1;
        continue;
      }
    }

    // Numbers
    const numMatch = /^\b\d+(?:\.\d+)?\b/.exec(line.slice(i));
    if (numMatch) {
      tokens.push({ text: numMatch[0], kind: 'number' });
      i += numMatch[0].length;
      continue;
    }

    // Identifiers / keywords
    const idMatch = /^[A-Za-z_$][A-Za-z0-9_$-]*/.exec(line.slice(i));
    if (idMatch) {
      const word = idMatch[0];
      const kind: TokenKind =
        KEYWORDS.has(word) || (ext === 'sql' && KEYWORDS.has(word.toUpperCase()))
          ? 'keyword'
          : 'plain';
      tokens.push({ text: word, kind });
      i += word.length;
      continue;
    }

    tokens.push({ text: line[i], kind: 'plain' });
    i++;
  }

  return tokens;
}

const TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: 'text-slate-900 dark:text-slate-100',
  keyword: 'text-blue-600 dark:text-blue-400 font-medium',
  string: 'text-emerald-700 dark:text-emerald-400',
  comment: 'text-slate-400 dark:text-slate-500 italic',
  number: 'text-amber-600 dark:text-amber-400',
  tag: 'text-indigo-600 dark:text-indigo-400',
  property: 'text-sky-700 dark:text-sky-300',
};

interface DiffLine {
  type: 'same' | 'added' | 'removed';
  oldNum: number | null;
  newNum: number | null;
  text: string;
}

function computeLineDiff(original: string, current: string): DiffLine[] {
  const a = original.split('\n');
  const b = current.split('\n');

  // Guard LCS DP for very large files
  if (a.length * b.length > 120_000) {
    const simple: DiffLine[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] === b[i]) {
        simple.push({ type: 'same', oldNum: i + 1, newNum: i + 1, text: a[i] });
      } else {
        if (i < a.length) {
          simple.push({ type: 'removed', oldNum: i + 1, newNum: null, text: a[i] });
        }
        if (i < b.length) {
          simple.push({ type: 'added', oldNum: null, newNum: i + 1, text: b[i] });
        }
      }
    }
    return simple;
  }

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: 'same', oldNum: i + 1, newNum: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'removed', oldNum: i + 1, newNum: null, text: a[i] });
      i++;
    } else {
      result.push({ type: 'added', oldNum: null, newNum: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: 'removed', oldNum: i + 1, newNum: null, text: a[i] });
    i++;
  }
  while (j < n) {
    result.push({ type: 'added', oldNum: null, newNum: j + 1, text: b[j] });
    j++;
  }
  return result;
}

export const TextCodeEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function TextCodeEditor({ entry, onDirtyChange, onError }, ref) {
    const ext = entry.extension.toLowerCase();
    const isMarkdown = ext === 'md' || ext === 'markdown';
    const isJson = ext === 'json';
    const supportsTree = TREE_EXTENSIONS.has(ext);
    const supportsHighlight = CODE_EXTENSIONS.has(ext);

    const [originalContent, setOriginalContent] = useState('');
    const [content, setContent] = useState('');
    const [loading, setLoading] = useState(true);
    const [wordWrap, setWordWrap] = useState(true);
    const [syntaxHighlight, setSyntaxHighlight] = useState(supportsHighlight);
    const [mdMode, setMdMode] = useState<MarkdownMode>('split');
    const [showDiff, setShowDiff] = useState(false);
    const [showTree, setShowTree] = useState(false);
    const [treeFilter, setTreeFilter] = useState('');
    const [treeExpandSignal, setTreeExpandSignal] = useState<{
      mode: 'expand' | 'collapse';
      seq: number;
    }>({ mode: 'expand', seq: 0 });
    const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
    const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
    const [formatError, setFormatError] = useState<string | null>(null);
    const [activeEncoding, setActiveEncoding] =
      useState<SupportedTextEncoding>('utf-8');
    const [detectedEncoding, setDetectedEncoding] =
      useState<SupportedTextEncoding>('utf-8');
    const [encodingOverride, setEncodingOverride] = useState<
      SupportedTextEncoding | undefined
    >(undefined);
    const [streamLimitBytes, setStreamLimitBytes] = useState<number>(
      STREAM_INITIAL_BYTES
    );
    const [forceFullLoad, setForceFullLoad] = useState(false);
    const [streamTruncated, setStreamTruncated] = useState(false);
    const [loadedBytes, setLoadedBytes] = useState(0);
    const [totalFileSize, setTotalFileSize] = useState(entry.size);
    const [parsedTree, setParsedTree] = useState<{
      root: TreeNodeData | null;
      error: string | null;
    }>({ root: null, error: null });

    // Find & Replace state
    const [findOpen, setFindOpen] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [replaceValue, setReplaceValue] = useState('');
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);

    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const gutterRef = useRef<HTMLDivElement>(null);
    const highlightRef = useRef<HTMLDivElement>(null);
    const findInputRef = useRef<HTMLInputElement>(null);
    const markdownPreviewRef = useRef<HTMLDivElement>(null);
    const [isDarkTheme, setIsDarkTheme] = useState(
      () =>
        typeof document !== 'undefined' &&
        document.documentElement.classList.contains('dark')
    );

    useEffect(() => {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
        return;
      }
      const rootEl = document.documentElement;
      const obs = new MutationObserver(() => {
        setIsDarkTheme(rootEl.classList.contains('dark'));
      });
      obs.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
      return () => obs.disconnect();
    }, []);

    useEffect(() => {
      setEncodingOverride(undefined);
      setStreamLimitBytes(STREAM_INITIAL_BYTES);
      setForceFullLoad(false);
    }, [entry.path]);

    useEffect(() => {
      let cancelled = false;
      async function loadText() {
        setLoading(true);
        setFormatError(null);
        try {
          const useStreamSlice =
            !forceFullLoad && entry.size > STREAM_TEXT_THRESHOLD_BYTES;
          const res = useStreamSlice
            ? await readEntryTextSlice(entry, streamLimitBytes, encodingOverride)
            : await readEntryAsDecodedText(entry, encodingOverride);
          if (cancelled) return;
          setOriginalContent(res.text);
          setContent(res.text);
          setActiveEncoding(res.encoding);
          setDetectedEncoding(res.detectedEncoding);
          setStreamTruncated(res.truncated);
          setLoadedBytes(res.loadedBytes);
          setTotalFileSize(res.totalSize);
          onDirtyChange(false);
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Não foi possível ler o arquivo de texto: ${err.message}`
                : 'Erro ao ler arquivo de texto.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }
      void loadText();
      return () => {
        cancelled = true;
      };
    }, [
      encodingOverride,
      entry,
      forceFullLoad,
      onDirtyChange,
      onError,
      streamLimitBytes,
    ]);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          setOriginalContent(content);
          return content;
        },
      }),
      [content]
    );

    // Keyboard shortcuts Ctrl+F / Ctrl+H inside editor
    useEffect(() => {
      const handleKey = (e: KeyboardEvent) => {
        if (!isEventInActiveEditorPane(textareaRef.current, e.target)) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setFindOpen(true);
          setTimeout(() => findInputRef.current?.focus(), 0);
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
          e.preventDefault();
          setFindOpen(true);
          setTimeout(() => findInputRef.current?.focus(), 0);
        }
      };
      window.addEventListener('keydown', handleKey);
      return () => window.removeEventListener('keydown', handleKey);
    }, []);

    const lines = useMemo(() => content.split('\n'), [content]);

    const matchOffsets = useMemo<number[]>(() => {
      if (!findQuery) return [];
      const haystack = caseSensitive ? content : content.toLowerCase();
      const needle = caseSensitive ? findQuery : findQuery.toLowerCase();
      const offsets: number[] = [];
      let pos = 0;
      while (pos <= haystack.length - needle.length && offsets.length < 2000) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) break;
        offsets.push(idx);
        pos = idx + Math.max(1, needle.length);
      }
      return offsets;
    }, [caseSensitive, content, findQuery]);

    const jumpToMatch = useCallback(
      (idx: number) => {
        if (matchOffsets.length === 0 || !textareaRef.current) return;
        const wrapped =
          ((idx % matchOffsets.length) + matchOffsets.length) %
          matchOffsets.length;
        setActiveMatchIdx(wrapped);
        const start = matchOffsets[wrapped];
        const el = textareaRef.current;
        el.focus();
        el.setSelectionRange(start, start + findQuery.length);
        // Approximate scroll line
        const linesBefore = content.slice(0, start).split('\n').length - 1;
        el.scrollTop = Math.max(0, linesBefore * 24 - 100);
      },
      [content, findQuery.length, matchOffsets]
    );

    const handleReplaceCurrent = () => {
      if (matchOffsets.length === 0) return;
      const safeIdx = Math.min(activeMatchIdx, matchOffsets.length - 1);
      const start = matchOffsets[safeIdx];
      const next =
        content.slice(0, start) +
        replaceValue +
        content.slice(start + findQuery.length);
      setContent(next);
      onDirtyChange(true);
    };

    const handleReplaceAll = () => {
      if (!findQuery || matchOffsets.length === 0) return;
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
      const next = content.replace(regex, () => replaceValue);
      setContent(next);
      onDirtyChange(true);
    };

    const renderedMarkdown = useMemo(() => {
      if (!isMarkdown) return '';
      const raw = marked.parse(content, { async: false });
      return sanitizeHtmlContent(typeof raw === 'string' ? raw : '');
    }, [content, isMarkdown]);

    // Render Mermaid fenced code blocks (```mermaid) inside Markdown preview into safe SVGs
    useEffect(() => {
      if (!isMarkdown || mdMode === 'edit' || showDiff) return;
      const container = markdownPreviewRef.current;
      if (!container) return;

      const codeBlocks = Array.from(
        container.querySelectorAll('pre > code.language-mermaid')
      );
      if (codeBlocks.length === 0) return;

      let cancelled = false;
      mermaid.initialize({
        startOnLoad: false,
        theme: isDarkTheme ? 'dark' : 'default',
        securityLevel: 'strict',
      });

      void (async () => {
        for (let idx = 0; idx < codeBlocks.length; idx++) {
          if (cancelled) return;
          const codeEl = codeBlocks[idx];
          const preEl = codeEl.parentElement;
          const diagramSource = codeEl.textContent?.trim() ?? '';
          if (!preEl || !diagramSource) continue;

          const wrapper = document.createElement('div');
          wrapper.className =
            'my-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 overflow-x-auto flex justify-center';
          try {
            const renderId = `ld-mermaid-${Date.now()}-${idx}`;
            const { svg } = await mermaid.render(renderId, diagramSource);
            if (cancelled) return;
            wrapper.innerHTML = DOMPurify.sanitize(svg, {
              USE_PROFILES: { svg: true, html: true },
            });
          } catch (err) {
            if (cancelled) return;
            wrapper.className =
              'my-4 p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 font-mono';
            wrapper.textContent =
              err instanceof Error
                ? `Erro no diagrama Mermaid: ${err.message}`
                : 'Erro ao renderizar diagrama Mermaid.';
          }
          preEl.replaceWith(wrapper);
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [isDarkTheme, isMarkdown, mdMode, renderedMarkdown, showDiff]);

    useEffect(() => {
      if (!showTree || !supportsTree) {
        setParsedTree({ root: null, error: null });
        return;
      }
      if (ext === 'xml' || ext === 'html' || ext === 'htm') {
        setParsedTree(parseDomStructuredTree(content, ext));
        return;
      }
      const ac = new AbortController();
      void parseStructuredTreeInWorker(ext, content, ac.signal)
        .then((res) => {
          if (!ac.signal.aborted) setParsedTree(res);
        })
        .catch(() => {
          // ignored when aborted
        });
      return () => ac.abort();
    }, [content, ext, showTree, supportsTree]);

    const diffLines = useMemo(
      () => (showDiff ? computeLineDiff(originalContent, content) : []),
      [content, originalContent, showDiff]
    );

    const diffStats = useMemo(() => {
      let added = 0;
      let removed = 0;
      for (const d of diffLines) {
        if (d.type === 'added') added++;
        else if (d.type === 'removed') removed++;
      }
      return { added, removed };
    }, [diffLines]);

    const highlightedLines = useMemo(() => {
      if (!syntaxHighlight || lines.length > 2500) return null;
      return lines.map((line) => tokenizeLine(line, ext));
    }, [ext, lines, syntaxHighlight]);

    const updateCursor = () => {
      const el = textareaRef.current;
      if (!el) return;
      const before = el.value.slice(0, el.selectionStart);
      const split = before.split('\n');
      setCursorPos({
        line: split.length,
        col: split[split.length - 1].length + 1,
      });
    };

    const handleScroll = () => {
      const el = textareaRef.current;
      if (!el) return;
      if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
      if (highlightRef.current) {
        highlightRef.current.scrollTop = el.scrollTop;
        highlightRef.current.scrollLeft = el.scrollLeft;
      }
    };

    const handleFormatJson = () => {
      try {
        const parsed = JSON.parse(content);
        const pretty = JSON.stringify(parsed, null, 2);
        setContent(pretty);
        setFormatError(null);
        onDirtyChange(true);
      } catch (err) {
        setFormatError(
          err instanceof Error ? `JSON inválido: ${err.message}` : 'JSON inválido.'
        );
      }
    };

    if (loading) {
      return (
        <div className="p-6 space-y-2 animate-pulse">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="h-4 bg-slate-200 dark:bg-slate-800 rounded"
              style={{ width: `${55 + ((idx * 17) % 40)}%` }}
            />
          ))}
        </div>
      );
    }

    const useOverlayHighlight = Boolean(highlightedLines) && !wordWrap;

    return (
      <div className="flex flex-col h-full bg-white dark:bg-slate-950">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80">
          <div className="flex flex-wrap items-center gap-1.5">
            {isMarkdown && !showDiff && (
              <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setMdMode('edit')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded ${
                    mdMode === 'edit'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>Código</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMdMode('split')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded ${
                    mdMode === 'split'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>Dividido</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMdMode('preview')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded ${
                    mdMode === 'preview'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Prévia</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setFindOpen((o) => !o);
                setTimeout(() => findInputRef.current?.focus(), 0);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                findOpen
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
              title="Localizar e substituir (Ctrl+F / Ctrl+H)"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Localizar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowDiff((d) => {
                  const next = !d;
                  if (next) setShowTree(false);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showDiff
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
              title="Comparar alterações não salvas linha a linha"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>Diff</span>
            </button>

            {supportsTree && (
              <button
                type="button"
                onClick={() => {
                  setShowTree((t) => {
                    const next = !t;
                    if (next) setShowDiff(false);
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  showTree
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
                title="Inspecionar estrutura hierárquica em árvore (JSON/XML/YAML)"
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>Árvore</span>
              </button>
            )}

            {supportsHighlight && (
              <button
                type="button"
                onClick={() => {
                  const next = !syntaxHighlight;
                  setSyntaxHighlight(next);
                  if (next) setWordWrap(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  syntaxHighlight && !wordWrap
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
                title="Ativar realce de sintaxe (desativa quebra automática)"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Realce</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setWordWrap((w) => !w)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                wordWrap
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <WrapText className="w-3.5 h-3.5" />
              <span>Quebra</span>
            </button>

            {isJson && (
              <button
                type="button"
                onClick={handleFormatJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Braces className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Formatar JSON</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <select
              value={activeEncoding}
              onChange={(e) =>
                setEncodingOverride(e.target.value as SupportedTextEncoding)
              }
              title="Codificação do arquivo (alterar reinterpreta os bytes do disco)"
              aria-label="Codificação de caracteres"
              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none"
            >
              {(Object.keys(ENCODING_LABELS) as SupportedTextEncoding[]).map(
                (enc) => (
                  <option key={enc} value={enc}>
                    {ENCODING_LABELS[enc]}
                    {enc === detectedEncoding && !encodingOverride
                      ? ' (auto)'
                      : ''}
                  </option>
                )
              )}
            </select>
            <span>·</span>
            <span>
              Ln {cursorPos.line}, Col {cursorPos.col}
            </span>
            <span>·</span>
            <span>{lines.length} linhas</span>
          </div>
        </div>

        {streamTruncated && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
            <span>
              Arquivo grande ({formatBytes(totalFileSize)}) — exibindo{' '}
              <strong className="tabular-nums">{formatBytes(loadedBytes)}</strong>{' '}
              em leitura rápida (edição bloqueada para evitar truncamento).
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setStreamLimitBytes((prev) => prev + STREAM_STEP_BYTES)
                }
                className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-100 hover:bg-amber-100/60 font-medium"
              >
                Carregar +2 MB
              </button>
              <button
                type="button"
                onClick={() => setForceFullLoad(true)}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium"
              >
                Carregar completo para editar
              </button>
            </div>
          </div>
        )}

        {/* Find & Replace Bar */}
        {findOpen && !showDiff && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            <div className="flex items-center gap-1.5">
              <input
                ref={findInputRef}
                type="text"
                value={findQuery}
                onChange={(e) => {
                  setFindQuery(e.target.value);
                  setActiveMatchIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx + 1);
                  }
                }}
                placeholder="Localizar..."
                className="w-44 px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setCaseSensitive((c) => !c)}
                className={`px-2 py-1 text-xs font-mono rounded-md border ${
                  caseSensitive
                    ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
                title="Diferenciar maiúsculas/minúsculas"
              >
                Aa
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums min-w-[54px] text-center">
                {findQuery
                  ? matchOffsets.length > 0
                    ? `${Math.min(activeMatchIdx + 1, matchOffsets.length)}/${matchOffsets.length}`
                    : '0/0'
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => jumpToMatch(activeMatchIdx - 1)}
                disabled={matchOffsets.length === 0}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
                title="Anterior"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpToMatch(activeMatchIdx + 1)}
                disabled={matchOffsets.length === 0}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
                title="Próximo"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <Replace className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={replaceValue}
                onChange={(e) => setReplaceValue(e.target.value)}
                placeholder="Substituir por..."
                className="w-40 px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                disabled={matchOffsets.length === 0}
                onClick={handleReplaceCurrent}
                className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
              >
                Substituir
              </button>
              <button
                type="button"
                disabled={matchOffsets.length === 0}
                onClick={handleReplaceAll}
                className="px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white whitespace-nowrap"
              >
                Todos
              </button>
            </div>

            <button
              type="button"
              onClick={() => setFindOpen(false)}
              className="ml-auto p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Fechar barra de busca"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {formatError && (
          <div className="px-4 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900">
            {formatError}
          </div>
        )}

        {/* Diff View vs Structured Tree View vs Editor Split */}
        {showTree && supportsTree ? (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder="Filtrar chave ou valor na árvore..."
                  className="w-56 px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() =>
                    setTreeExpandSignal((s) => ({ mode: 'expand', seq: s.seq + 1 }))
                  }
                  className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  Expandir tudo
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTreeExpandSignal((s) => ({ mode: 'collapse', seq: s.seq + 1 }))
                  }
                  className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  Recolher tudo
                </button>
              </div>
              {copiedNotice && (
                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  {copiedNotice}
                </span>
              )}
            </div>
            <div className="flex-1 overflow-auto p-3 bg-white dark:bg-slate-950">
              {parsedTree.error ? (
                <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 font-mono">
                  {parsedTree.error}
                </div>
              ) : parsedTree.root ? (
                <StructuredTreeNode
                  node={parsedTree.root}
                  depth={0}
                  expandSignal={treeExpandSignal}
                  filterQuery={treeFilter}
                  onCopyPath={(text) => {
                    void navigator.clipboard?.writeText(text);
                    setCopiedNotice('Copiado para a área de transferência');
                    window.setTimeout(() => setCopiedNotice(null), 1800);
                  }}
                />
              ) : null}
            </div>
          </div>
        ) : showDiff ? (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Comparação com última versão salva no HD
              </span>
              <span className="tabular-nums space-x-3">
                <span className="text-emerald-600 dark:text-emerald-400">
                  +{diffStats.added} adicionadas
                </span>
                <span className="text-red-600 dark:text-red-400">
                  -{diffStats.removed} removidas
                </span>
              </span>
            </div>
            <div className="flex-1 overflow-auto font-mono text-xs leading-6">
              {diffStats.added === 0 && diffStats.removed === 0 ? (
                <div className="p-8 text-center text-slate-500 dark:text-slate-400">
                  Nenhuma diferença em relação ao conteúdo salvo no HD.
                </div>
              ) : (
                diffLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={`flex px-3 ${
                      line.type === 'added'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                        : line.type === 'removed'
                          ? 'bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                          : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="w-10 text-right pr-2 text-slate-400 select-none tabular-nums shrink-0">
                      {line.oldNum ?? ''}
                    </span>
                    <span className="w-10 text-right pr-2 text-slate-400 select-none tabular-nums shrink-0">
                      {line.newNum ?? ''}
                    </span>
                    <span className="w-5 select-none shrink-0 font-semibold">
                      {line.type === 'added'
                        ? '+'
                        : line.type === 'removed'
                          ? '-'
                          : ' '}
                    </span>
                    <span className="whitespace-pre flex-1">{line.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {(!isMarkdown || mdMode !== 'preview') && (
              <div
                className={`flex flex-1 min-w-0 min-h-0 ${
                  isMarkdown && mdMode === 'split'
                    ? 'border-r border-slate-200 dark:border-slate-800'
                    : ''
                }`}
              >
                {/* Line number gutter */}
                <div
                  ref={gutterRef}
                  aria-hidden="true"
                  className="w-12 py-4 pr-3 text-right text-xs leading-6 text-slate-400 dark:text-slate-600 bg-slate-50 dark:bg-slate-900/60 border-r border-slate-200 dark:border-slate-800 select-none overflow-hidden tabular-nums shrink-0"
                >
                  {lines.map((_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>

                {/* Editor layer with optional XSS-safe React token syntax highlight */}
                <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
                  {useOverlayHighlight && highlightedLines && (
                    <div
                      ref={highlightRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 p-4 font-mono text-[13px] leading-6 whitespace-pre overflow-hidden"
                    >
                      {highlightedLines.map((lineTokens, lineIdx) => (
                        <div key={lineIdx} className="min-h-[1.5rem]">
                          {lineTokens.map((tok, tIdx) => (
                            <span key={tIdx} className={TOKEN_CLASSES[tok.kind]}>
                              {tok.text}
                            </span>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}

                  <textarea
                    ref={textareaRef}
                    value={content}
                    readOnly={streamTruncated}
                    onChange={(e) => {
                      if (streamTruncated) return;
                      setContent(e.target.value);
                      setFormatError(null);
                      onDirtyChange(true);
                    }}
                    onScroll={handleScroll}
                    onClick={updateCursor}
                    onKeyUp={updateCursor}
                    onKeyDown={(e) => {
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        const el = e.currentTarget;
                        const start = el.selectionStart;
                        const end = el.selectionEnd;
                        const next =
                          content.substring(0, start) +
                          '  ' +
                          content.substring(end);
                        setContent(next);
                        onDirtyChange(true);
                        requestAnimationFrame(() => {
                          el.selectionStart = el.selectionEnd = start + 2;
                        });
                      }
                    }}
                    spellCheck={false}
                    wrap={wordWrap ? 'soft' : 'off'}
                    className={`relative z-10 w-full h-full p-4 font-mono text-[13px] leading-6 focus:outline-none resize-none overflow-auto ${
                      useOverlayHighlight
                        ? 'bg-transparent text-transparent caret-slate-900 dark:caret-slate-100 whitespace-pre'
                        : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                    }`}
                  />
                </div>
              </div>
            )}

            {isMarkdown && mdMode !== 'edit' && (
              <div className="flex-1 min-w-0 overflow-y-auto p-6 sm:p-8 bg-white dark:bg-slate-950">
                <div
                  ref={markdownPreviewRef}
                  className="ld-prose max-w-3xl mx-auto text-slate-900 dark:text-slate-100"
                  dangerouslySetInnerHTML={{ __html: renderedMarkdown }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
