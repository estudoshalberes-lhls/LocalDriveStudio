import { memo, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Camera,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  FileCode2,
  FileSpreadsheet,
  FileStack,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutDashboard,
  Lock,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart as PieChartIcon,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Replace,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  StickyNote,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  FileTag,
  FilterCategory,
  LocalEntry,
  PermissionMode,
  PinnedFolderShortcut,
  QuickAccessFolder,
  SidebarSection,
  SmartFolder,
  UiProfileMode,
  WorkspaceRecord,
} from '../types/files';
import { lazyNamed } from '../utils/lazyComponent';
import type { ShortcutMap } from '../utils/appShortcuts';

const StorageUsageChart = lazyNamed(
  () => import('./StorageUsageChart'),
  'StorageUsageChart'
);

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
  trashCount?: number;
  studyNotesCount?: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (workspace: WorkspaceRecord) => void;
  onOpenWorkspaceInNewTab?: (workspace: WorkspaceRecord) => void;
  onRemoveWorkspace: (workspaceId: string) => void;
  onSelectSection: (section: SidebarSection) => void;
  onSelectFilter: (filter: FilterCategory) => void;
  onSelectTag: (tagId: string | null) => void;
  smartFolders?: SmartFolder[];
  activeSmartFolderId?: string | null;
  onSelectSmartFolder?: (folder: SmartFolder) => void;
  onDeleteSmartFolder?: (folderId: string) => void;
  pinnedFolders?: PinnedFolderShortcut[];
  currentPath?: string;
  folderPaths?: string[];
  pinnedTabPaths?: Set<string>;
  lockedFolderPaths?: Set<string>;
  onSelectPinnedFolder?: (path: string) => void;
  onPinFolderToTab?: (path: string) => void;
  onUnpinFolder?: (path: string) => void;
  quickAccessFolders?: QuickAccessFolder[];
  activeQuickAccessId?: string | null;
  isCurrentFolderInQuickAccess?: boolean;
  fsApiSupported?: boolean;
  onSelectQuickAccessFolder?: (folder: QuickAccessFolder) => void;
  onOpenQuickAccessInNewTab?: (folder: QuickAccessFolder) => void;
  onPinHdFolder?: () => void;
  onTogglePinCurrentFolderQuickAccess?: () => void;
  onRemoveQuickAccessFolder?: (id: string) => void;
  onOpenStorageAnalyzer: () => void;
  onConnectFolder: () => void;
  onFallbackFolder: () => void;
  onReauthorize: () => void;
  uiProfile?: UiProfileMode;
  canMutate?: boolean;
  onDropEntriesOnFolder?: (
    paths: string[],
    targetDirPath: string,
    operation: 'move' | 'copy'
  ) => void;
  shortcuts?: ShortcutMap;
  onOpenBatchRename?: () => void;
  onOpenBatchFindReplace?: () => void;
  onOpenBatchImageModal?: () => void;
  onOpenBatchPdf?: () => void;
  onOpenBatchAudioTags?: () => void;
  onOpenPhotoGallery?: () => void;
  onOpenPrivacySanitizer?: () => void;
  onOpenShortcutsModal?: () => void;
}

interface HdFolderTreeNode {
  name: string;
  path: string;
  children: HdFolderTreeNode[];
}

function buildHdFolderTree(paths: string[]): HdFolderTreeNode[] {
  const rootMap = new Map<string, HdFolderTreeNode>();
  const nodeByPath = new Map<string, HdFolderTreeNode>();

  const cleanPaths = Array.from(
    new Set(
      paths
        .map((p) => p.replace(/^\/+|\/+$/g, '').trim())
        .filter((p) => p.length > 0 && !p.startsWith('.localdrive_trash'))
    )
  ).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));

  for (const fullPath of cleanPaths) {
    const parts = fullPath.split('/').filter(Boolean);
    let acc = '';
    for (let i = 0; i < parts.length; i += 1) {
      const segment = parts[i];
      const nextPath = acc ? `${acc}/${segment}` : segment;
      if (!nodeByPath.has(nextPath)) {
        const node: HdFolderTreeNode = {
          name: segment,
          path: nextPath,
          children: [],
        };
        nodeByPath.set(nextPath, node);
        if (i === 0) {
          rootMap.set(nextPath, node);
        } else {
          const parent = nodeByPath.get(acc);
          if (parent) parent.children.push(node);
        }
      }
      acc = nextPath;
    }
  }

  const sortRecursive = (nodes: HdFolderTreeNode[]) => {
    nodes.sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
    );
    for (const n of nodes) {
      if (n.children.length > 0) sortRecursive(n.children);
    }
  };

  const roots = Array.from(rootMap.values());
  sortRecursive(roots);
  return roots;
}

export const Sidebar = memo(function Sidebar({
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
  trashCount = 0,
  studyNotesCount = 0,
  collapsed,
  onToggleCollapse,
  isOpenMobile,
  onCloseMobile,
  onSelectWorkspace,
  onOpenWorkspaceInNewTab,
  onRemoveWorkspace,
  onSelectSection,
  onSelectFilter,
  onSelectTag,
  smartFolders = [],
  activeSmartFolderId = null,
  onSelectSmartFolder,
  onDeleteSmartFolder,
  pinnedFolders = [],
  currentPath = '',
  folderPaths = [],
  pinnedTabPaths,
  lockedFolderPaths,
  onSelectPinnedFolder,
  onPinFolderToTab,
  onUnpinFolder,
  quickAccessFolders = [],
  activeQuickAccessId = null,
  isCurrentFolderInQuickAccess = false,
  fsApiSupported = true,
  onSelectQuickAccessFolder,
  onOpenQuickAccessInNewTab,
  onPinHdFolder,
  onTogglePinCurrentFolderQuickAccess,
  onRemoveQuickAccessFolder,
  onOpenStorageAnalyzer,
  onConnectFolder,
  onFallbackFolder,
  onReauthorize,
  uiProfile = 'studio',
  canMutate = false,
  onDropEntriesOnFolder,
  shortcuts,
  onOpenBatchRename,
  onOpenBatchFindReplace,
  onOpenBatchImageModal,
  onOpenBatchPdf,
  onOpenBatchAudioTags,
  onOpenPhotoGallery,
  onOpenPrivacySanitizer,
  onOpenShortcutsModal,
}: SidebarProps) {
  const [openQuickAccess, setOpenQuickAccess] = useState(true);
  const [openWorkspaces, setOpenWorkspaces] = useState(false);
  const [openHdSubfolders, setOpenHdSubfolders] = useState(true);
  const [expandedFolderPaths, setExpandedFolderPaths] = useState<Set<string>>(
    () => new Set()
  );
  const [openFilters, setOpenFilters] = useState(true);
  const [openBatchOps, setOpenBatchOps] = useState(true);
  const [openTags, setOpenTags] = useState(true);
  const [openSmartFolders, setOpenSmartFolders] = useState(false);
  const [openPinned, setOpenPinned] = useState(false);
  const [openStorage, setOpenStorage] = useState(false);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  const parseDraggedPaths = (e: React.DragEvent): string[] => {
    try {
      const raw = e.dataTransfer.getData('application/x-localdrive-paths');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === 'string')
        : [];
    } catch {
      return [];
    }
  };

  const handleFolderDragOver = (
    e: React.DragEvent,
    targetDirPath: string
  ) => {
    if (!canMutate || !onDropEntriesOnFolder) return;
    if (!e.dataTransfer.types.includes('application/x-localdrive-paths')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.altKey || e.ctrlKey ? 'copy' : 'move';
    if (dropTargetPath !== targetDirPath) {
      setDropTargetPath(targetDirPath);
    }
  };

  const handleFolderDragLeave = (targetDirPath: string) => {
    if (dropTargetPath === targetDirPath) {
      setDropTargetPath(null);
    }
  };

  const handleFolderDrop = (e: React.DragEvent, targetDirPath: string) => {
    setDropTargetPath(null);
    if (!canMutate || !onDropEntriesOnFolder) return;
    const paths = parseDraggedPaths(e);
    if (paths.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    onDropEntriesOnFolder(
      paths,
      targetDirPath,
      e.altKey || e.ctrlKey ? 'copy' : 'move'
    );
  };

  const hdFolderTree = useMemo(
    () => buildHdFolderTree(folderPaths),
    [folderPaths]
  );

  // Auto-expand ancestor folders in the HD tree when navigating into a subfolder
  useEffect(() => {
    const clean = currentPath.replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const parts = clean.split('/').filter(Boolean);
    if (parts.length === 0) return;
    setExpandedFolderPaths((prev) => {
      let changed = false;
      const next = new Set(prev);
      let acc = '';
      for (const seg of parts) {
        acc = acc ? `${acc}/${seg}` : seg;
        if (!next.has(acc)) {
          next.add(acc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentPath]);

  const toggleExpandFolder = (folderPath: string) => {
    setExpandedFolderPaths((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  };

  const renderHdFolderNodes = (
    nodes: HdFolderTreeNode[],
    depth: number
  ): React.ReactNode => {
    if (depth > 6) return null;
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = expandedFolderPaths.has(node.path);
      const isCurrent =
        activeSection === 'drive' && currentPath === node.path;
      const isTabPinned = pinnedTabPaths?.has(node.path) ?? false;
      const isLocked = lockedFolderPaths?.has(node.path) ?? false;
      const isDropHover = dropTargetPath === node.path;

      return (
        <div key={node.path}>
          <div
            onDragOver={(e) => handleFolderDragOver(e, node.path)}
            onDragLeave={() => handleFolderDragLeave(node.path)}
            onDrop={(e) => handleFolderDrop(e, node.path)}
            className={`group flex items-center gap-1 pr-1.5 py-1 rounded-md text-xs transition-colors ${
              isDropHover
                ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500 font-medium'
                : isCurrent
                  ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
            style={{ paddingLeft: `${8 + depth * 12}px` }}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpandFolder(node.path);
                }}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                aria-label={isExpanded ? 'Recolher subpastas' : 'Expandir subpastas'}
              >
                {isExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => {
                onSelectTag(null);
                onSelectPinnedFolder?.(node.path);
                onCloseMobile();
              }}
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-0.5"
              title={`Abrir ${node.path}`}
            >
              {isCurrent || (hasChildren && isExpanded) ? (
                <FolderOpen className="w-3.5 h-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
              ) : (
                <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
              )}
              <span className="truncate flex-1">{node.name}</span>
              {isLocked && (
                <Lock className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
            </button>

            {onPinFolderToTab && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPinFolderToTab(node.path);
                }}
                className={`p-0.5 rounded transition-opacity shrink-0 ${
                  isTabPinned
                    ? 'opacity-100 text-amber-500 dark:text-amber-400 hover:text-amber-600'
                    : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400'
                }`}
                title={
                  isTabPinned
                    ? 'Desanexar pasta da barra de abas'
                    : 'Anexar pasta na barra de abas'
                }
                aria-label={
                  isTabPinned
                    ? `Desanexar ${node.name} das abas`
                    : `Anexar ${node.name} nas abas`
                }
              >
                <Pin className="w-3 h-3" />
              </button>
            )}
          </div>
          {hasChildren && isExpanded && (
            <div>{renderHdFolderNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  const navItems = useMemo(() => {
    const base: {
      id: SidebarSection;
      label: string;
      icon: typeof HardDrive;
      count?: number;
    }[] = [
      { id: 'dashboard', label: 'Painel', icon: LayoutDashboard },
      { id: 'drive', label: 'Meu HD Conectado', icon: HardDrive },
      { id: 'notes', label: 'Notas de Estudo', icon: StickyNote, count: studyNotesCount },
      { id: 'recent', label: 'Recentes', icon: Clock, count: recentCount },
      { id: 'favorites', label: 'Favoritos', icon: Star, count: favoritesCount },
      { id: 'trash', label: 'Lixeira', icon: Trash2, count: trashCount },
    ];
    if (uiProfile === 'essential') {
      return base.filter((i) => i.id !== 'dashboard' && i.id !== 'notes');
    }
    return base;
  }, [favoritesCount, recentCount, studyNotesCount, trashCount, uiProfile]);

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

  // Compact desktop icon rail when sidebar is collapsed
  const collapsedRail = (
    <div className="flex flex-col items-center h-full w-[68px] bg-slate-50 dark:bg-slate-950 border-r border-slate-200/90 dark:border-slate-800 py-3 gap-2">
      <button
        type="button"
        onClick={onToggleCollapse}
        className="w-10 h-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center transition-colors"
        title="Expandir barra lateral"
        aria-label="Expandir barra lateral"
      >
        <PanelLeftOpen className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={onConnectFolder}
        className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 flex items-center justify-center transition-colors"
        title="Conectar Pasta Local"
        aria-label="Conectar Pasta Local"
      >
        <FolderPlus className="w-4 h-4" />
      </button>

      <div className="w-8 border-t border-slate-200 dark:border-slate-800 my-1" />

      {quickAccessFolders.length > 0 && (
        <div className="flex flex-col items-center gap-1 w-full px-2">
          {quickAccessFolders.slice(0, 5).map((qa) => {
            const isActive = activeQuickAccessId === qa.id;
            const initials = qa.name
              .trim()
              .split(/[\s_-]+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() ?? '')
              .join('') || qa.name.slice(0, 2).toUpperCase();
            return (
              <button
                key={qa.id}
                type="button"
                onClick={() => onSelectQuickAccessFolder?.(qa)}
                title={`Acesso Rápido: ${qa.name}${qa.relativePath ? ` (${qa.relativePath})` : ''}`}
                aria-label={`Alternar para projeto ${qa.name}`}
                className={`w-10 h-9 rounded-lg text-[11px] font-bold tracking-tight flex items-center justify-center transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-200/70 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-700 dark:hover:text-blue-300'
                }`}
              >
                {initials}
              </button>
            );
          })}
          {fsApiSupported && onPinHdFolder && (
            <button
              type="button"
              onClick={onPinHdFolder}
              title="Fixar pasta do HD no Acesso Rápido"
              aria-label="Fixar pasta do HD no Acesso Rápido"
              className="w-10 h-7 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
          <div className="w-8 border-t border-slate-200 dark:border-slate-800 my-1" />
        </div>
      )}

      <nav className="flex-1 flex flex-col items-center gap-1 overflow-y-auto w-full px-2">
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
              }}
              title={item.label}
              aria-label={item.label}
              className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors ${
                active
                  ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}

        <div className="w-8 border-t border-slate-200 dark:border-slate-800 my-1.5" />

        {filterItems.slice(1).map((item) => {
          const Icon = item.icon;
          const active = activeFilter === item.id && !activeTagId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTag(null);
                onSelectFilter(item.id);
              }}
              title={item.label}
              aria-label={item.label}
              className={`w-10 h-9 rounded-lg flex items-center justify-center transition-colors ${
                active
                  ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}
      </nav>

      {rootName && (
        <button
          type="button"
          onClick={onOpenStorageAnalyzer}
          title="Analisar armazenamento e duplicados"
          aria-label="Analisar armazenamento e duplicados"
          className="w-10 h-10 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center justify-center transition-colors"
        >
          <PieChartIcon className="w-4 h-4" />
        </button>
      )}

      <div
        className="w-10 h-10 rounded-lg flex items-center justify-center"
        title={
          permissionMode === 'granted'
            ? `Leitura e escrita ativa (${rootName})`
            : permissionMode === 'fallback'
              ? 'Modo fallback (somente leitura)'
              : permissionMode === 'prompt' || permissionMode === 'denied'
                ? 'Clique para reconectar pasta'
                : 'Nenhuma pasta conectada'
        }
      >
        {permissionMode === 'granted' ? (
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        ) : permissionMode === 'prompt' || permissionMode === 'denied' ? (
          <button
            type="button"
            onClick={onReauthorize}
            className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center hover:bg-amber-100 dark:hover:bg-amber-900/60"
            aria-label="Reautorizar pasta local"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        ) : permissionMode === 'fallback' ? (
          <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
        ) : (
          <HardDrive className="w-4 h-4 text-slate-400" />
        )}
      </div>
    </div>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full w-64 bg-slate-50/95 dark:bg-slate-950 border-r border-slate-200/90 dark:border-slate-800">
      {/* Brand header */}
      <div className="flex items-center justify-between px-4 h-16 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
            <HardDrive className="w-4 h-4" />
          </div>
          <span className="font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
            LocalDrive Studio
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors shrink-0"
          title="Recolher barra lateral"
          aria-label="Recolher barra lateral"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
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
      <div className="px-3.5 pb-3 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onConnectFolder();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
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
      <nav className="flex-1 overflow-y-auto px-3 space-y-4 pb-3">
        {/* Quick Access Pinned HD Folders Selector */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800/90 bg-white/70 dark:bg-slate-900/60 p-2">
          <div className="flex items-center justify-between gap-1 px-1">
            <button
              type="button"
              onClick={() => setOpenQuickAccess((o) => !o)}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors min-w-0"
            >
              <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="truncate">Acesso Rápido</span>
              {quickAccessFolders.length > 0 && (
                <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500 tabular-nums">
                  ({quickAccessFolders.length})
                </span>
              )}
              {openQuickAccess ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              {rootName &&
                permissionMode !== 'fallback' &&
                onTogglePinCurrentFolderQuickAccess && (
                  <button
                    type="button"
                    onClick={() => onTogglePinCurrentFolderQuickAccess()}
                    className={`p-1 rounded-md transition-colors ${
                      isCurrentFolderInQuickAccess
                        ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                        : 'text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                    }`}
                    title={
                      isCurrentFolderInQuickAccess
                        ? 'Remover pasta atual do Acesso Rápido'
                        : `Fixar pasta atual (${currentPath ? currentPath.split('/').pop() : rootName}) no Acesso Rápido`
                    }
                    aria-label={
                      isCurrentFolderInQuickAccess
                        ? 'Remover pasta atual do Acesso Rápido'
                        : 'Fixar pasta atual no Acesso Rápido'
                    }
                  >
                    {isCurrentFolderInQuickAccess ? (
                      <PinOff className="w-3.5 h-3.5" />
                    ) : (
                      <Pin className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

              {fsApiSupported && onPinHdFolder && (
                <button
                  type="button"
                  onClick={() => {
                    onPinHdFolder();
                    onCloseMobile();
                  }}
                  className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                  title="Fixar pasta específica do HD no Acesso Rápido"
                  aria-label="Fixar pasta do HD no Acesso Rápido"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {openQuickAccess && (
            <div className="mt-1.5 space-y-0.5 max-h-48 overflow-y-auto pr-0.5">
              {quickAccessFolders.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (fsApiSupported && onPinHdFolder) {
                      onPinHdFolder();
                      onCloseMobile();
                    } else {
                      onConnectFolder();
                      onCloseMobile();
                    }
                  }}
                  className="w-full flex items-center gap-2 px-2 py-2 rounded-lg border border-dashed border-slate-300/90 dark:border-slate-700/90 text-left text-[11px] text-slate-500 dark:text-slate-400 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50/40 dark:hover:bg-blue-950/30 transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
                  <span className="leading-tight">
                    Fixar pasta do HD para alternar entre projetos
                  </span>
                </button>
              ) : (
                quickAccessFolders.map((qa) => {
                  const isActive = activeQuickAccessId === qa.id;
                  const subtitle = qa.relativePath
                    ? `${qa.parentWorkspaceName ? `${qa.parentWorkspaceName}/` : ''}${qa.relativePath}`
                    : qa.parentWorkspaceName || '';
                  return (
                    <div
                      key={qa.id}
                      className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                        isActive
                          ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectQuickAccessFolder?.(qa);
                          onCloseMobile();
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        title={
                          subtitle
                            ? `Alternar para "${qa.name}" (${subtitle})`
                            : `Alternar para "${qa.name}"`
                        }
                      >
                        {isActive ? (
                          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        ) : (
                          <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate leading-tight">
                            {qa.name}
                          </span>
                          {subtitle && subtitle !== qa.name && (
                            <span className="block truncate text-[10px] text-slate-400 dark:text-slate-500 leading-tight">
                              {subtitle}
                            </span>
                          )}
                        </span>
                        {isActive && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        {onOpenQuickAccessInNewTab && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenQuickAccessInNewTab(qa);
                              onCloseMobile();
                            }}
                            className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                            title={`Abrir "${qa.name}" em nova aba`}
                            aria-label={`Abrir ${qa.name} em nova aba`}
                          >
                            <FolderPlus className="w-3 h-3" />
                          </button>
                        )}
                        {onRemoveQuickAccessFolder && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveQuickAccessFolder(qa.id);
                            }}
                            className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            title="Remover do Acesso Rápido (não apaga do HD)"
                            aria-label={`Remover ${qa.name} do Acesso Rápido`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id && !activeTagId;
            const isDriveItem = item.id === 'drive';
            return (
              <div key={item.id}>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onDragOver={
                      isDriveItem ? (e) => handleFolderDragOver(e, '') : undefined
                    }
                    onDragLeave={
                      isDriveItem ? () => handleFolderDragLeave('') : undefined
                    }
                    onDrop={
                      isDriveItem ? (e) => handleFolderDrop(e, '') : undefined
                    }
                    onClick={() => {
                      onSelectTag(null);
                      onSelectSection(item.id);
                      onCloseMobile();
                    }}
                    className={`flex-1 flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors min-w-0 ${
                      isDriveItem && dropTargetPath === ''
                        ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500'
                        : active && (!isDriveItem || !currentPath)
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : active
                            ? 'bg-blue-50/50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300'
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
                  {isDriveItem && rootName && (
                    <button
                      type="button"
                      onClick={() => setOpenHdSubfolders((o) => !o)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors shrink-0"
                      title={
                        openHdSubfolders
                          ? 'Recolher subpastas do HD'
                          : 'Mostrar subpastas do HD'
                      }
                      aria-label={
                        openHdSubfolders
                          ? 'Recolher subpastas do HD'
                          : 'Mostrar subpastas do HD'
                      }
                    >
                      {openHdSubfolders ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {isDriveItem && rootName && openHdSubfolders && (
                  <div className="mt-1 ml-3 pl-1.5 border-l border-slate-200/90 dark:border-slate-800 space-y-0.5 max-h-64 overflow-y-auto pr-0.5">
                    {hdFolderTree.length > 0 ? (
                      renderHdFolderNodes(hdFolderTree, 0)
                    ) : (
                      <p className="px-2 py-1 text-[11px] text-slate-400 dark:text-slate-500">
                        {indexing
                          ? 'Lendo subpastas do HD...'
                          : 'Nenhuma subpasta neste HD'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Multi-workspaces switcher (collapsible, below main navigation so tabs never shift down) */}
        {workspaces.length > 1 && (
          <div>
            <button
              type="button"
              onClick={() => setOpenWorkspaces((o) => !o)}
              className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <span>Alternar Pasta Raiz ({workspaces.length})</span>
              {openWorkspaces ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openWorkspaces && (
              <div className="space-y-0.5">
                {workspaces.map((ws) => {
                  const isActive =
                    ws.id === activeWorkspaceId &&
                    permissionMode !== 'fallback';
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
                      {onOpenWorkspaceInNewTab && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenWorkspaceInNewTab(ws);
                            onCloseMobile();
                          }}
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity"
                          title={`Abrir "${ws.name}" em uma nova aba`}
                          aria-label={`Abrir ${ws.name} em nova aba`}
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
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
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Category filters (collapsible) */}
        <div>
          <button
            type="button"
            onClick={() => setOpenFilters((o) => !o)}
            className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <span>Filtrar por tipo</span>
            {openFilters ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {openFilters && (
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
          )}
        </div>

        {/* Batch Operations Section (collapsible) */}
        {(onOpenBatchRename ||
          onOpenBatchFindReplace ||
          onOpenBatchImageModal ||
          onOpenShortcutsModal) && (
          <div>
            <div className="px-2.5 pb-1.5 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => setOpenBatchOps((o) => !o)}
                className="flex items-center gap-1.5 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Operações em Lote</span>
                {openBatchOps ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {onOpenShortcutsModal && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenShortcutsModal();
                    onCloseMobile();
                  }}
                  title="Personalizar atalhos de teclado"
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                >
                  <Keyboard className="w-3 h-3" />
                  <span>Atalhos</span>
                </button>
              )}
            </div>

            {openBatchOps && (
              <div className="space-y-0.5">
                {onOpenBatchRename && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBatchRename();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? `Renomear múltiplos arquivos (${shortcuts?.batchRename || 'Ctrl+Shift+R'})`
                        : 'Conecte uma pasta primeiro para usar Renomear em Lote'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Edit3 className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span className="truncate">Renomear em Lote</span>
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {shortcuts?.batchRename || 'Ctrl+Shift+R'}
                    </kbd>
                  </button>
                )}

                {onOpenBatchFindReplace && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBatchFindReplace();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? `Buscar e substituir texto/Regex em múltiplos arquivos (${shortcuts?.batchFindReplace || 'Ctrl+Shift+H'})`
                        : 'Conecte uma pasta primeiro para usar Busca e Substituição em Lote'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Replace className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                      <span className="truncate">Busca e Substituição</span>
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {shortcuts?.batchFindReplace || 'Ctrl+Shift+H'}
                    </kbd>
                  </button>
                )}

                {onOpenBatchImageModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBatchImageModal();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? `Converter e redimensionar imagens em lote (${shortcuts?.batchImageProcess || 'Ctrl+Shift+I'})`
                        : 'Conecte uma pasta primeiro para usar Processamento de Imagens em Lote'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ImageIcon className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="truncate">Imagens em Lote</span>
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {shortcuts?.batchImageProcess || 'Ctrl+Shift+I'}
                    </kbd>
                  </button>
                )}

                {onOpenBatchPdf && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBatchPdf();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? 'Unir, dividir, girar e aplicar marca d’água em PDFs em lote'
                        : 'Conecte uma pasta primeiro para usar PDF em Lote'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileStack className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span className="truncate">PDF em Lote</span>
                    </span>
                  </button>
                )}

                {onOpenBatchAudioTags && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenBatchAudioTags();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? 'Editar artista, álbum, capa e numeração de faixas MP3 em massa'
                        : 'Conecte uma pasta primeiro para editar tags MP3'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Music2 className="w-3.5 h-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                      <span className="truncate">Tags MP3 em Lote</span>
                    </span>
                  </button>
                )}

                {onOpenPhotoGallery && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPhotoGallery();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? 'Abrir Galeria de Fotos Profissional (Lightbox, EXIF/GPS e Antes/Depois)'
                        : 'Conecte uma pasta com fotos primeiro'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Camera className="w-3.5 h-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                      <span className="truncate">Galeria de Fotos</span>
                    </span>
                  </button>
                )}

                {onOpenPrivacySanitizer && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPrivacySanitizer();
                      onCloseMobile();
                    }}
                    disabled={!rootName}
                    title={
                      rootName
                        ? 'Inspecionar e limpar metadados EXIF/GPS/autor de fotos, PDFs e DOCX'
                        : 'Conecte uma pasta primeiro para sanitizar arquivos'
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Shield className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
                      <span className="truncate">Sanitizar Privacidade</span>
                    </span>
                  </button>
                )}

                {onOpenShortcutsModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenShortcutsModal();
                      onCloseMobile();
                    }}
                    title={`Abrir painel de Atalhos do Aplicativo (${shortcuts?.openShortcutsModal || 'Ctrl+/'})`}
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Keyboard className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span className="truncate">Atalhos do Aplicativo</span>
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {shortcuts?.openShortcutsModal || 'Ctrl+/'}
                    </kbd>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Custom Tags filter (collapsible) */}
        {rootName && tags.length > 0 && (
          <div>
            <div className="px-2.5 pb-1.5 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => setOpenTags((o) => !o)}
                className="flex items-center gap-1.5 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                <Tag className="w-3 h-3" />
                <span>Etiquetas</span>
                {openTags ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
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
            {openTags && (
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
            )}
          </div>
        )}

        {/* Saved Smart Folders (Pastas Inteligentes) */}
        {rootName && smartFolders.length > 0 && onSelectSmartFolder && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSmartFolders((o) => !o)}
              className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Bookmark className="w-3 h-3" />
                <span>Pastas Inteligentes ({smartFolders.length})</span>
              </span>
              {openSmartFolders ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openSmartFolders && (
              <div className="space-y-0.5">
                {smartFolders.map((sf) => {
                  const active = activeSmartFolderId === sf.id;
                  return (
                    <div
                      key={sf.id}
                      className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSmartFolder(sf);
                          onCloseMobile();
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        title={`Aplicar pasta inteligente "${sf.name}"`}
                      >
                        <Bookmark className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        <span className="truncate">{sf.name}</span>
                      </button>
                      {onDeleteSmartFolder && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSmartFolder(sf.id);
                          }}
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
                          title="Remover pasta inteligente"
                          aria-label={`Remover ${sf.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Pinned Folder Shortcuts (Atalhos Fixados Alt+1..9) */}
        {rootName && pinnedFolders.length > 0 && onSelectPinnedFolder && (
          <div>
            <button
              type="button"
              onClick={() => setOpenPinned((o) => !o)}
              className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Pin className="w-3 h-3" />
                <span>Atalhos Fixados ({pinnedFolders.length})</span>
              </span>
              {openPinned ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openPinned && (
              <div className="space-y-0.5">
                {pinnedFolders.slice(0, 9).map((pf, idx) => {
                  const active =
                    activeSection === 'drive' && currentPath === pf.path;
                  const isDropHover = dropTargetPath === pf.path;
                  return (
                    <div
                      key={pf.path}
                      onDragOver={(e) => handleFolderDragOver(e, pf.path)}
                      onDragLeave={() => handleFolderDragLeave(pf.path)}
                      onDrop={(e) => handleFolderDrop(e, pf.path)}
                      className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                        isDropHover
                          ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500 font-medium'
                          : active
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPinnedFolder(pf.path);
                          onCloseMobile();
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        title={`Abrir "${pf.path || rootName}" (Alt+${idx + 1})`}
                      >
                        <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                        <span className="truncate flex-1">{pf.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                          Alt+{idx + 1}
                        </span>
                      </button>
                      {onUnpinFolder && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUnpinFolder(pf.path);
                          }}
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
                          title="Desafixar atalho"
                          aria-label={`Desafixar ${pf.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Collapsible storage usage section (Studio profile) */}
      {rootName && uiProfile !== 'essential' && (
        <div className="border-t border-slate-200 dark:border-slate-800 shrink-0">
          {!openStorage ? (
            <button
              type="button"
              onClick={() => setOpenStorage(true)}
              className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/60 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <PieChartIcon className="w-3.5 h-3.5 text-slate-400" />
                <span>Uso de armazenamento</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenStorage(false)}
                className="absolute top-3 right-3 z-10 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                title="Recolher gráfico de armazenamento"
                aria-label="Recolher gráfico de armazenamento"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <div className="[&>div]:border-t-0 [&>div>div:first-child]:pr-5">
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
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom local disk permission summary */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
        {renderPermissionStatus()}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">
        {collapsed ? collapsedRail : sidebarContent}
      </aside>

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
});
