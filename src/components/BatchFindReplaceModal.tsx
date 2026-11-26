import { useMemo, useState } from 'react';
import {
  Check,
  Loader2,
  Replace,
  Search,
  X,
} from 'lucide-react';
import { readEntryAsText } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

const SEARCHABLE_TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'csv',
  'log',
  'html',
  'htm',
  'css',
  'scss',
  'js',
  'jsx',
  'ts',
  'tsx',
  'xml',
  'yaml',
  'yml',
  'sql',
  'py',
  'sh',
  'env',
  'ini',
  'toml',
  'svg',
]);

export interface BatchReplaceMatch {
  entry: LocalEntry;
  matchCount: number;
  previewLineNum: number;
  previewBefore: string;
  previewAfter: string;
}

interface BatchFindReplaceModalProps {
  entries: LocalEntry[];
  canMutate: boolean;
  onClose: () => void;
  onExecuteReplace: (params: {
    targets: LocalEntry[];
    pattern: string;
    replacement: string;
    isRegex: boolean;
    caseSensitive: boolean;
    wholeWord: boolean;
  }) => Promise<void>;
}

export function buildSearchRegex(
  pattern: string,
  opts: { isRegex: boolean; caseSensitive: boolean; wholeWord: boolean }
): RegExp {
  const source = opts.isRegex
    ? pattern
    : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wrapped = opts.wholeWord ? `\\b(?:${source})\\b` : source;
  const flags = opts.caseSensitive ? 'g' : 'gi';
  return new RegExp(wrapped, flags);
}

export function BatchFindReplaceModal({
  entries,
  canMutate,
  onClose,
  onExecuteReplace,
}: BatchFindReplaceModalProps) {
  const [pattern, setPattern] = useState('');
  const [replacement, setReplacement] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [regexError, setRegexError] = useState<string | null>(null);
  const [matches, setMatches] = useState<BatchReplaceMatch[] | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const candidateFiles = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.kind === 'file' &&
          SEARCHABLE_TEXT_EXTS.has(e.extension.toLowerCase()) &&
          e.size <= 5 * 1024 * 1024
      ),
    [entries]
  );

  const handleScan = async () => {
    if (!pattern) return;
    let testRe: RegExp;
    try {
      testRe = buildSearchRegex(pattern, { isRegex, caseSensitive, wholeWord });
      // Guard against empty zero-length match loops
      if (testRe.test('') && pattern === '') {
        setRegexError('Informe um padrão não vazio.');
        return;
      }
      setRegexError(null);
    } catch (err) {
      setRegexError(
        err instanceof Error ? `Regex inválida: ${err.message}` : 'Regex inválida.'
      );
      return;
    }

    setScanning(true);
    try {
      const found: BatchReplaceMatch[] = [];
      for (const fileEntry of candidateFiles) {
        try {
          const text = await readEntryAsText(fileEntry);
          const re = buildSearchRegex(pattern, {
            isRegex,
            caseSensitive,
            wholeWord,
          });
          let count = 0;
          let firstIdx = -1;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text)) !== null) {
            if (firstIdx === -1) firstIdx = m.index;
            count += 1;
            if (m[0].length === 0) {
              re.lastIndex += 1;
            }
            if (count > 10000) break;
          }
          if (count > 0 && firstIdx !== -1) {
            const beforeSlice = text.slice(0, firstIdx);
            const lineNum = beforeSlice.split('\n').length;
            const lineStart = beforeSlice.lastIndexOf('\n') + 1;
            const lineEndIdx = text.indexOf('\n', firstIdx);
            const lineText = text.slice(
              lineStart,
              lineEndIdx === -1 ? undefined : lineEndIdx
            );
            const lineRe = buildSearchRegex(pattern, {
              isRegex,
              caseSensitive,
              wholeWord,
            });
            const previewAfter = lineText.replace(lineRe, replacement);
            found.push({
              entry: fileEntry,
              matchCount: count,
              previewLineNum: lineNum,
              previewBefore: lineText.trim().slice(0, 140),
              previewAfter: previewAfter.trim().slice(0, 140),
            });
          }
        } catch {
          // Skip unreadable files
        }
      }
      setMatches(found);
      setSelectedPaths(new Set(found.map((f) => f.entry.path)));
    } finally {
      setScanning(false);
    }
  };

  const selectedMatches = useMemo(
    () => (matches ?? []).filter((m) => selectedPaths.has(m.entry.path)),
    [matches, selectedPaths]
  );

  const totalOccurrences = useMemo(
    () => selectedMatches.reduce((s, m) => s + m.matchCount, 0),
    [selectedMatches]
  );

  const handleApply = async () => {
    if (!canMutate || running || selectedMatches.length === 0) return;
    setRunning(true);
    try {
      await onExecuteReplace({
        targets: selectedMatches.map((m) => m.entry),
        pattern,
        replacement,
        isRegex,
        caseSensitive,
        wholeWord,
      });
      onClose();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Busca e substituição em lote multi-arquivos"
      onClick={running ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Replace className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Busca e Substituição em Lote (Multi-arquivos)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                {candidateFiles.length} arquivos de texto/código elegíveis · Cria snapshot de segurança antes de gravar
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleScan();
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Localizar
                </label>
                <input
                  type="text"
                  value={pattern}
                  onChange={(e) => {
                    setPattern(e.target.value);
                    setMatches(null);
                  }}
                  placeholder={isRegex ? 'Ex.: \\b2024-(\\d{2})\\b' : 'Texto exato...'}
                  className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Substituir por
                </label>
                <input
                  type="text"
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                  placeholder={isRegex ? 'Ex.: 2026-$1' : 'Novo texto...'}
                  className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegex((v) => !v);
                    setMatches(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                    isRegex
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  .* Regex
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCaseSensitive((v) => !v);
                    setMatches(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                    caseSensitive
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Aa Maiúsc./Minúsc.
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWholeWord((v) => !v);
                    setMatches(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                    wholeWord
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Palavra inteira
                </button>
              </div>

              <button
                type="submit"
                disabled={!pattern || scanning || running}
                className="h-8 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                {scanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>{scanning ? 'Buscando...' : 'Visualizar ocorrências'}</span>
              </button>
            </div>
          </form>

          {regexError && (
            <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 font-mono">
              {regexError}
            </div>
          )}

          {!canMutate && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
              Modo fallback ativo: a visualização de ocorrências funciona, mas gravar alterações diretamente requer conectar a pasta via File System Access API.
            </div>
          )}

          {matches !== null && (
            matches.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma ocorrência encontrada nos {candidateFiles.length} arquivos analisados.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 max-h-72 overflow-y-auto">
                {matches.map((m) => {
                  const checked = selectedPaths.has(m.entry.path);
                  return (
                    <label
                      key={m.entry.path}
                      className="flex flex-col gap-1.5 px-3.5 py-2.5 cursor-pointer hover:bg-white dark:hover:bg-slate-900/70"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={running}
                            onChange={() =>
                              setSelectedPaths((prev) => {
                                const next = new Set(prev);
                                if (next.has(m.entry.path)) next.delete(m.entry.path);
                                else next.add(m.entry.path);
                                return next;
                              })
                            }
                            className="w-4 h-4 rounded accent-blue-600 shrink-0"
                          />
                          <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate font-mono">
                            {m.entry.path}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-blue-600 dark:text-blue-400 shrink-0">
                          {m.matchCount}x · {formatBytes(m.entry.size)}
                        </span>
                      </div>

                      <div className="pl-6 space-y-0.5 font-mono text-[11px]">
                        <div className="text-red-700 dark:text-red-300 truncate">
                          L{m.previewLineNum} - {m.previewBefore}
                        </div>
                        <div className="text-emerald-700 dark:text-emerald-300 truncate">
                          L{m.previewLineNum} + {m.previewAfter}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {selectedMatches.length > 0
              ? `${selectedMatches.length} arquivo(s) · ${totalOccurrences} substituição(ões)`
              : 'Busque ocorrências para revisar antes de gravar'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={
                !canMutate || running || scanning || selectedMatches.length === 0
              }
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {running
                  ? 'Substituindo...'
                  : `Substituir em ${selectedMatches.length} arquivo(s)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
