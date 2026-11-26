import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import DOMPurify from 'dompurify';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Minus,
  Plus,
} from 'lucide-react';
import { readEntryAsArrayBuffer } from '../../services/fileSystem';
import { loadEpubResumeMap, saveEpubResume } from '../../services/storage';
import type { LocalEntry } from '../../types/files';

interface EpubViewerProps {
  entry: LocalEntry;
  workspaceKey: string;
  onError: (message: string) => void;
}

interface EpubChapter {
  index: number;
  title: string;
  href: string;
  html: string;
}

type ReaderTheme = 'light' | 'sepia' | 'dark';

function resolveZipPath(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.split('#')[0].split('?')[0];
  if (!cleanRel) return baseDir;
  const combined = baseDir ? `${baseDir}/${cleanRel}` : cleanRel;
  const parts: string[] = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

export function EpubViewer({ entry, workspaceKey, onError }: EpubViewerProps) {
  const [loading, setLoading] = useState(true);
  const [bookTitle, setBookTitle] = useState(entry.name);
  const [bookAuthor, setBookAuthor] = useState('');
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [tocOpen, setTocOpen] = useState(true);
  const [fontSize, setFontSize] = useState(17);
  const [fontFamily, setFontFamily] = useState<'serif' | 'sans'>('serif');
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>('light');

  const blobUrlsRef = useRef<string[]>([]);
  const scrollAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    blobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    blobUrlsRef.current = [];

    async function loadEpub() {
      setLoading(true);
      try {
        const buffer = await readEntryAsArrayBuffer(entry);
        if (cancelled) return;
        const zip = await JSZip.loadAsync(buffer);

        const containerFile = zip.file('META-INF/container.xml');
        if (!containerFile) {
          throw new Error('Arquivo EPUB inválido (META-INF/container.xml ausente).');
        }
        const containerXml = await containerFile.async('text');
        const parser = new DOMParser();
        const containerDoc = parser.parseFromString(containerXml, 'application/xml');
        const opfPath = containerDoc
          .querySelector('rootfile')
          ?.getAttribute('full-path');
        if (!opfPath) {
          throw new Error('Pacote OPF não encontrado dentro do EPUB.');
        }

        const opfFile = zip.file(opfPath);
        if (!opfFile) {
          throw new Error(`Arquivo OPF "${opfPath}" ausente no EPUB.`);
        }
        const opfXml = await opfFile.async('text');
        const opfDoc = parser.parseFromString(opfXml, 'application/xml');
        const opfDir = opfPath.includes('/')
          ? opfPath.slice(0, opfPath.lastIndexOf('/'))
          : '';

        const titleEl =
          opfDoc.getElementsByTagNameNS('*', 'title')[0] ??
          opfDoc.querySelector('title');
        const creatorEl =
          opfDoc.getElementsByTagNameNS('*', 'creator')[0] ??
          opfDoc.querySelector('creator');
        if (!cancelled) {
          setBookTitle(titleEl?.textContent?.trim() || entry.name);
          setBookAuthor(creatorEl?.textContent?.trim() || '');
        }

        // Manifest items
        const manifest = new Map<string, { href: string; mediaType: string }>();
        opfDoc.querySelectorAll('manifest > item').forEach((item) => {
          const id = item.getAttribute('id');
          const href = item.getAttribute('href');
          const mediaType = item.getAttribute('media-type') || '';
          if (id && href) {
            manifest.set(id, {
              href: resolveZipPath(opfDir, decodeURIComponent(href)),
              mediaType,
            });
          }
        });

        // Build blob URLs for images inside EPUB
        const imageBlobMap = new Map<string, string>();
        for (const item of manifest.values()) {
          if (item.mediaType.startsWith('image/')) {
            const zf = zip.file(item.href);
            if (zf) {
              const blob = await zf.async('blob');
              const typedBlob = new Blob([blob], { type: item.mediaType });
              const objUrl = URL.createObjectURL(typedBlob);
              blobUrlsRef.current.push(objUrl);
              imageBlobMap.set(item.href, objUrl);
            }
          }
        }

        // Parse optional NCX TOC titles
        const tocTitleByHref = new Map<string, string>();
        const ncxItem = Array.from(manifest.values()).find(
          (m) => m.mediaType === 'application/x-dtbncx+xml'
        );
        if (ncxItem) {
          const ncxFile = zip.file(ncxItem.href);
          if (ncxFile) {
            const ncxXml = await ncxFile.async('text');
            const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
            const ncxDir = ncxItem.href.includes('/')
              ? ncxItem.href.slice(0, ncxItem.href.lastIndexOf('/'))
              : '';
            ncxDoc.querySelectorAll('navPoint').forEach((pt) => {
              const label = pt.querySelector('navLabel > text')?.textContent?.trim();
              const src = pt.querySelector('content')?.getAttribute('src');
              if (label && src) {
                const resolved = resolveZipPath(ncxDir, decodeURIComponent(src));
                if (!tocTitleByHref.has(resolved)) {
                  tocTitleByHref.set(resolved, label);
                }
              }
            });
          }
        }

        // Spine order
        const spineRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'))
          .map((el) => el.getAttribute('idref'))
          .filter((id): id is string => Boolean(id));

        const parsedChapters: EpubChapter[] = [];
        for (let i = 0; i < spineRefs.length; i++) {
          const item = manifest.get(spineRefs[i]);
          if (!item) continue;
          const chapterFile = zip.file(item.href);
          if (!chapterFile) continue;
          const rawHtml = await chapterFile.async('text');
          const htmlDoc = parser.parseFromString(rawHtml, 'text/html');
          const chapterDir = item.href.includes('/')
            ? item.href.slice(0, item.href.lastIndexOf('/'))
            : '';

          // Rewrite image src / SVG xlink:href inside chapter to local blob URLs
          htmlDoc.querySelectorAll('img').forEach((img) => {
            const src = img.getAttribute('src');
            if (!src) return;
            const target = resolveZipPath(chapterDir, decodeURIComponent(src));
            const mapped = imageBlobMap.get(target);
            if (mapped) {
              img.setAttribute('src', mapped);
              img.setAttribute('loading', 'lazy');
            }
          });
          htmlDoc.querySelectorAll('image').forEach((svgImg) => {
            const href =
              svgImg.getAttribute('href') || svgImg.getAttribute('xlink:href');
            if (!href) return;
            const target = resolveZipPath(chapterDir, decodeURIComponent(href));
            const mapped = imageBlobMap.get(target);
            if (mapped) {
              svgImg.setAttribute('href', mapped);
            }
          });

          const headingTitle =
            htmlDoc.querySelector('h1, h2, h3, title')?.textContent?.trim() || '';
          const cleanBody = DOMPurify.sanitize(htmlDoc.body.innerHTML || rawHtml, {
            USE_PROFILES: { html: true, svg: true },
            FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style'],
            FORBID_ATTR: [
              'onerror',
              'onload',
              'onclick',
              'onmouseover',
              'style',
            ],
            ALLOWED_URI_REGEXP:
              /^(?:blob:|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|https?:|mailto:|#)/i,
          });

          parsedChapters.push({
            index: parsedChapters.length,
            title:
              tocTitleByHref.get(item.href) ||
              headingTitle ||
              `Capítulo ${parsedChapters.length + 1}`,
            href: item.href,
            html: cleanBody,
          });
        }

        if (parsedChapters.length === 0) {
          throw new Error('Nenhum capítulo legível foi encontrado neste EPUB.');
        }

        const resumeMap = await loadEpubResumeMap(workspaceKey);
        const saved = resumeMap[entry.path];

        if (!cancelled) {
          setChapters(parsedChapters);
          const startIdx =
            saved &&
            saved.chapterIndex >= 0 &&
            saved.chapterIndex < parsedChapters.length
              ? saved.chapterIndex
              : 0;
          setActiveChapterIdx(startIdx);
          if (saved && saved.scrollTop > 0) {
            setTimeout(() => {
              if (scrollAreaRef.current) {
                scrollAreaRef.current.scrollTop = saved.scrollTop;
              }
            }, 60);
          }
        }
      } catch (err) {
        if (!cancelled) {
          onError(
            err instanceof Error
              ? err.message
              : 'Não foi possível abrir este livro EPUB.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadEpub();
    return () => {
      cancelled = true;
      blobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      blobUrlsRef.current = [];
    };
  }, [entry, onError, workspaceKey]);

  const currentChapter = chapters[activeChapterIdx] ?? null;

  useEffect(() => {
    if (!currentChapter || !workspaceKey) return;
    const timer = window.setTimeout(() => {
      void saveEpubResume(workspaceKey, {
        path: entry.path,
        chapterIndex: activeChapterIdx,
        scrollTop: scrollAreaRef.current?.scrollTop ?? 0,
        updatedAt: Date.now(),
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [activeChapterIdx, currentChapter, entry.path, workspaceKey]);

  const themeClasses = useMemo(() => {
    if (readerTheme === 'sepia') {
      return {
        outer: 'bg-[#f4ecd8] text-[#3f3222]',
        prose: 'text-[#3f3222]',
        border: 'border-[#e2d4b7]',
      };
    }
    if (readerTheme === 'dark') {
      return {
        outer: 'bg-slate-950 text-slate-200',
        prose: 'text-slate-200',
        border: 'border-slate-800',
      };
    }
    return {
      outer: 'bg-white text-slate-800',
      prose: 'text-slate-800',
      border: 'border-slate-200',
    };
  }, [readerTheme]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 bg-white dark:bg-slate-950 text-slate-500 dark:text-slate-400">
        <Loader2 className="w-7 h-7 animate-spin text-violet-600" />
        <span className="text-xs font-medium">
          Extraindo capítulos e ilustrações de {entry.name}...
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950">
      {/* Reader Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setTocOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              tocOpen
                ? 'border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Sumário ({chapters.length})</span>
          </button>
          <div className="min-w-0 hidden sm:block">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[280px]">
              {bookTitle}
            </div>
            {bookAuthor && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[280px]">
                {bookAuthor}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Font size */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(13, s - 1))}
              className="p-1 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 rounded"
              title="Diminuir fonte"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200">
              {fontSize}px
            </span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(26, s + 1))}
              className="p-1 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 rounded"
              title="Aumentar fonte"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFontFamily((f) => (f === 'serif' ? 'sans' : 'serif'))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {fontFamily === 'serif' ? 'Serifa' : 'Sem Serifa'}
          </button>

          {/* Theme Switcher */}
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
            {(
              [
                ['light', 'Claro'],
                ['sepia', 'Sépia'],
                ['dark', 'Escuro'],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => setReaderTheme(t)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  readerTheme === t
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Chapter Prev / Next */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={activeChapterIdx <= 0}
              onClick={() => {
                setActiveChapterIdx((i) => Math.max(0, i - 1));
                scrollAreaRef.current?.scrollTo({ top: 0 });
              }}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              title="Capítulo anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 px-1">
              {activeChapterIdx + 1}/{chapters.length}
            </span>
            <button
              type="button"
              disabled={activeChapterIdx >= chapters.length - 1}
              onClick={() => {
                setActiveChapterIdx((i) => Math.min(chapters.length - 1, i + 1));
                scrollAreaRef.current?.scrollTo({ top: 0 });
              }}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              title="Próximo capítulo"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {tocOpen && (
          <aside className="w-64 sm:w-72 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-y-auto shrink-0 p-2.5 space-y-0.5">
            <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-violet-500" />
              <span>Capítulos</span>
            </div>
            {chapters.map((ch) => {
              const active = ch.index === activeChapterIdx;
              return (
                <button
                  key={`${ch.index}-${ch.href}`}
                  type="button"
                  onClick={() => {
                    setActiveChapterIdx(ch.index);
                    scrollAreaRef.current?.scrollTo({ top: 0 });
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center gap-2 ${
                    active
                      ? 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums w-5 shrink-0">
                    {ch.index + 1}
                  </span>
                  <span className="truncate">{ch.title}</span>
                </button>
              );
            })}
          </aside>
        )}

        <div
          ref={scrollAreaRef}
          onScroll={() => {
            if (!workspaceKey) return;
            void saveEpubResume(workspaceKey, {
              path: entry.path,
              chapterIndex: activeChapterIdx,
              scrollTop: scrollAreaRef.current?.scrollTop ?? 0,
              updatedAt: Date.now(),
            });
          }}
          className={`flex-1 overflow-y-auto p-6 sm:p-10 transition-colors ${themeClasses.outer}`}
        >
          {currentChapter && (
            <article
              style={{
                fontSize: `${fontSize}px`,
                lineHeight: 1.72,
                fontFamily:
                  fontFamily === 'serif'
                    ? 'Georgia, Cambria, "Times New Roman", Times, serif'
                    : 'system-ui, -apple-system, sans-serif',
              }}
              className={`max-w-3xl mx-auto ${themeClasses.prose} [&_img]:max-w-full [&_img]:h-auto [&_img]:mx-auto [&_img]:my-4 [&_img]:rounded-lg [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-3 [&_p]:mb-4`}
              dangerouslySetInnerHTML={{ __html: currentChapter.html }}
            />
          )}

          <div
            className={`max-w-3xl mx-auto mt-10 pt-5 border-t ${themeClasses.border} flex items-center justify-between gap-3 text-xs`}
          >
            <button
              type="button"
              disabled={activeChapterIdx <= 0}
              onClick={() => {
                setActiveChapterIdx((i) => Math.max(0, i - 1));
                scrollAreaRef.current?.scrollTo({ top: 0 });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-current/20 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-35"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Capítulo anterior</span>
            </button>
            <button
              type="button"
              disabled={activeChapterIdx >= chapters.length - 1}
              onClick={() => {
                setActiveChapterIdx((i) => Math.min(chapters.length - 1, i + 1));
                scrollAreaRef.current?.scrollTo({ top: 0 });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-current/20 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-35"
            >
              <span>Próximo capítulo</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
