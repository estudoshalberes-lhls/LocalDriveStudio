import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  FolderSync,
  FolderTree,
  HardDrive,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Moon,
  Palette,
  PanelRight,
  PenTool,
  PieChart,
  Pin,
  Replace,
  ScanText,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import type {
  LocalEntry,
  NewFileType,
  PinnedFolderShortcut,
  ThemeMode,
  UiProfileMode,
  ViewMode,
  WorkspaceRecord,
} from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface CommandItem {
  id: string;
  group: 'Ações rápidas' | 'Espaços de Trabalho' | 'Arquivos e Pastas';
  label: string;
  subtitle?: string;
  icon: React.ReactNode;
  onRun: () => void;
}

interface CommandPaletteModalProps {
  entries: LocalEntry[];
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string | null;
  canMutate: boolean;
  theme: ThemeMode;
  viewMode: ViewMode;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onSelectWorkspace: (ws: WorkspaceRecord) => void;
  onConnectFolder: () => void;
  onCreateFolder: () => void;
  onCreateFile: (type: NewFileType) => void;
  onOpenStorageAnalyzer: () => void;
  onOpenFolderOrganizer?: () => void;
  onOpenIntegrityChecker?: () => void;
  onOpenFolderSync?: () => void;
  onOpenBatchFindReplace?: () => void;
  onOpenPdfDossier?: () => void;
  onOpenOcr?: () => void;
  onOpenWhiteboard?: () => void;
  onOpenCalendarTimeline?: () => void;
  onOpenSpatialBoard?: () => void;
  onOpenDiskTreemap?: () => void;
  pinnedFolders?: PinnedFolderShortcut[];
  onNavigatePath?: (path: string) => void;
  onToggleTheme: () => void;
  onSelectTheme?: (mode: ThemeMode) => void;
  onToggleViewMode: () => void;
  onToggleDetails: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  uiProfile?: UiProfileMode;
  onChangeUiProfile?: (mode: UiProfileMode) => void;
}

export function CommandPaletteModal({
  entries,
  workspaces,
  activeWorkspaceId,
  canMutate,
  theme,
  viewMode,
  onClose,
  onOpenEntry,
  onSelectWorkspace,
  onConnectFolder,
  onCreateFolder,
  onCreateFile,
  onOpenStorageAnalyzer,
  onOpenFolderOrganizer,
  onOpenIntegrityChecker,
  onOpenFolderSync,
  onOpenBatchFindReplace,
  onOpenPdfDossier,
  onOpenOcr,
  onOpenWhiteboard,
  onOpenCalendarTimeline,
  onOpenSpatialBoard,
  onOpenDiskTreemap,
  pinnedFolders = [],
  onNavigatePath,
  onToggleTheme,
  onSelectTheme,
  onToggleViewMode,
  onToggleDetails,
  focusMode = false,
  onToggleFocusMode,
  uiProfile = 'studio',
  onChangeUiProfile,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const allItems = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CommandItem[] = [];

    const actions: CommandItem[] = [
      {
        id: 'act-connect',
        group: 'Ações rápidas',
        label: 'Conectar nova pasta do HD local',
        subtitle: 'File System Access API',
        icon: <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
        onRun: onConnectFolder,
      },
      {
        id: 'act-analyzer',
        group: 'Ações rápidas',
        label: 'Analisar armazenamento e duplicados (SHA-256)',
        subtitle: 'Encontrar arquivos idênticos e maiores itens no HD',
        icon: <HardDrive className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        onRun: onOpenStorageAnalyzer,
      },
      {
        id: 'act-theme',
        group: 'Ações rápidas',
        label:
          theme === 'light'
            ? 'Alternar para tema escuro'
            : theme === 'dark'
              ? 'Alternar para tema Preto e Azul'
              : 'Alternar para tema claro',
        subtitle:
          theme === 'black-blue'
            ? 'Atual: Preto e Azul'
            : theme === 'dark'
              ? 'Atual: Escuro'
              : 'Atual: Claro',
        icon:
          theme === 'black-blue' ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : theme === 'dark' ? (
            <Palette className="w-4 h-4 text-blue-400" />
          ) : (
            <Moon className="w-4 h-4 text-slate-500" />
          ),
        onRun: onToggleTheme,
      },
      ...(onSelectTheme && theme !== 'black-blue'
        ? [
            {
              id: 'act-theme-black-blue',
              group: 'Ações rápidas' as const,
              label: 'Ativar tema Preto e Azul',
              subtitle: 'Preto OLED com destaques em azul pastel suave',
              icon: <Palette className="w-4 h-4 text-blue-500" />,
              onRun: () => onSelectTheme('black-blue'),
            },
          ]
        : []),
      {
        id: 'act-view',
        group: 'Ações rápidas',
        label:
          viewMode === 'list'
            ? 'Alternar para visualização em Grade'
            : 'Alternar para visualização em Lista',
        icon: <LayoutGrid className="w-4 h-4 text-slate-500" />,
        onRun: onToggleViewMode,
      },
      {
        id: 'act-details',
        group: 'Ações rápidas',
        label: 'Alternar painel de detalhes e prévia rápida',
        subtitle: 'Atalho: Espaço',
        icon: <PanelRight className="w-4 h-4 text-slate-500" />,
        onRun: onToggleDetails,
      },
      ...(onToggleFocusMode
        ? [
            {
              id: 'act-focus-mode',
              group: 'Ações rápidas' as const,
              label: focusMode
                ? 'Sair do Modo Foco (restaurar painéis)'
                : 'Ativar Modo Foco (ocultar barra lateral e detalhes)',
              subtitle: 'Atalho: Ctrl+Shift+F',
              icon: focusMode ? (
                <Minimize2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              ) : (
                <Maximize2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              ),
              onRun: onToggleFocusMode,
            },
          ]
        : []),
    ];

    if (onOpenBatchFindReplace) {
      actions.push({
        id: 'act-batch-find-replace',
        group: 'Ações rápidas',
        label: 'Busca e substituição em lote (Regex multi-arquivos)',
        subtitle: 'Pesquisar e substituir padrões em vários arquivos de texto e código',
        icon: <Replace className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
        onRun: onOpenBatchFindReplace,
      });
    }

    if (onOpenPdfDossier) {
      actions.push({
        id: 'act-pdf-dossier',
        group: 'Ações rápidas',
        label: 'Montar Dossiê PDF misto (PDF + Imagens + Markdown)',
        subtitle: 'Combinar múltiplos formatos com capa e sumário em PDF',
        icon: <BookOpen className="w-4 h-4 text-violet-600 dark:text-violet-400" />,
        onRun: onOpenPdfDossier,
      });
    }

    if (onOpenIntegrityChecker) {
      actions.push({
        id: 'act-integrity',
        group: 'Ações rápidas',
        label: 'Verificador de integridade SHA-256 (.sha256)',
        subtitle: 'Gerar ou conferir manifesto de arquivos locais',
        icon: <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        onRun: onOpenIntegrityChecker,
      });
    }

    if (onOpenOcr) {
      actions.push({
        id: 'act-ocr',
        group: 'Ações rápidas',
        label: 'OCR Local: extrair texto de imagem ou PDF',
        subtitle: 'Reconhecimento de texto offline em português, inglês e espanhol',
        icon: <ScanText className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />,
        onRun: onOpenOcr,
      });
    }

    if (onOpenWhiteboard) {
      actions.push({
        id: 'act-whiteboard',
        group: 'Ações rápidas',
        label: 'Quadro Branco Vetorial (.svg)',
        subtitle: 'Desenhar diagramas e fluxos com exportação SVG ou PNG',
        icon: <PenTool className="w-4 h-4 text-violet-600 dark:text-violet-400" />,
        onRun: onOpenWhiteboard,
      });
    }

    if (onOpenCalendarTimeline) {
      actions.push({
        id: 'act-calendar-timeline',
        group: 'Ações rápidas',
        label: 'Calendário & Linha do Tempo ("Achar pelo Dia em que Editei")',
        subtitle: 'Encontrar arquivos pela data exata de modificação no HD',
        icon: <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
        onRun: onOpenCalendarTimeline,
      });
    }

    if (onOpenSpatialBoard) {
      actions.push({
        id: 'act-spatial-board',
        group: 'Ações rápidas',
        label: 'Mesa Infinita Visual de Projetos (Canvas Livre)',
        subtitle: 'Organizar arquivos reais, notas adesivas e conexões visualmente',
        icon: <LayoutDashboard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        onRun: onOpenSpatialBoard,
      });
    }

    if (onOpenDiskTreemap) {
      actions.push({
        id: 'act-disk-treemap',
        group: 'Ações rápidas',
        label: 'Mapeador Visual de Espaço em Disco (Treemap Interativo)',
        subtitle: 'Visualizar blocos proporcionais ao tamanho de pastas e arquivos no HD',
        icon: <PieChart className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
        onRun: onOpenDiskTreemap,
      });
    }

    if (onNavigatePath && pinnedFolders.length > 0) {
      pinnedFolders.slice(0, 9).forEach((pf, idx) => {
        actions.push({
          id: `act-pin-${pf.path}`,
          group: 'Ações rápidas',
          label: `Ir para pasta fixada "${pf.name}" (Alt+${idx + 1})`,
          subtitle: pf.path || 'Pasta raiz',
          icon: <Pin className="w-4 h-4 text-amber-500 dark:text-amber-400" />,
          onRun: () => onNavigatePath(pf.path),
        });
      });
    }

    if (canMutate) {
      if (onOpenFolderSync) {
        actions.unshift({
          id: 'act-folder-sync',
          group: 'Ações rápidas',
          label: 'Sync Local: backup incremental entre pastas',
          subtitle: 'Comparar e espelhar arquivos novos ou modificados para outra pasta',
          icon: <FolderSync className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
          onRun: onOpenFolderSync,
        });
      }
      if (onChangeUiProfile) {
        actions.push({
          id: 'act-toggle-ui-profile',
          group: 'Ações rápidas',
          label:
            uiProfile === 'essential'
              ? 'Ativar perfil Estúdio Completo'
              : 'Ativar perfil Essencial (visual limpo)',
          subtitle:
            uiProfile === 'essential'
              ? 'Mostrar todas as ferramentas avançadas, notas e painéis'
              : 'Ocultar estúdios avançados e manter apenas o explorador essencial',
          icon: <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
          onRun: () =>
            onChangeUiProfile(
              uiProfile === 'essential' ? 'studio' : 'essential'
            ),
        });
      }
      if (onOpenFolderOrganizer) {
        actions.unshift({
          id: 'act-organize-folder',
          group: 'Ações rápidas',
          label: 'Organizar arquivos automaticamente por tipo',
          subtitle: 'Criar pastas por tipo, extensão, tamanho ou regras e mover direto',
          icon: <FolderTree className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
          onRun: onOpenFolderOrganizer,
        });
      }
      actions.unshift(
        {
          id: 'act-new-folder',
          group: 'Ações rápidas',
          label: 'Criar nova pasta',
          icon: <FolderPlus className="w-4 h-4 text-slate-500" />,
          onRun: onCreateFolder,
        },
        {
          id: 'act-new-docx',
          group: 'Ações rápidas',
          label: 'Novo documento Word (.docx)',
          icon: <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
          onRun: () => onCreateFile('docx'),
        },
        {
          id: 'act-new-xlsx',
          group: 'Ações rápidas',
          label: 'Nova planilha Excel (.xlsx)',
          icon: (
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          ),
          onRun: () => onCreateFile('xlsx'),
        },
        {
          id: 'act-new-md',
          group: 'Ações rápidas',
          label: 'Nova nota Markdown (.md)',
          icon: <FileCode2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
          onRun: () => onCreateFile('md'),
        },
        {
          id: 'act-new-txt',
          group: 'Ações rápidas',
          label: 'Novo arquivo de texto (.txt)',
          icon: <FileCode2 className="w-4 h-4 text-slate-500" />,
          onRun: () => onCreateFile('txt'),
        }
      );
    }

    for (const act of actions) {
      if (
        !q ||
        act.label.toLowerCase().includes(q) ||
        act.subtitle?.toLowerCase().includes(q)
      ) {
        list.push(act);
      }
    }

    // Workspaces
    for (const ws of workspaces) {
      if (ws.id === activeWorkspaceId) continue;
      if (!q || ws.name.toLowerCase().includes(q)) {
        list.push({
          id: `ws-${ws.id}`,
          group: 'Espaços de Trabalho',
          label: `Alternar para "${ws.name}"`,
          subtitle: 'Espaço de trabalho local',
          icon: <Folder className="w-4 h-4 text-blue-500" />,
          onRun: () => onSelectWorkspace(ws),
        });
      }
    }

    // Matching files & folders (capped to 30 for instant responsiveness)
    const matchedEntries = entries
      .filter((e) =>
        q
          ? e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)
          : true
      )
      .slice(0, q ? 30 : 12);

    for (const entry of matchedEntries) {
      list.push({
        id: `entry-${entry.path}`,
        group: 'Arquivos e Pastas',
        label: entry.name,
        subtitle:
          entry.kind === 'directory'
            ? entry.parentPath || 'Pasta raiz'
            : `${entry.parentPath ? `${entry.parentPath} · ` : ''}${formatBytes(entry.size)}`,
        icon: (
          <FileTypeIcon
            category={entry.category}
            extension={entry.extension}
            className="w-4 h-4"
          />
        ),
        onRun: () => onOpenEntry(entry),
      });
    }

    return list;
  }, [
    activeWorkspaceId,
    canMutate,
    entries,
    onConnectFolder,
    onCreateFile,
    onCreateFolder,
    onNavigatePath,
    onOpenBatchFindReplace,
    onOpenEntry,
    onOpenFolderOrganizer,
    onOpenFolderSync,
    onOpenIntegrityChecker,
    onOpenOcr,
    onOpenPdfDossier,
    onOpenStorageAnalyzer,
    onOpenWhiteboard,
    onSelectTheme,
    onSelectWorkspace,
    onToggleDetails,
    onToggleFocusMode,
    onToggleTheme,
    onToggleViewMode,
    onChangeUiProfile,
    focusMode,
    pinnedFolders,
    query,
    theme,
    uiProfile,
    viewMode,
    workspaces,
  ]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(allItems.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && allItems[activeIdx]) {
      e.preventDefault();
      const target = allItems[activeIdx];
      onClose();
      target.onRun();
    }
  };

  let lastGroup: string | null = null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Paleta de comandos"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search bar */}
        <div className="flex items-center gap-2.5 px-4 h-13 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir para arquivo, pasta, espaço de trabalho ou comando..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar paleta"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[58vh] overflow-y-auto p-2">
          {allItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum comando ou arquivo corresponde a &ldquo;{query}&rdquo;.
            </div>
          ) : (
            allItems.map((item, idx) => {
              const showGroupHeader = item.group !== lastGroup;
              lastGroup = item.group;
              const active = idx === activeIdx;

              return (
                <div key={item.id}>
                  {showGroupHeader && (
                    <div className="px-3 pt-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      onClose();
                      item.onRun();
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-100'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">
                        {item.label}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>↑↓ navegar · Enter executar · Esc fechar</span>
          <span className="font-mono">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
