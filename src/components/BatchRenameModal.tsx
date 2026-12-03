import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Sparkles, X } from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { validateEntryName } from '../utils/fileHelpers';

type CaseMode = 'keep' | 'lower' | 'upper' | 'title';

export interface BatchRenamePlanItem {
  entry: LocalEntry;
  newName: string;
  error: string | null;
}

interface BatchRenameModalProps {
  entries: LocalEntry[];
  onConfirm: (plans: { entry: LocalEntry; newName: string }[]) => Promise<void>;
  onCancel: () => void;
}

const RENAME_TOKENS = [
  { token: '{data}', label: 'Data (AAAA-MM-DD)' },
  { token: '{ano}', label: 'Ano' },
  { token: '{mes}', label: 'Mês' },
  { token: '{pasta}', label: 'Pasta pai' },
  { token: '{ext}', label: 'Extensão' },
  { token: '{n}', label: 'Número seq.' },
];

function splitBaseAndExt(entry: LocalEntry): { base: string; ext: string } {
  if (entry.kind === 'directory') return { base: entry.name, ext: '' };
  const idx = entry.name.lastIndexOf('.');
  if (idx <= 0) return { base: entry.name, ext: '' };
  return { base: entry.name.slice(0, idx), ext: entry.name.slice(idx) };
}

function applyCase(text: string, mode: CaseMode): string {
  switch (mode) {
    case 'lower':
      return text.toLowerCase();
    case 'upper':
      return text.toUpperCase();
    case 'title':
      return text.replace(
        /\S+/g,
        (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
      );
    default:
      return text;
  }
}

export function resolveBatchRenameTokens(
  text: string,
  entry: LocalEntry,
  seqFormatted: string
): string {
  if (!text.includes('{')) return text;
  const ts = entry.lastModified > 0 ? entry.lastModified : Date.now();
  const d = new Date(ts);
  const year = String(d.getFullYear());
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}`;
  const parentSegs = entry.parentPath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
  const parentName = parentSegs[parentSegs.length - 1] || 'Raiz';
  const ext = (entry.extension || '').replace(/^\./, '').toLowerCase();

  return text
    .replace(/\{data\}/gi, dateStr)
    .replace(/\{ano\}/gi, year)
    .replace(/\{mes\}/gi, month)
    .replace(/\{pasta\}/gi, parentName)
    .replace(/\{ext\}/gi, ext)
    .replace(/\{n\}/gi, seqFormatted);
}

export function cleanFileBaseName(
  base: string,
  opts: {
    cleanSeparators: boolean;
    stripAccents: boolean;
    stripDownloadTags: boolean;
    normalizeSpaces: boolean;
  }
): string {
  let out = base;
  if (opts.stripDownloadTags) {
    out = out
      .replace(
        /\[(?:1080p|720p|480p|2160p|4k|x264|x265|hevc|web-?dl|bluray|dual|dublado|legendado|hd|mp3|320kbps|flac)[^\]]*\]/gi,
        ' '
      )
      .replace(
        /\((?:1080p|720p|480p|2160p|4k|c[oó]pia|copy|final|oficial|official(?:\s+(?:video|audio))?)\)/gi,
        ' '
      )
      .replace(/\s*[-–_]?\s*(?:c[oó]pia|copy)(?:\s*\d+)?$/gi, '')
      .replace(/\s*\(\d+\)\s*$/g, '');
  }
  if (opts.cleanSeparators) {
    out = out.replace(/[_]+/g, ' ').replace(/\.(?!\d)/g, ' ');
  }
  if (opts.stripAccents) {
    out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  if (opts.normalizeSpaces) {
    out = out.replace(/\s{2,}/g, ' ').trim();
  }
  return out;
}

export function BatchRenameModal({
  entries,
  onConfirm,
  onCancel,
}: BatchRenameModalProps) {
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [cleanSeparators, setCleanSeparators] = useState(false);
  const [stripAccents, setStripAccents] = useState(false);
  const [stripDownloadTags, setStripDownloadTags] = useState(false);
  const [normalizeSpaces, setNormalizeSpaces] = useState(false);
  const [useNumbering, setUseNumbering] = useState(false);
  const [startNumber, setStartNumber] = useState(1);
  const [padDigits, setPadDigits] = useState(3);
  const [caseMode, setCaseMode] = useState<CaseMode>('keep');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const regexError = useMemo(() => {
    if (!useRegex || !findText) return null;
    try {
      new RegExp(findText, 'gi');
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Regex inválido';
    }
  }, [findText, useRegex]);

  const plans = useMemo<BatchRenamePlanItem[]>(() => {
    const seenPerParent = new Map<string, Set<string>>();
    const compiledRe =
      useRegex && findText && !regexError ? new RegExp(findText, 'gi') : null;

    return entries.map((entry, idx) => {
      const { base, ext } = splitBaseAndExt(entry);
      const seqNum = String(startNumber + idx).padStart(padDigits, '0');

      let nextBase = cleanFileBaseName(base, {
        cleanSeparators,
        stripAccents,
        stripDownloadTags,
        normalizeSpaces,
      });

      if (findText) {
        const resolvedReplace = resolveBatchRenameTokens(
          replaceText,
          entry,
          seqNum
        );
        if (compiledRe) {
          nextBase = nextBase.replace(compiledRe, resolvedReplace);
        } else if (!useRegex) {
          nextBase = nextBase.split(findText).join(resolvedReplace);
        }
      }
      nextBase = applyCase(nextBase, caseMode);

      const resolvedPrefix = resolveBatchRenameTokens(prefix, entry, seqNum);
      const resolvedSuffix = resolveBatchRenameTokens(suffix, entry, seqNum);
      const seq = useNumbering ? `_${seqNum}` : '';
      const newName = `${resolvedPrefix}${nextBase}${resolvedSuffix}${seq}${ext}`.trim();

      let error = validateEntryName(newName);
      if (!error) {
        const key = `${entry.parentPath}::${newName.toLowerCase()}`;
        const bucket = seenPerParent.get(entry.parentPath) ?? new Set<string>();
        if (bucket.has(key)) {
          error = 'Nome duplicado no lote.';
        } else {
          bucket.add(key);
          seenPerParent.set(entry.parentPath, bucket);
        }
      }

      return { entry, newName, error };
    });
  }, [
    caseMode,
    cleanSeparators,
    entries,
    findText,
    normalizeSpaces,
    padDigits,
    prefix,
    regexError,
    replaceText,
    startNumber,
    stripAccents,
    stripDownloadTags,
    suffix,
    useNumbering,
    useRegex,
  ]);

  const hasErrors = Boolean(regexError) || plans.some((p) => Boolean(p.error));
  const changedPlans = plans.filter((p) => p.newName !== p.entry.name);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Renomear arquivos em lote"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Renomear em lote ({entries.length} itens)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Suporta tokens dinâmicos, Regex e limpeza automática. Extensões
              preservadas.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* Controls grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Prefixo (aceita tokens)
              </span>
              <input
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="Ex.: {data}_ ou {pasta}_"
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Sufixo (antes da extensão)
              </span>
              <input
                type="text"
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="Ex.: _final ou _{ano}"
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="block">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Substituir texto
                </span>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRegex}
                    onChange={(e) => setUseRegex(e.target.checked)}
                    className="rounded accent-blue-600"
                  />
                  <span>Regex</span>
                </label>
              </div>
              <input
                type="text"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder={useRegex ? 'Ex.: ^IMG_(\\d+)' : 'Trecho atual'}
                className={`mt-1 w-full px-3 py-1.5 text-sm rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                  regexError
                    ? 'border-red-400 dark:border-red-600'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              />
              {regexError && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                  {regexError}
                </p>
              )}
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Por
              </span>
              <input
                type="text"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                placeholder={useRegex ? 'Ex.: Foto_$1' : 'Novo trecho'}
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          </div>

          {/* Clickable dynamic tokens */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">
              Inserir token no prefixo:
            </span>
            {RENAME_TOKENS.map((t) => (
              <button
                key={t.token}
                type="button"
                onClick={() => setPrefix((p) => `${p}${t.token}_`)}
                title={t.label}
                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 font-mono text-[10px]"
              >
                {t.token}
              </button>
            ))}
          </div>

          {/* Quick Smart Cleanup */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Sparkles className="w-3.5 h-3.5 text-blue-500" />
              <span>Limpeza rápida de nomes</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanSeparators}
                  onChange={(e) => setCleanSeparators(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                <span>Trocar "_" e "." por espaço</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripDownloadTags}
                  onChange={(e) => setStripDownloadTags(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                <span>Remover [1080p], (1), cópia</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripAccents}
                  onChange={(e) => setStripAccents(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                <span>Remover acentos</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={normalizeSpaces}
                  onChange={(e) => setNormalizeSpaces(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                <span>Limpar espaços duplos</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useNumbering}
                onChange={(e) => setUseNumbering(e.target.checked)}
                className="rounded border-slate-300 accent-blue-600"
              />
              <span>Adicionar numeração sequencial</span>
            </label>

            {useNumbering && (
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>Início:</span>
                <input
                  type="number"
                  min={0}
                  value={startNumber}
                  onChange={(e) => setStartNumber(Number(e.target.value) || 0)}
                  className="w-16 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                />
                <span>Dígitos:</span>
                <select
                  value={padDigits}
                  onChange={(e) => setPadDigits(Number(e.target.value))}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value={1}>1 (1)</option>
                  <option value={2}>2 (01)</option>
                  <option value={3}>3 (001)</option>
                </select>
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 ml-auto">
              <span>Caixa:</span>
              <select
                value={caseMode}
                onChange={(e) => setCaseMode(e.target.value as CaseMode)}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              >
                <option value="keep">Manter original</option>
                <option value="lower">minúsculas</option>
                <option value="upper">MAIÚSCULAS</option>
                <option value="title">Primeira Maiúscula em Cada Palavra</option>
              </select>
            </label>
          </div>

          {/* Live Preview Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-400">
              Pré-visualização ({changedPlans.length} de {plans.length} serão
              alterados)
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {plans.map((p) => (
                <div
                  key={p.entry.path}
                  className="px-3 py-2 flex items-center gap-2 text-xs"
                >
                  <span className="flex-1 truncate text-slate-500 dark:text-slate-400 font-mono">
                    {p.entry.name}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span
                    className={`flex-1 truncate font-mono ${
                      p.error
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : p.newName !== p.entry.name
                          ? 'text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-400'
                    }`}
                    title={p.error || p.newName}
                  >
                    {p.error ? `${p.newName} (${p.error})` : p.newName}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-950">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={submitting || hasErrors || changedPlans.length === 0}
            onClick={async () => {
              setSubmitting(true);
              try {
                await onConfirm(
                  changedPlans.map((p) => ({
                    entry: p.entry,
                    newName: p.newName,
                  }))
                );
              } finally {
                setSubmitting(false);
              }
            }}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
          >
            {submitting
              ? 'Renomeando no HD...'
              : `Aplicar a ${changedPlans.length} itens`}
          </button>
        </div>
      </div>
    </div>
  );
}
