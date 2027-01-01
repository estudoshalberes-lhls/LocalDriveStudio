import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { getDesktopSettingsApi, type DesktopSettings } from '../services/desktopBridge';
import { nativePlayerAvailable, nativePlayerEnabled, setNativePlayerEnabled } from '../services/nativePlayer';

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
      <div className="absolute inset-0 bg-slate-950/45 backdrop-blur-xs ld-animate-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-tools-title"
        className="relative w-full sm:max-w-3xl h-full sm:h-auto sm:max-h-[85vh] flex flex-col sm:rounded-2xl border ld-glass-popover ld-animate-modal overflow-hidden"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-3">
          <h2 id="ld-tools-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
            Ferramentas
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-white/[0.08] transition-colors"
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
              className="w-full h-10 pl-9 pr-3 rounded-xl border ld-search-glass text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-6">
          <DesktopTraySettings />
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
                    className="pb-1.5 mb-1 border-b border-slate-200/70 dark:border-white/[0.08] text-sm font-semibold text-slate-900 dark:text-slate-100"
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
                          className="group w-full flex items-start gap-3 -mx-2 px-2.5 py-2 rounded-lg text-left ld-nav-item disabled:hover:bg-transparent disabled:cursor-not-allowed"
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

/** Bandeja + abrir ao iniciar (só no app de desktop; padrões ligados). */
function DesktopTraySettings() {
  const api = getDesktopSettingsApi();
  const [ds, setDs] = useState<DesktopSettings | null>(null);
  useEffect(() => {
    if (api) void api.settings().then(setDs).catch(() => setDs(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [hasPlayer, setHasPlayer] = useState(false);
  const [usePlayer, setUsePlayer] = useState(nativePlayerEnabled);
  useEffect(() => {
    void nativePlayerAvailable().then(setHasPlayer);
  }, []);
  if (!api || !ds) return null;
  return (
    <fieldset className="mb-6 space-y-2 rounded-xl border border-slate-200/70 dark:border-white/[0.08] px-4 py-3">
      <legend className="px-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Bandeja e inicialização</legend>
      {hasPlayer && (
        <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={usePlayer}
            onChange={(e) => {
              setNativePlayerEnabled(e.target.checked);
              setUsePlayer(e.target.checked);
            }}
            className="accent-blue-600 mt-0.5"
          />
          <span>
            Abrir vídeos no player mpv (janela separada)
            <span className="block text-xs text-slate-500 dark:text-slate-400">Desmarcado (recomendado), os vídeos tocam dentro do programa, no visualizador: direto do HD quando possível e convertidos na hora quando o formato precisa. Marcado, abrem no mpv, numa janela separada; se algum arquivo não carregar nele, abre no visualizador.</span>
          </span>
        </label>
      )}
      <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input type="checkbox" checked={ds.closeToTray} onChange={(e) => void api.setCloseToTray(e.target.checked).then(setDs)} className="accent-blue-600 mt-0.5" />
        <span>
          Fechar para a bandeja de ícones ocultos
          <span className="block text-xs text-slate-500 dark:text-slate-400">O X esconde a janela perto do relógio e o programa continua aberto. Para sair de verdade, use Sair no menu do ícone da bandeja.</span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input type="checkbox" checked={ds.openAtLogin} disabled={!ds.canOpenAtLogin} onChange={(e) => void api.setOpenAtLogin(e.target.checked).then(setDs)} className="accent-blue-600 mt-0.5" />
        <span>
          Abrir ao iniciar o Windows
          <span className="block text-xs text-slate-500 dark:text-slate-400">
            {ds.portable
              ? 'Indisponível na versão portátil: ela não se registra na inicialização do Windows. Use a versão instalada.'
              : 'Abre escondido na bandeja ao ligar o PC, sem janela na tela.'}
          </span>
        </span>
      </label>
    </fieldset>
  );
}
