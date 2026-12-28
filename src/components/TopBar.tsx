import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Command,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  History,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Plus,
  Search,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  FileTag,
  NewFileType,
  OperationHistoryItem,
  SearchMode,
  ThemeMode,
  UiProfileMode,
} from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import {
  getSmartSearchSuggestions,
  parseSmartSearchQuery,
} from '../utils/smartSearchParser';
import { PWAInstallButton } from './PWAControls';
import type { ShortcutMap } from '../utils/appShortcuts';
import {
  ACCENT_PRESET_OPTIONS,
  type AppearancePrefs,
} from '../utils/appearancePrefs';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  contentIndexing: boolean;
  indexedContentCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSelectTheme?: (mode: ThemeMode) => void;
  appearancePrefs?: AppearancePrefs;
  onChangeAppearancePrefs?: (patch: Partial<AppearancePrefs>) => void;
  canCreateInActiveDir: boolean;
  onRequestNewFolder: () => void;
  onRequestBatchFolders?: () => void;
  onRequestNewFile: (type: NewFileType) => void;
  onOpenCommandPalette: () => void;
  onOpenMobileMenu: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onQuickSearchChip?: (
    chipId:
      | 'today'
      | 'large_videos'
      | 'pdf'
      | 'images'
      | 'audio'
      | 'docx'
      | 'sheets'
  ) => void;
  operationHistory?: OperationHistoryItem[];
  onClearOperationHistory?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  uiProfile?: UiProfileMode;
  onChangeUiProfile?: (mode: UiProfileMode) => void;
  shortcuts?: ShortcutMap;
  onOpenShortcutsModal?: () => void;
  tags?: FileTag[];
  onSaveSmartSearchAsFolder?: (query: string) => void;
  /** 'command': search + overflow inside the Explorer command bar (mockup). */
  variant?: 'bar' | 'command';
  currentFolderName?: string;
}

const QUICK_SEARCH_CHIPS: Array<{
  id:
    | 'today'
    | 'large_videos'
    | 'pdf'
    | 'images'
    | 'audio'
    | 'docx'
    | 'sheets';
  label: string;
}> = [
  { id: 'today', label: 'Editados hoje' },
  { id: 'large_videos', label: 'Vídeos grandes (> 10 MB)' },
  { id: 'pdf', label: 'PDFs' },
  { id: 'docx', label: 'Word (.docx)' },
  { id: 'sheets', label: 'Planilhas' },
  { id: 'images', label: 'Imagens' },
  { id: 'audio', label: 'Áudios' },
];

export function TopBar({
  searchQuery,
  onSearchChange,
  searchMode,
  onSearchModeChange,
  contentIndexing,
  indexedContentCount,
  theme,
  onToggleTheme,
  onSelectTheme,
  appearancePrefs,
  onChangeAppearancePrefs,
  canCreateInActiveDir,
  onRequestNewFolder,
  onRequestBatchFolders,
  onRequestNewFile,
  onOpenCommandPalette,
  onOpenMobileMenu,
  searchInputRef,
  onQuickSearchChip,
  operationHistory = [],
  onClearOperationHistory,
  focusMode = false,
  onToggleFocusMode,
  uiProfile = 'studio',
  onChangeUiProfile,
  shortcuts,
  onOpenShortcutsModal,
  tags = [],
  onSaveSmartSearchAsFolder,
  variant = 'bar',
  currentFolderName,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const themeMenuRef = useRef<HTMLDivElement>(null);
  const overflowRef = useRef<HTMLDivElement>(null);
  const overflowButtonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);

  const parsedSearch = useMemo(
    () => parseSmartSearchQuery(searchQuery),
    [searchQuery]
  );
  const smartSuggestions = useMemo(
    () => getSmartSearchSuggestions(searchQuery, tags),
    [searchQuery, tags]
  );

  const appendSearchToken = (token: string) => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      onSearchChange(`${token} `);
      return;
    }
    const parts = trimmed.split(/\s+/);
    const last = parts[parts.length - 1] ?? '';
    if (
      token.toLowerCase().startsWith(last.toLowerCase()) &&
      last.length > 0 &&
      last !== token
    ) {
      parts[parts.length - 1] = token;
      onSearchChange(`${parts.join(' ')} `);
    } else if (!trimmed.toLowerCase().includes(token.toLowerCase())) {
      onSearchChange(`${trimmed} ${token} `);
    }
  };

  const removeSearchToken = (token: string) => {
    const next = searchQuery
      .replace(token, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    onSearchChange(next);
  };

  // Every TopBar popover (new-item menu, history, theme, the "..."
  // overflow and the search suggestions) closes on outside pointerdown
  // and on Escape. The overflow and the search popover were missing from
  // this handler, so they stayed open after clicking elsewhere; the
  // search popover also relied on input blur, which grid clicks that
  // preventDefault never trigger.
  useEffect(() => {
    if (!menuOpen && !historyOpen && !themeMenuOpen && !overflowOpen && !searchFocused) {
      return;
    }
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (historyRef.current && !historyRef.current.contains(target)) {
        setHistoryOpen(false);
      }
      if (themeMenuRef.current && !themeMenuRef.current.contains(target)) {
        setThemeMenuOpen(false);
      }
      if (
        overflowRef.current &&
        !overflowRef.current.contains(target) &&
        !overflowButtonRef.current?.contains(target)
      ) {
        setOverflowOpen(false);
      }
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchFocused(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      setHistoryOpen(false);
      setThemeMenuOpen(false);
      setOverflowOpen(false);
      setSearchFocused(false);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen, historyOpen, themeMenuOpen, overflowOpen, searchFocused]);

  const formatHistoryTime = (ts: number) => {
    try {
      const date = new Date(ts);
      const now = new Date();
      const sameDay =
        date.getDate() === now.getDate() &&
        date.getMonth() === now.getMonth() &&
        date.getFullYear() === now.getFullYear();
      return sameDay
        ? date.toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : date.toLocaleDateString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });
    } catch {
      return '';
    }
  };

  return (
    <header className={variant === 'command' ? 'flex items-center gap-2 relative z-40' : 'h-10 px-2.5 sm:px-3 border-b ld-glass-topbar flex items-center justify-between gap-2 shrink-0 relative z-40'}>
      <div className={variant === 'command' ? 'flex items-center gap-2 w-[380px] max-w-[26vw] min-w-[180px] min-w-0' : 'flex items-center gap-2 flex-1 max-w-2xl min-w-0'}>
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/[0.06] shrink-0"
          aria-label="Abrir navegação"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div ref={searchRef} className="relative flex-1 min-w-0">
          <div className="flex items-center rounded-md border ld-search-glass">
            <Search className="w-3.5 h-3.5 text-slate-400 ml-2.5 shrink-0 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={
                searchMode === 'content'
                  ? 'Buscar palavras dentro de textos, .md, .docx e .pdf...'
                  : currentFolderName
                    ? `Pesquisar em ${currentFolderName}`
                    : 'Buscar arquivos, ext:pdf, maior:10mb, hoje...'
              }
              className="flex-1 min-w-0 h-7 px-2 bg-transparent text-[12.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
              aria-label="Buscar arquivos"
            />
            {!searchQuery && (
              <kbd
                className="hidden md:inline-flex items-center justify-center h-5 min-w-5 px-1.5 mr-1.5 rounded border border-slate-300/80 dark:border-slate-600 bg-white/70 dark:bg-slate-800 text-[11px] font-mono text-slate-400 dark:text-slate-400 pointer-events-none select-none shrink-0"
                aria-hidden="true"
              >
                {variant === 'command' ? 'Ctrl + F' : shortcuts?.quickSearchSlash || '/'}
              </kbd>
            )}
            {searchQuery.trim() && onSaveSmartSearchAsFolder && searchMode === 'name' && (
              <button
                type="button"
                onClick={() => onSaveSmartSearchAsFolder(searchQuery)}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1 mr-1 rounded-md text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200/80 dark:border-blue-800/80 transition-colors shrink-0"
                title="Salvar esta busca como pasta inteligente na barra lateral"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Salvar pasta</span>
              </button>
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="p-1 mr-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                aria-label="Limpar busca"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Segmented Name vs Content search toggle */}
            <div
              className={variant === 'command' ? 'hidden' : 'hidden sm:flex items-center gap-0.5 p-0.5 mr-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-700/70 shrink-0'}
              role="group"
              aria-label="Escopo da busca"
            >
              <button
                type="button"
                onClick={() => onSearchModeChange('name')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  searchMode === 'name'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Nome
              </button>
              <button
                type="button"
                onClick={() => onSearchModeChange('content')}
                title={
                  contentIndexing
                    ? 'Indexando conteúdo em segundo plano...'
                    : `${indexedContentCount} arquivos indexados para busca por conteúdo`
                }
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  searchMode === 'content'
                    ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Conteúdo
              </button>
            </div>
          </div>

          {searchFocused && (
            <div
              onMouseDown={(e) => e.preventDefault()}
              className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border ld-glass-popover ld-animate-pop px-3 py-2.5 space-y-2"
            >
              {parsedSearch.chips.length > 0 && searchMode === 'name' && (
                <div className="flex flex-wrap items-center gap-1.5 pb-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mr-1">
                    Filtros ativos:
                  </span>
                  {parsedSearch.chips.map((chip) => (
                    <span
                      key={chip.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[11px] font-medium text-blue-700 dark:text-blue-300"
                    >
                      <span>{chip.label}</span>
                      <button
                        type="button"
                        onClick={() => removeSearchToken(chip.token)}
                        className="hover:text-red-500"
                        aria-label={`Remover filtro ${chip.label}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {onSaveSmartSearchAsFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveSmartSearchAsFolder(searchQuery);
                        setSearchFocused(false);
                      }}
                      className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-medium hover:opacity-90"
                    >
                      <BookmarkPlus className="w-3 h-3" />
                      <span>Salvar como pasta inteligente</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5" role="group" aria-label="Escopo da busca">
                <span className="text-[11px] font-semibold text-slate-400 mr-1">Buscar por:</span>
                <button type="button" onClick={() => onSearchModeChange('name')}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md ${searchMode === 'name' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>Nome</button>
                <button type="button" onClick={() => onSearchModeChange('content')}
                  title={contentIndexing ? 'Indexando conteúdo em segundo plano...' : `${indexedContentCount} arquivos indexados para busca por conteúdo`}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md ${searchMode === 'content' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>Conteúdo</button>
              </div>
              {searchMode === 'name' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-400 mr-1">
                    Operadores:
                  </span>
                  {smartSuggestions.map((sug) => (
                    <button
                      key={sug.label}
                      type="button"
                      onClick={() => appendSearchToken(sug.insertToken)}
                      title={sug.hint}
                      className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:border-blue-300 dark:hover:border-blue-700 text-[11px] font-mono text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      {sug.label}
                    </button>
                  ))}
                </div>
              )}

              {onQuickSearchChip && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-400 mr-1">
                    Atalhos:
                  </span>
                  {QUICK_SEARCH_CHIPS.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        onQuickSearchChip(chip.id);
                        setSearchFocused(false);
                      }}
                      className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:border-blue-300 dark:hover:border-blue-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {variant === 'command' && (
        <button ref={overflowButtonRef} type="button" onClick={() => { setMenuOpen(false); setHistoryOpen(false); setThemeMenuOpen(false); setOverflowOpen((o) => !o); }}
          className="h-8 w-8 rounded-md inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] shrink-0"
          aria-label="Mais opções: comandos, histórico, novo arquivo e aparência" aria-expanded={overflowOpen} title="Mais opções">
          <span className="text-base leading-none tracking-widest">···</span>
        </button>
      )}
      <div ref={overflowRef} className={variant === 'command'
        ? overflowOpen
          ? 'absolute right-0 top-full mt-1.5 z-50 flex items-center gap-1 rounded-xl border ld-glass-popover px-2 py-1.5 shadow-xl'
          : 'hidden'
        : 'flex items-center gap-1 shrink-0'}>
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden md:inline-flex items-center gap-1.5 h-7 px-2 text-[11.5px] font-medium rounded-md border border-slate-300/80 dark:border-white/[0.09] bg-white/75 dark:bg-white/[0.03] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
          aria-label="Abrir paleta de comandos"
          title={`Abrir paleta de comandos (${shortcuts?.commandPalette || 'Ctrl+K'})`}
        >
          <Command className="w-3 h-3 shrink-0" />
          <span className="hidden xl:inline">Comandos</span>
          <kbd className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
            {shortcuts?.commandPalette || 'Ctrl+K'}
          </kbd>
        </button>

        {onToggleFocusMode && (
          <button
            type="button"
            onClick={onToggleFocusMode}
            className={`hidden sm:inline-flex items-center justify-center h-7 w-7 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
              focusMode
                ? 'ld-nav-item-active border-transparent'
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.07]'
            }`}
            title={
              focusMode
                ? `Sair do modo foco (${shortcuts?.focusMode || 'Ctrl+Shift+F'})`
                : `Modo foco: expandir área de arquivos (${shortcuts?.focusMode || 'Ctrl+Shift+F'})`
            }
            aria-label={focusMode ? 'Sair do modo foco' : 'Ativar modo foco'}
            aria-pressed={focusMode}
          >
            {focusMode ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        <div className="hidden sm:block">
          <PWAInstallButton />
        </div>

        {/* Completed Operations History Popover */}
        <div className="relative hidden sm:block" ref={historyRef}>
          <button
            type="button"
            onClick={() => setHistoryOpen((o) => !o)}
            className={`relative h-7 w-7 rounded-md border inline-flex items-center justify-center transition-colors ${
              historyOpen
                ? 'ld-nav-item-active border-transparent'
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.07]'
            }`}
            title={`Histórico de operações (${operationHistory.length})`}
            aria-label="Histórico de operações"
          >
            <History className="w-3.5 h-3.5" />
            {operationHistory.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--ld-accent-solid)] text-white text-[9.5px] font-semibold flex items-center justify-center tabular-nums">
                {operationHistory.length > 99 ? '99+' : operationHistory.length}
              </span>
            )}
          </button>

          {historyOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border ld-glass-popover ld-animate-pop z-40 overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50/70 dark:bg-white/[0.03] border-b border-slate-200/70 dark:border-white/[0.07]">
                <div className="flex items-center gap-2 min-w-0">
                  <History className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Histórico de operações ({operationHistory.length})
                  </span>
                </div>
                {operationHistory.length > 0 && onClearOperationHistory && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearOperationHistory();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors"
                    title="Limpar histórico de operações"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Limpar</span>
                  </button>
                )}
              </div>

              {operationHistory.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <History className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Nenhuma operação registrada ainda
                  </p>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                    Cópias, movimentações, compressões e tarefas concluídas aparecerão aqui automaticamente.
                  </p>
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {operationHistory.map((item) => (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {item.status === 'done' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : item.status === 'error' ? (
                        <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.title}
                          </p>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                            {formatHistoryTime(item.finishedAt)}
                          </span>
                        </div>
                        {item.detail && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {item.detail}
                          </p>
                        )}
                        {((typeof item.totalBytes === 'number' && item.totalBytes > 0) ||
                          (typeof item.totalItems === 'number' && item.totalItems > 0)) && (
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
                            {typeof item.totalItems === 'number' && item.totalItems > 0
                              ? `${item.totalItems} ${item.totalItems === 1 ? 'item' : 'itens'}`
                              : ''}
                            {typeof item.totalItems === 'number' &&
                            item.totalItems > 0 &&
                            typeof item.totalBytes === 'number' &&
                            item.totalBytes > 0
                              ? ' · '
                              : ''}
                            {typeof item.totalBytes === 'number' && item.totalBytes > 0
                              ? formatBytes(item.totalBytes)
                              : ''}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Create new file/folder dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            disabled={!canCreateInActiveDir}
            onClick={() => setMenuOpen((o) => !o)}
            className="h-7 inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md ld-btn-primary disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            title={
              canCreateInActiveDir
                ? 'Criar novo arquivo ou pasta na pasta ativa'
                : 'Conecte uma pasta local com permissão de escrita para criar itens'
            }
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo</span>
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl border ld-glass-popover ld-animate-pop py-1.5 z-50">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFolder();
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FolderPlus className="w-4 h-4 text-slate-500" />
                <span>Nova pasta</span>
              </button>
              {onRequestBatchFolders && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestBatchFolders();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Criar várias pastas...</span>
                </button>
              )}

              <div className="my-1.5 border-t border-slate-200 dark:border-slate-800" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('docx');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileText className="w-4 h-4 text-[#2a5bd7] dark:text-[#86a8f2]" />
                <span>Documento Word (.docx)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('xlsx');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#1f8a4f] dark:text-[#6fd09a]" />
                <span>Planilha Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('csv');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#1f8a4f] dark:text-[#6fd09a]" />
                <span>Planilha CSV (.csv)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('md');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileCode2 className="w-4 h-4 text-[#5a55c9] dark:text-[#a9a5f2]" />
                <span>Nota Markdown (.md)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('txt');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileCode2 className="w-4 h-4 text-slate-500" />
                <span>Arquivo de texto (.txt)</span>
              </button>
            </div>
          )}
        </div>

        <div className="relative" ref={themeMenuRef}>
          <button
            type="button"
            onClick={() => {
              if (onSelectTheme) {
                setThemeMenuOpen((prev) => !prev);
              } else {
                onToggleTheme();
              }
            }}
            className="h-7 w-7 rounded-md border inline-flex items-center justify-center transition-colors border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.07]"
            title={theme === 'dark' ? 'Tema escuro (clique para alterar)' : 'Tema claro (clique para alterar)'}
            aria-label="Selecionar tema da interface"
            aria-expanded={themeMenuOpen}
          >
            {theme === 'dark' ? (
              <Moon className="w-3.5 h-3.5" />
            ) : (
              <Sun className="w-3.5 h-3.5" />
            )}
          </button>

          {themeMenuOpen && onSelectTheme && (
            <div
              className="absolute right-0 mt-2 w-60 border ld-glass-popover ld-animate-pop rounded-xl p-1.5 z-50"
              role="menu"
              aria-label="Escolher tema"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-400">
                Aparência
              </div>
              {(
                [
                  {
                    id: 'light' as ThemeMode,
                    label: 'Claro',
                    desc: 'Vidro translúcido claro',
                    swatchBg: '#f3f5fa',
                    swatchAccent: '#2f5bd3',
                    swatchBorder: '#c3ced1',
                  },
                  {
                    id: 'dark' as ThemeMode,
                    label: 'Escuro',
                    desc: 'Grafite translúcido',
                    swatchBg: '#0b0e14',
                    swatchAccent: '#6f8fe6',
                    swatchBorder: '#263137',
                  },
                ] as const
              ).map((opt) => {
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onSelectTheme(opt.id);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left ld-nav-item ${
                      active
                        ? 'ld-nav-item-active'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span
                      className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center border"
                      style={{
                        backgroundColor: opt.swatchBg,
                        borderColor: opt.swatchBorder,
                      }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: opt.swatchAccent }}
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold leading-tight">
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {opt.desc}
                      </p>
                    </div>
                    {active && (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                );
              })}

              {appearancePrefs && onChangeAppearancePrefs && (
                <>
                  <div className="my-1.5 border-t border-slate-200/80 dark:border-white/[0.08]" />
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 dark:text-slate-400">
                    Cor de destaque
                  </div>
                  <div
                    className="px-2 pb-1.5 flex items-center justify-between gap-1.5"
                    role="radiogroup"
                    aria-label="Cor de destaque"
                  >
                    {ACCENT_PRESET_OPTIONS.map((preset) => {
                      const active = appearancePrefs.accent === preset.id;
                      const swatch =
                        theme === 'dark' ? preset.swatchDark : preset.swatchLight;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() =>
                            onChangeAppearancePrefs({ accent: preset.id })
                          }
                          title={preset.label}
                          aria-label={`Destaque ${preset.label}`}
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                            active
                              ? 'ring-2 ring-offset-2 ring-slate-900/70 dark:ring-white/80 dark:ring-offset-slate-900 scale-105'
                              : 'hover:scale-105 opacity-85 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: swatch }}
                        >
                          {active && (
                            <Check className="w-3.5 h-3.5 text-white drop-shadow-xs stroke-[2.75]" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-400">
                    Superfície
                  </div>
                  <div className="px-2 pb-1">
                    <div
                      className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
                      role="group"
                      aria-label="Estilo de superfície"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onChangeAppearancePrefs({ surface: 'glass' })
                        }
                        className={`px-1.5 py-1.5 text-[11px] font-semibold rounded-md transition-all ${
                          appearancePrefs.surface === 'glass'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Mica
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeAppearancePrefs({ surface: 'solid' })
                        }
                        className={`px-1.5 py-1.5 text-[11px] font-semibold rounded-md transition-all ${
                          appearancePrefs.surface === 'solid'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Sólido
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (theme !== 'dark' && onSelectTheme) {
                            onSelectTheme('dark');
                          }
                          onChangeAppearancePrefs({ surface: 'oled' });
                        }}
                        className={`px-1.5 py-1.5 text-[11px] font-semibold rounded-md transition-all ${
                          appearancePrefs.surface === 'oled' && theme === 'dark'
                            ? 'bg-black text-white ring-1 ring-white/20'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        OLED
                      </button>
                    </div>
                  </div>
                </>
              )}

              {onChangeUiProfile && (
                <>
                  <div className="my-1.5 border-t border-slate-200/80 dark:border-white/[0.08]" />
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 dark:text-slate-400">
                    Perfil de interface
                  </div>
                  <div className="px-2 pb-1.5 space-y-1">
                    <div
                      className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]"
                      role="group"
                      aria-label="Perfil de interface"
                    >
                      <button
                        type="button"
                        onClick={() => onChangeUiProfile('essential')}
                        className={`px-2 py-1.5 text-[11px] font-semibold rounded-md transition-all ${
                          uiProfile === 'essential'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Essencial
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeUiProfile('studio')}
                        className={`px-2 py-1.5 text-[11px] font-semibold rounded-md transition-all ${
                          uiProfile === 'studio'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Estúdio
                      </button>
                    </div>
                    <p className="px-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {uiProfile === 'essential'
                        ? 'Visual limpo focado em pastas, busca, player e organização.'
                        : 'Todas as ferramentas avançadas, notas e painéis ativos.'}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
