import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  X,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import { formatBytes, formatDate, getExtension } from '../utils/fileHelpers';

interface QuickLookModalProps {
  entry: LocalEntry;
  siblings: LocalEntry[];
  onNavigate: (nextEntry: LocalEntry) => void;
  onOpenFullEditor: (entry: LocalEntry) => void;
  onClose: () => void;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogg', 'ogv', 'mov', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'ts', 'tsx', 'js', 'jsx', 'css', 'html', 'htm',
  'xml', 'yml', 'yaml', 'csv', 'sql', 'py', 'sh', 'env', 'ini', 'log', 'toml', 'srt', 'vtt',
]);

export function QuickLookModal({
  entry,
  siblings,
  onNavigate,
  onOpenFullEditor,
  onClose,
}: QuickLookModalProps) {
  const [loading, setLoading] = useState(true);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ext = getExtension(entry.name);
  const fileSiblings = siblings.filter((s) => s.kind === 'file');
  const currentIdx = fileSiblings.findIndex((s) => s.path === entry.path);
  const prevEntry = currentIdx > 0 ? fileSiblings[currentIdx - 1] : null;
  const nextEntry =
    currentIdx >= 0 && currentIdx < fileSiblings.length - 1
      ? fileSiblings[currentIdx + 1]
      : null;

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    setLoading(true);
    setMediaUrl(null);
    setTextSnippet(null);
    setErrorMsg(null);

    const load = async () => {
      try {
        const file = await readEntryFile(entry);

        if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext) || ext === 'pdf') {
          createdUrl = URL.createObjectURL(file);
          if (active) setMediaUrl(createdUrl);
        } else if (TEXT_EXTS.has(ext) || file.type.startsWith('text/')) {
          const slice = file.slice(0, 120_000);
          const text = await slice.text();
          if (active) {
            setTextSnippet(
              file.size > 120_000
                ? `${text}\n\n… (prévia limitada aos primeiros 120 KB — pressione Enter para abrir completo)`
                : text
            );
          }
        }
      } catch (err) {
        if (active) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Não foi possível carregar a prévia.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [entry, ext]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onOpenFullEditor(entry);
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && prevEntry) {
        e.preventDefault();
        onNavigate(prevEntry);
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && nextEntry) {
        e.preventDefault();
        onNavigate(nextEntry);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [entry, nextEntry, onClose, onNavigate, onOpenFullEditor, prevEntry]);

  const isImg = IMAGE_EXTS.has(ext);
  const isVid = VIDEO_EXTS.has(ext);
  const isAud = AUDIO_EXTS.has(ext);
  const isPdf = ext === 'pdf';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${entry.name}`}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5 min-w-0">
            {isImg ? (
              <ImageIcon className="w-4 h-4 text-blue-500 shrink-0" />
            ) : isVid ? (
              <Film className="w-4 h-4 text-violet-500 shrink-0" />
            ) : isAud ? (
              <Music className="w-4 h-4 text-rose-500 shrink-0" />
            ) : textSnippet !== null ? (
              <FileCode2 className="w-4 h-4 text-emerald-500 shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {entry.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {formatBytes(entry.size)} · {formatDate(entry.lastModified)}
                {fileSiblings.length > 1 && currentIdx >= 0
                  ? ` · ${currentIdx + 1} de ${fileSiblings.length}`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {prevEntry && (
              <button
                type="button"
                onClick={() => onNavigate(prevEntry)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Arquivo anterior (← / ↑)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            {nextEntry && (
              <button
                type="button"
                onClick={() => onNavigate(nextEntry)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Próximo arquivo (→ / ↓)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenFullEditor(entry)}
              className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              title="Abrir no editor completo (Enter)"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Abrir completo</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Fechar (Espaço / Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="flex-1 min-h-[340px] max-h-[72vh] overflow-auto flex items-center justify-center bg-slate-100/70 dark:bg-slate-950/90 p-4">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span>Carregando Quick Look...</span>
            </div>
          ) : errorMsg ? (
            <div className="text-center space-y-2 max-w-md">
              <p className="text-sm text-red-600 dark:text-red-400 font-medium">{errorMsg}</p>
              <button
                type="button"
                onClick={() => onOpenFullEditor(entry)}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
              >
                Abrir no editor completo
              </button>
            </div>
          ) : isImg && mediaUrl ? (
            <img
              src={mediaUrl}
              alt={entry.name}
              className="max-w-full max-h-[66vh] object-contain rounded-lg shadow-md"
            />
          ) : isVid && mediaUrl ? (
            <video
              src={mediaUrl}
              controls
              autoPlay
              className="max-w-full max-h-[66vh] rounded-lg shadow-lg bg-black"
            />
          ) : isAud && mediaUrl ? (
            <div className="w-full max-w-md p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg text-center space-y-4">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <Music className="w-8 h-8" />
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {entry.name}
              </div>
              <audio src={mediaUrl} controls autoPlay className="w-full" />
            </div>
          ) : isPdf && mediaUrl ? (
            <iframe
              src={mediaUrl}
              title={entry.name}
              className="w-full h-[66vh] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
            />
          ) : textSnippet !== null ? (
            <pre className="w-full h-full max-h-[66vh] overflow-auto p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
              {textSnippet}
            </pre>
          ) : (
            <div className="text-center space-y-3 p-6 max-w-sm">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-200/80 dark:bg-slate-800 flex items-center justify-center text-slate-500 font-mono text-sm font-bold uppercase">
                .{ext || 'bin'}
              </div>
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {entry.name}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pressione <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">Enter</kbd> para abrir no leitor/editor dedicado (Word, Excel, FLV/FFmpeg.wasm, ZIP, EPUB).
              </p>
              <button
                type="button"
                onClick={() => onOpenFullEditor(entry)}
                className="h-9 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                Abrir no editor completo
              </button>
            </div>
          )}
        </div>

        {/* Hint Footer */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Quick Look instantâneo</span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">←/→</kbd> navegar ·{' '}
            <kbd className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">Enter</kbd> editar ·{' '}
            <kbd className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">Espaço</kbd> fechar
          </span>
        </div>
      </div>
    </div>
  );
}
