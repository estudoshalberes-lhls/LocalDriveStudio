import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  Keyboard,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  APP_SHORTCUT_DEFINITIONS,
  detectShortcutConflict,
  formatKeyboardEventToCombo,
  formatShortcutDisplayTokens,
  getDefaultShortcutMap,
  normalizeComboString,
  type AppShortcutCategory,
  type AppShortcutDefinition,
  type AppShortcutId,
  type ShortcutMap,
} from '../utils/appShortcuts';

interface AppShortcutsModalProps {
  shortcuts: ShortcutMap;
  onUpdateShortcuts: (next: ShortcutMap) => void;
  onClose: () => void;
  onTriggerShortcutAction?: (id: AppShortcutId) => void;
}

const CATEGORIES: Array<'Todos' | AppShortcutCategory> = [
  'Todos',
  'Navegação e Busca',
  'Operações em Lote',
  'Arquivos e Edição',
  'Visualização e Painéis',
];

export function AppShortcutsModal({
  shortcuts,
  onUpdateShortcuts,
  onClose,
  onTriggerShortcutAction,
}: AppShortcutsModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<
    'Todos' | AppShortcutCategory
  >('Todos');
  const [recordingId, setRecordingId] = useState<AppShortcutId | null>(null);
  const [capturedCombo, setCapturedCombo] = useState<string>('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const customizedCount = useMemo(() => {
    let count = 0;
    for (const def of APP_SHORTCUT_DEFINITIONS) {
      if (
        normalizeComboString(shortcuts[def.id]) !==
        normalizeComboString(def.defaultCombo)
      ) {
        count++;
      }
    }
    return count;
  }, [shortcuts]);

  const conflictDef = useMemo(() => {
    if (!recordingId || !capturedCombo) return null;
    return detectShortcutConflict(shortcuts, recordingId, capturedCombo);
  }, [capturedCombo, recordingId, shortcuts]);

  // Global key listener while recording a custom shortcut
  useEffect(() => {
    if (!recordingId) return;

    const handleRecordKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecordingId(null);
        setCapturedCombo('');
        return;
      }

      const combo = formatKeyboardEventToCombo(e);
      if (!combo) return;
      setCapturedCombo(combo);
    };

    window.addEventListener('keydown', handleRecordKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleRecordKeyDown, true);
    };
  }, [recordingId]);

  // Close modal on Escape when not recording
  useEffect(() => {
    if (recordingId) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose, recordingId]);

  const filteredDefinitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return APP_SHORTCUT_DEFINITIONS.filter((def) => {
      if (selectedCategory !== 'Todos' && def.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const currentCombo = (shortcuts[def.id] || def.defaultCombo).toLowerCase();
      return (
        def.label.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        def.category.toLowerCase().includes(q) ||
        currentCombo.includes(q)
      );
    });
  }, [searchQuery, selectedCategory, shortcuts]);

  const groupedDefinitions = useMemo(() => {
    const groups = new Map<AppShortcutCategory, AppShortcutDefinition[]>();
    for (const def of filteredDefinitions) {
      const list = groups.get(def.category) ?? [];
      list.push(def);
      groups.set(def.category, list);
    }
    return Array.from(groups.entries());
  }, [filteredDefinitions]);

  const handleStartRecording = (def: AppShortcutDefinition) => {
    setRecordingId(def.id);
    setCapturedCombo(shortcuts[def.id] || def.defaultCombo);
  };

  const handleSaveRecordedCombo = (targetId: AppShortcutId) => {
    const normalized = normalizeComboString(capturedCombo);
    if (!normalized) return;

    const next: ShortcutMap = { ...shortcuts };
    // If another shortcut had the same combo, swap them so there are no duplicate bindings
    const existingConflict = detectShortcutConflict(
      shortcuts,
      targetId,
      normalized
    );
    if (existingConflict) {
      next[existingConflict.id] = shortcuts[targetId];
    }
    next[targetId] = normalized;
    onUpdateShortcuts(next);
    setRecordingId(null);
    setCapturedCombo('');
  };

  const handleResetSingle = (def: AppShortcutDefinition) => {
    const next: ShortcutMap = {
      ...shortcuts,
      [def.id]: def.defaultCombo,
    };
    onUpdateShortcuts(next);
    if (recordingId === def.id) {
      setRecordingId(null);
      setCapturedCombo('');
    }
  };

  const handleResetAll = () => {
    onUpdateShortcuts(getDefaultShortcutMap());
    setRecordingId(null);
    setCapturedCombo('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-2xs"
      role="dialog"
      aria-modal="true"
      aria-label="Atalhos do Aplicativo (App Shortcuts)"
      onClick={() => {
        if (!recordingId) onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 border border-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              <Keyboard className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Atalhos do Aplicativo (App Shortcuts)
                </h2>
                {customizedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-800 text-[11px] font-semibold text-blue-700 dark:text-blue-300 tabular-nums">
                    {customizedCount}{' '}
                    {customizedCount === 1 ? 'personalizado' : 'personalizados'}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Consulte e personalize os atalhos de teclado ({shortcuts.commandPalette},{' '}
                {shortcuts.searchFiles}, {shortcuts.renameEntry}, {shortcuts.altCChord} e operações em lote) para o seu fluxo.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {customizedCount > 0 && (
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                title="Restaurar todos os atalhos para o padrão original"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar padrões</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Fechar atalhos"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search & Category Filter Bar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 bg-white dark:bg-slate-900">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar atalho por comando ou tecla (ex.: Ctrl+K, F2, Alt+C, Lote, Imagens)..."
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Limpar filtro"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Shortcuts List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {groupedDefinitions.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum atalho encontrado para &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            groupedDefinitions.map(([category, defs]) => (
              <section key={category} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    {category === 'Operações em Lote' && (
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    )}
                    <span>{category}</span>
                  </h3>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {defs.length} {defs.length === 1 ? 'atalho' : 'atalhos'}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800 overflow-hidden bg-white dark:bg-slate-900/60">
                  {defs.map((def) => {
                    const currentCombo = shortcuts[def.id] || def.defaultCombo;
                    const isModified =
                      normalizeComboString(currentCombo) !==
                      normalizeComboString(def.defaultCombo);
                    const isRecording = recordingId === def.id;
                    const displayTokens = formatShortcutDisplayTokens(
                      isRecording ? capturedCombo || currentCombo : currentCombo
                    );

                    return (
                      <div
                        key={def.id}
                        className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                          isRecording
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {def.label}
                            </span>
                            {isModified && (
                              <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                                · Personalizado (padrão: {def.defaultCombo})
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {def.description}
                          </p>
                          {isRecording && (
                            <div className="pt-1 flex items-center gap-2 flex-wrap text-[11px]">
                              <span className="font-semibold text-blue-700 dark:text-blue-300 animate-pulse">
                                Pressione a nova combinação de teclas no teclado...
                              </span>
                              {conflictDef && (
                                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  Em uso por &ldquo;{conflictDef.label}&rdquo; (será trocado ao salvar)
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
                          {/* Keycap badges */}
                          <div className="inline-flex items-center gap-1">
                            {displayTokens.map((token, idx) => (
                              <span
                                key={`${token}-${idx}`}
                                className="inline-flex items-center gap-1"
                              >
                                {idx > 0 && (
                                  <span className="text-xs text-slate-400">+</span>
                                )}
                                <kbd
                                  className={`px-2 py-1 rounded-md border text-xs font-mono font-semibold shadow-2xs tabular-nums ${
                                    isRecording
                                      ? 'border-blue-500 bg-blue-600 text-white'
                                      : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                                  }`}
                                >
                                  {token}
                                </kbd>
                              </span>
                            ))}
                            {def.chordFollowUpHint && (
                              <span className="ml-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                ({def.chordFollowUpHint})
                              </span>
                            )}
                          </div>

                          {/* Customize / Save / Reset actions */}
                          {isRecording ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleSaveRecordedCombo(def.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                                title="Confirmar novo atalho"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Salvar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRecordingId(null);
                                  setCapturedCombo('');
                                }}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleStartRecording(def)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-blue-400 dark:hover:border-blue-500 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                                title={`Personalizar tecla para "${def.label}"`}
                              >
                                <Edit3 className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                <span>Personalizar</span>
                              </button>

                              {isModified && (
                                <button
                                  type="button"
                                  onClick={() => handleResetSingle(def)}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  title={`Restaurar padrão (${def.defaultCombo})`}
                                  aria-label={`Restaurar padrão de ${def.label}`}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {onTriggerShortcutAction &&
                                def.id !== 'openShortcutsModal' &&
                                def.id !== 'altCChord' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onTriggerShortcutAction(def.id);
                                    }}
                                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                                    title={`Executar "${def.label}" agora`}
                                    aria-label={`Executar ${def.label}`}
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                  </button>
                                )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}

          {/* Reference Chords & Built-in System Navigation */}
          <section className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Acordes e NavegaçãoComplementar
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                <span>Nova pasta / Upload arquivo / Upload pasta</span>
                <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 shrink-0">
                  {shortcuts.altCChord} → F / U / I
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                <span>Ir para pastas fixadas (1 a 9)</span>
                <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 shrink-0">
                  Alt+1 .. Alt+9
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                <span>Voltar / Avançar / Subir pasta</span>
                <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 shrink-0">
                  Alt+← / Alt+→ / Alt+↑
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
                <span>Nova aba / Fechar aba / Alternar aba</span>
                <kbd className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 shrink-0">
                  Ctrl+Alt+N / W / Tab
                </kbd>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>
            Clique em <strong className="text-slate-700 dark:text-slate-200">Personalizar</strong> e pressione qualquer combinação para gravar instantaneamente.
          </span>
          <span className="font-mono text-[11px]">
            Atalho deste painel: {shortcuts.openShortcutsModal}
          </span>
        </div>
      </div>
    </div>
  );
}
