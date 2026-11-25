import {
  Clock,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Tag,
  X,
} from 'lucide-react';
import type {
  FileTag,
  FilterCategory,
  LocalEntry,
  PermissionMode,
  SidebarSection,
  WorkspaceRecord,
} from '../types/files';
import { StorageUsageChart } from './StorageUsageChart';

interface SidebarProps {
  rootName: string | null;
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string | null;
  activeSection: SidebarSection;
  activeFilter: FilterCategory;
  activeTagId: string | null;
  tags: FileTag[];
  tagCounts: Record<string, number>;
  permissionMode: PermissionMode;
  categoryCounts: Record<FilterCategory, number>;
  indexedEntries: LocalEntry[];
  indexing: boolean;
  recentCount: number;
  favoritesCount: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (workspace: WorkspaceRecord) => void;
  onRemoveWorkspace: (workspaceId: string) => void;
  onSelectSection: (section: SidebarSection) => void;
  onSelectFilter: (filter: FilterCategory) => void;
  onSelectTag: (tagId: string | null) => void;
  onOpenStorageAnalyzer: () => void;
  onConnectFolder: () => void;
  onFallbackFolder: () => void;
  onReauthorize: () => void;
}

export function Sidebar({
  rootName,
  workspaces,
  activeWorkspaceId,
  activeSection,
  activeFilter,
  activeTagId,
  tags,
  tagCounts,
  permissionMode,
  categoryCounts,
  indexedEntries,
  indexing,
  recentCount,
  favoritesCount,
  isOpenMobile,
  onCloseMobile,
  onSelectWorkspace,
  onRemoveWorkspace,
  onSelectSection,
  onSelectFilter,
  onSelectTag,
  onOpenStorageAnalyzer,
  onConnectFolder,
  onFallbackFolder,
  onReauthorize,
}: SidebarProps) {
  const navItems: {
    id: SidebarSection;
    label: string;
    icon: typeof HardDrive;
    count?: number;
  }[] = [
    { id: 'drive', label: 'Meu HD Conectado', icon: HardDrive },
    { id: 'recent', label: 'Recentes', icon: Clock, count: recentCount },
    { id: 'favorites', label: 'Favoritos', icon: Star, count: favoritesCount },
  ];

  const filterItems: {
    id: FilterCategory;
    label: string;
    icon: typeof Layers;
  }[] = [
    { id: 'all', label: 'Todos os arquivos', icon: Layers },
    { id: 'document', label: 'Documentos', icon: FileText },
    { id: 'spreadsheet', label: 'Planilhas', icon: FileSpreadsheet },
    { id: 'pdf', label: 'PDFs', icon: FileText },
    { id: 'text', label: 'Texto e Código', icon: FileCode2 },
    { id: 'media', label: 'Imagens e Mídia', icon: ImageIcon },
  ];

  const renderPermissionStatus = () => {
    switch (permissionMode) {
      case 'granted':
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Leitura e escrita ativa</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Pasta: {rootName}
            </p>
          </div>
        );
      case 'prompt':
        return (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>Permissão expirada</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reautorize o acesso à pasta {rootName} para continuar editando no
              HD.
            </p>
            <button
              type="button"
              onClick={onReauthorize}
              className="w-full py-1.5 px-3 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white transition-colors"
            >
              Reconectar pasta
            </button>
          </div>
        );
      case 'denied':
        return (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-red-700 dark:text-red-400">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Permissão negada</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              O navegador bloqueou a gravação. Reconecte ou use o modo fallback.
            </p>
            <button
              type="button"
              onClick={onReauthorize}
              className="w-full py-1.5 px-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Tentar novamente
            </button>
          </div>
        );
      case 'fallback':
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Modo fallback (leitura)</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Alterações são salvas baixando a cópia atualizada.
            </p>
          </div>
        );
      default:
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
              <HardDrive className="w-4 h-4 shrink-0" />
              <span>Nenhuma pasta conectada</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-500">
              100% local no seu navegador. Nenhum dado sai do seu computador.
            </p>
          </div>
        );
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full w-64 bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800">
      {/* Brand header */}
      <div className="flex items-center justify-between px-5 h-16 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
            <HardDrive className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
            LocalDrive Studio
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          aria-label="Fechar menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary CTA */}
      <div className="px-4 pb-3 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onConnectFolder();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors whitespace-nowrap"
        >
          <FolderPlus className="w-4 h-4 shrink-0" />
          <span>Conectar Pasta Local</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onFallbackFolder();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 transition-colors whitespace-nowrap"
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0" />
          <span>Abrir via seleção (fallback)</span>
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 space-y-5 pb-3">
        {/* Multi-workspaces switcher */}
        {workspaces.length > 0 && (
          <div>
            <div className="px-3 pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
              Espaços de Trabalho ({workspaces.length})
            </div>
            <div className="space-y-0.5">
              {workspaces.map((ws) => {
                const isActive =
                  ws.id === activeWorkspaceId && permissionMode !== 'fallback';
                return (
                  <div
                    key={ws.id}
                    className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(ws);
                        onCloseMobile();
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      title={`Alternar para pasta local "${ws.name}"`}
                    >
                      <Folder className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{ws.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveWorkspace(ws.id);
                      }}
                      className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
                      title="Remover atalho da lista (não apaga a pasta do HD)"
                      aria-label={`Remover espaço de trabalho ${ws.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id && !activeTagId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTag(null);
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Category filters */}
        <div>
          <div className="px-3 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            Filtrar por tipo
          </div>
          <div className="space-y-0.5">
            {filterItems.map((item) => {
              const Icon = item.icon;
              const active = activeFilter === item.id && !activeTagId;
              const count = categoryCounts[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTag(null);
                    onSelectFilter(item.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-sm transition-colors ${
                    active
                      ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {rootName && count > 0 && (
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom Tags filter */}
        {rootName && tags.length > 0 && (
          <div>
            <div className="px-3 pb-1.5 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Tag className="w-3 h-3" />
                Etiquetas
              </span>
              {activeTagId && (
                <button
                  type="button"
                  onClick={() => onSelectTag(null)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>
            <div className="space-y-0.5">
              {tags.map((tag) => {
                const active = activeTagId === tag.id;
                const count = tagCounts[tag.id] ?? 0;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => {
                      onSelectTag(active ? null : tag.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs transition-colors ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="truncate">{tag.name}</span>
                    </span>
                    {count > 0 && (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      {/* Storage usage pie chart by file type + Analyzer trigger */}
      {rootName && (
        <StorageUsageChart
          indexedEntries={indexedEntries}
          indexing={indexing}
          onSelectFilter={(filter) => {
            onSelectTag(null);
            onSelectFilter(filter);
            onCloseMobile();
          }}
          onOpenAnalyzer={() => {
            onOpenStorageAnalyzer();
            onCloseMobile();
          }}
        />
      )}

      {/* Bottom local disk permission summary */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 shrink-0">
        {renderPermissionStatus()}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
