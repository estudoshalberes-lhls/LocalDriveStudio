import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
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

export function BatchRenameModal({
  entries,
  onConfirm,
  onCancel,
}: BatchRenameModalProps) {
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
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

  const plans = useMemo<BatchRenamePlanItem[]>(() => {
    const seenPerParent = new Map<string, Set<string>>();

    return entries.map((entry, idx) => {
      const { base, ext } = splitBaseAndExt(entry);
      let nextBase = base;
      if (findText) {
        nextBase = nextBase.split(findText).join(replaceText);
      }
      nextBase = applyCase(nextBase, caseMode);

      const seq = useNumbering
        ? `_${String(startNumber + idx).padStart(padDigits, '0')}`
        : '';
      const newName = `${prefix}${nextBase}${suffix}${seq}${ext}`.trim();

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
    entries,
    findText,
    padDigits,
    prefix,
    replaceText,
    startNumber,
    suffix,
    useNumbering,
  ]);

  const hasErrors = plans.some((p) => Boolean(p.error));
  const changedPlans = plans.filter((p) => p.newName !== p.entry.name);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Renomear arquivos em lote"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Renomear em lote ({entries.length} itens)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              As extensões originais são preservadas automaticamente.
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
                Prefixo
              </span>
              <input
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="Ex.: 2026_"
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
                placeholder="Ex.: _final"
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Substituir texto
              </span>
              <input
                type="text"
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="Trecho atual"
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Por
              </span>
              <input
                type="text"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                placeholder="Novo trecho"
                className="mt-1 w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useNumbering}
                onChange={(e) => setUseNumbering(e.target.checked)}
                className="rounded border-slate-300"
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
                  className="w-16 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono tabular-nums"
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
              Pré-visualização ({changedPlans.length} de {plans.length} serão alterados)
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
