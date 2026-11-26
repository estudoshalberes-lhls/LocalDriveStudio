import { useEffect, useRef, useState } from 'react';
import {
  Command,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Menu,
  Moon,
  Music,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { NewFileType, SearchMode, ThemeMode } from '../types/files';
import { PWAInstallButton } from './PWAControls';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchMode: SearchMode;
  onSearchModeChange: (mode: SearchMode) => void;
  contentIndexing: boolean;
  indexedContentCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  canCreateInActiveDir: boolean;
  onRequestNewFolder: () => void;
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
  onOpenYouTubeMp3?: () => void;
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
  { id: 'today', label: 'Editados Hoje' },
  { id: 'large_videos', label: 'Vídeos Grandes (> 10 MB)' },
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
  canCreateInActiveDir,
  onRequestNewFolder,
  onRequestNewFile,
  onOpenCommandPalette,
  onOpenMobileMenu,
  searchInputRef,
  onQuickSearchChip,
  onOpenYouTubeMp3,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  return (
    <header className="h-16 px-4 sm:px-6 border-b border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3 sm:gap-4 shrink-0">
      <div className="flex items-center gap-2.5 flex-1 max-w-2xl min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          aria-label="Abrir navegação"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="relative flex-1 min-w-0">
          <div className="flex items-center rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60 focus-within:border-blue-500 focus-within:bg-white dark:focus-within:bg-slate-900 transition-colors">
            <Search className="w-4 h-4 text-slate-400 ml-3.5 shrink-0 pointer-events-none" />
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
                  : 'Buscar arquivos e pastas por nome...'
              }
              className="flex-1 min-w-0 h-10 px-2.5 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
              aria-label="Buscar arquivos"
            />
            {!searchQuery && (
              <kbd
                className="hidden md:inline-flex items-center justify-center h-5 min-w-5 px-1.5 mr-1.5 rounded border border-slate-300/80 dark:border-slate-600 bg-white/70 dark:bg-slate-800 text-[10px] font-mono text-slate-400 dark:text-slate-400 pointer-events-none select-none shrink-0"
                aria-hidden="true"
              >
                /
              </kbd>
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
              className="hidden sm:flex items-center gap-0.5 p-0.5 mr-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-700/70 shrink-0"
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

          {searchFocused && onQuickSearchChip && (
            <div
              onMouseDown={(e) => e.preventDefault()}
              className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg px-3 py-2 flex flex-wrap items-center gap-1.5"
            >
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                Filtros rápidos:
              </span>
              {QUICK_SEARCH_CHIPS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    onQuickSearchChip(chip.id);
                    setSearchFocused(false);
                  }}
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:border-blue-300 dark:hover:border-blue-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          title="Abrir Paleta de Comandos (Ctrl+K)"
        >
          <Command className="w-3.5 h-3.5 text-slate-400" />
          <kbd className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Ctrl+K
          </kbd>
        </button>

        <PWAInstallButton />

        {onOpenYouTubeMp3 && (
          <button
            type="button"
            onClick={onOpenYouTubeMp3}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/90 dark:bg-red-950/50 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors whitespace-nowrap shrink-0"
            title="Baixar e converter vídeo do YouTube em MP3 diretamente na pasta selecionada"
          >
            <Music className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            <span className="hidden sm:inline">YouTube → MP3</span>
            <span className="sm:hidden">YT MP3</span>
          </button>
        )}

        {/* Create new file/folder dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            disabled={!canCreateInActiveDir}
            onClick={() => setMenuOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            title={
              canCreateInActiveDir
                ? 'Criar novo arquivo ou pasta na pasta ativa'
                : 'Conecte uma pasta local com permissão de escrita para criar itens'
            }
          >
            <Plus className="w-4 h-4" />
            <span>Novo</span>
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg py-1.5 z-30">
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

              <div className="my-1.5 border-t border-slate-200 dark:border-slate-800" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestNewFile('docx');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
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
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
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
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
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
                <FileCode2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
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

        <button
          type="button"
          onClick={onToggleTheme}
          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          title={theme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
          aria-label="Alternar tema claro e escuro"
        >
          {theme === 'dark' ? (
            <Sun className="w-4 h-4" />
          ) : (
            <Moon className="w-4 h-4" />
          )}
        </button>
      </div>
    </header>
  );
}
