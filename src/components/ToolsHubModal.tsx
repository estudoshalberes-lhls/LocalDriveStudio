import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';

export type ToolsHubCategory =
  | 'Organizar'
  | 'Converter e editar'
  | 'Privacidade e segurança'
  | 'Estudar e criar'
  | 'Enviar e receber';

export interface ToolsHubItem {
  id: string;
  category: ToolsHubCategory;
  label: string;
  desc: string;
  icon: ReactNode;
  /** Extra search terms that are not shown. */
  keywords?: string;
  /** Why the tool can't run right now; the row is disabled when set. */
  unavailableReason?: string;
  onRun: () => void;
}

const CATEGORY_ORDER: ToolsHubCategory[] = [
  'Organizar',
  'Converter e editar',
  'Privacidade e segurança',
  'Estudar e criar',
  'Enviar e receber',
];

interface ToolsHubModalProps {
  tools: ToolsHubItem[];
  onClose: () => void;
}

/** One place that lists every tool, grouped by what it helps you do. */
export function ToolsHubModal({ tools, onClose }: ToolsHubModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (t: ToolsHubItem) =>
      !q || `${t.label} ${t.desc} ${t.keywords ?? ''} ${t.category}`.toLowerCase().includes(q);
    return CATEGORY_ORDER.map((cat) => ({
      cat,
      items: tools.filter((t) => t.category === cat && match(t)),
    })).filter((g) => g.items.length > 0);
  }, [tools, query]);

  return (
    <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-0 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-tools-title"
        className="relative w-full sm:max-w-3xl h-full sm:h-auto sm:max-h-[85vh] flex flex-col bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-3">
          <h2 id="ld-tools-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
            Ferramentas
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar ferramentas"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 pb-3">
          <label className="relative block">
            <span className="sr-only">Buscar ferramenta</span>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar ferramenta (ex.: PDF, renomear, duplicados)"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-6">
          {groups.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhuma ferramenta com “{query}”. Tente outro termo.
            </p>
          ) : (
            <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
              {groups.map((g) => (
                <section key={g.cat} aria-labelledby={`ld-tools-${g.cat}`}>
                  <h3
                    id={`ld-tools-${g.cat}`}
                    className="pb-1.5 mb-1 border-b border-slate-100 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100"
                  >
                    {g.cat}
                  </h3>
                  <ul>
                    {g.items.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          disabled={Boolean(t.unavailableReason)}
                          onClick={() => {
                            onClose();
                            t.onRun();
                          }}
                          className="group w-full flex items-start gap-3 -mx-2 px-2 py-2 rounded-lg text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:hover:bg-transparent disabled:cursor-not-allowed"
                        >
                          <span className="mt-0.5 shrink-0 text-slate-500 group-hover:text-blue-600 dark:group-hover:text-blue-400 group-disabled:opacity-50">
                            {t.icon}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-slate-900 dark:text-slate-100 group-disabled:text-slate-400 dark:group-disabled:text-slate-500">
                              {t.label}
                            </span>
                            <span className="block text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                              {t.unavailableReason ?? t.desc}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
