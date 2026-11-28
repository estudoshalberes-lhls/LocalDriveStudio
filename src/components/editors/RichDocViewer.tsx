import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import {
  Copy,
  Download,
  FileText,
  Loader2,
  Printer,
  Search,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryAsDecodedText,
} from '../../services/fileSystem';
import { formatBytes } from '../../utils/fileHelpers';
import { parseOdtToSafeHtml } from '../../utils/odtParser';
import { parseRtfToSafeHtml } from '../../utils/rtfParser';
import type { BaseEditorProps, EditorHandle } from './types';

export const RichDocViewer = forwardRef<EditorHandle, BaseEditorProps>(
  function RichDocViewer({ entry, onDirtyChange, onError }, ref) {
    const [loading, setLoading] = useState(true);
    const [html, setHtml] = useState('');
    const [plainText, setPlainText] = useState('');
    const [formatLabel, setFormatLabel] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [copied, setCopied] = useState(false);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          return plainText;
        },
      }),
      [plainText]
    );

    useEffect(() => {
      let cancelled = false;
      async function loadDoc() {
        setLoading(true);
        onDirtyChange(false);
        try {
          const ext = entry.extension.toLowerCase();
          if (ext === 'odt' || entry.mimeType.includes('opendocument')) {
            const buf = await readEntryAsArrayBuffer(entry);
            const res = await parseOdtToSafeHtml(buf);
            if (cancelled) return;
            setHtml(res.html);
            setPlainText(res.plainText);
            setFormatLabel(
              res.imageCount > 0
                ? `OpenDocument (.odt) · ${res.imageCount} imagem(ns)`
                : 'OpenDocument (.odt)'
            );
          } else {
            const decoded = await readEntryAsDecodedText(entry, 'windows-1252');
            const res = parseRtfToSafeHtml(decoded.text);
            if (cancelled) return;
            setHtml(res.html);
            setPlainText(res.plainText);
            setFormatLabel('Rich Text Format (.rtf)');
          }
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Não foi possível ler o documento: ${err.message}`
                : 'Falha ao interpretar o documento.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }
      void loadDoc();
      return () => {
        cancelled = true;
      };
    }, [entry, onDirtyChange, onError]);

    const stats = useMemo(() => {
      const words = plainText.trim()
        ? plainText.trim().split(/\s+/).length
        : 0;
      const matches = searchQuery.trim()
        ? plainText
            .toLowerCase()
            .split(searchQuery.trim().toLowerCase()).length - 1
        : 0;
      return { words, matches };
    }, [plainText, searchQuery]);

    const handleCopyText = async () => {
      try {
        await navigator.clipboard.writeText(plainText);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      } catch {
        // ignore clipboard error
      }
    };

    const handleDownloadTxt = () => {
      const baseName = entry.name.replace(/\.[^.]+$/, '');
      downloadBlobAsFile(
        new Blob([plainText], { type: 'text/plain;charset=utf-8' }),
        `${baseName}.txt`
      );
    };

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-2 text-slate-500 dark:text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          <span className="text-sm">Lendo documento local...</span>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="font-medium">{formatLabel}</span>
            <span className="text-slate-400">·</span>
            <span className="tabular-nums">{stats.words} palavras</span>
            <span className="text-slate-400">·</span>
            <span className="tabular-nums">{formatBytes(entry.size)}</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar no texto..."
                className="pl-7 pr-7 py-1 text-xs rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 w-44"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Limpar busca"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {searchQuery.trim() && (
              <span className="text-[11px] text-slate-500 tabular-nums">
                {stats.matches} ocorrência(s)
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              {copied ? 'Copiado!' : 'Copiar texto'}
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar .txt
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir
            </button>
          </div>
        </div>

        {/* Document page canvas */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-10">
          <article
            className="max-w-3xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-sm px-8 sm:px-14 py-10 text-slate-800 dark:text-slate-100 leading-relaxed prose prose-sm sm:prose-base dark:prose-invert max-w-none [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:dark:border-slate-700 [&_td]:px-2.5 [&_td]:py-1.5 [&_img]:max-w-full [&_img]:rounded"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
    );
  }
);
