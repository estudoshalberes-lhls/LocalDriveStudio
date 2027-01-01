import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Music2,
  Clapperboard,
  Wrench,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  FolderTree as FolderTreeIcon,
  Info,
  Radio,
  SquarePlus,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Lock,
  Network,
  PanelLeftOpen,
  PieChart as PieChartIcon,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  StickyNote,
  CalendarDays,
  CircleHelp,
  Download,
  Inbox,
  Monitor,
  Settings,
  Tag,
  Trash2,
  X,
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
import { FolderSwitcher } from './FolderSwitcher';
import { FolderTree } from './FolderTree';
import { useWebHdHost } from '../services/webHdHost';
import {
  getFolderAbsolutePath,
  isDesktopApp,
  openInSystem,
} from '../services/desktopBridge';
import { compareNames } from '../utils/compareNames';
import { formatBytes } from '../utils/fileHelpers';
import {
  collectFolderProperties,
  type FolderProperties,
} from '../utils/folderProperties';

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
  /** Favorite folders (starred) listed by the Acesso rápido star panel. */
  favoriteFolders?: { name: string; path: string }[];
  onToggleFavoriteFolder?: (path: string) => void;
  trashCount?: number;
  studyNotesCount?: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (workspace: WorkspaceRecord) => void;
  onOpenWorkspaceInNewTab?: (workspace: WorkspaceRecord) => void;
  onRemoveWorkspace: (workspaceId: string) => void;
  /** Right-click "Organizar esta pasta": organizer pointed at the workspace root. */
  onOrganizeWorkspace?: (
    workspace: WorkspaceRecord,
    tab?: 'organize' | 'watched'
  ) => void;
  /** Right-click pin/unpin this workspace in Acesso rápido. */
  onToggleWorkspaceQuickAccess?: (workspace: WorkspaceRecord) => void;
  /** Automatic-routine (watched rule) state on the workspace root. */
  getWorkspaceAutomaticState?: (workspace: WorkspaceRecord) => {
    hasRule: boolean;
    enabled: boolean;
  };
  onToggleWorkspaceAutomatic?: (workspace: WorkspaceRecord) => void;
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
  /** Right-click "Alterar pasta de abertura": pick a new folder for the item. */
  onChangeQuickAccessFolder?: (label: string, qaId?: string) => void;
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
  googleDriveConnected?: boolean;
  networkHdPeersCount?: number;
  onDropEntriesOnGoogleDrive?: (paths: string[]) => void;
  onDropExternalFilesOnGoogleDrive?: (e: React.DragEvent) => void;
  shortcuts?: ShortcutMap;
  onOpenBatchRename?: () => void;
  onOpenBatchFindReplace?: () => void;
  onOpenBatchImageModal?: () => void;
  onOpenBatchPdf?: () => void;
  onOpenBatchAudioTags?: () => void;
  onOpenPhotoGallery?: () => void;
  onOpenPrivacySanitizer?: () => void;
  onOpenShortcutsModal?: () => void;
  onOpenToolsHub?: () => void;
  onOpenMusicLibrary?: () => void;
  onOpenVideoLibrary?: () => void;
  onOpenPhotoLibrary?: () => void;
  /** Opens the file shelf drawer (Prateleira) from Mais ferramentas. */
  onOpenShelf?: () => void;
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
  ).sort((a, b) => compareNames(a, b));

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
      compareNames(a.name, b.name)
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
  favoriteFolders = [],
  onToggleFavoriteFolder,
  trashCount = 0,
  studyNotesCount = 0,
  collapsed,
  onToggleCollapse,
  isOpenMobile,
  onCloseMobile,
  onSelectWorkspace,
  onOpenWorkspaceInNewTab,
  onRemoveWorkspace,
  onOrganizeWorkspace,
  onToggleWorkspaceQuickAccess,
  getWorkspaceAutomaticState,
  onToggleWorkspaceAutomatic,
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
  onChangeQuickAccessFolder,
  onOpenStorageAnalyzer,
  onConnectFolder,
  onFallbackFolder,
  onReauthorize,
  uiProfile = 'studio',
  canMutate = false,
  onDropEntriesOnFolder,
  googleDriveConnected = false,
  networkHdPeersCount = 0,
  onDropEntriesOnGoogleDrive,
  onDropExternalFilesOnGoogleDrive,
  shortcuts,
  onOpenBatchRename,
  onOpenBatchFindReplace,
  onOpenBatchImageModal,
  onOpenBatchPdf,
  onOpenBatchAudioTags,
  onOpenPhotoGallery,
  onOpenPrivacySanitizer,
  onOpenShortcutsModal,
  onOpenToolsHub,
  onOpenMusicLibrary,
  onOpenVideoLibrary,
  onOpenPhotoLibrary,
  onOpenShelf,
}: SidebarProps) {
  const [openQuickAccess, setOpenQuickAccess] = useState(true);
  // Acesso rápido star panel: favorite folders, opened from the star
  // entry at the top (it used to just jump to the root and do nothing
  // useful). Closes on outside click / Escape like the other popovers.
  const [favPanelOpen, setFavPanelOpen] = useState(false);
  // Right-click menu on Acesso rápido items (Abrir / Alterar pasta de
  // abertura / Remover). One menu at a time, closes on outside click.
  const [qaMenu, setQaMenu] = useState<{
    x: number;
    y: number;
    label: string;
    qaId?: string;
    favPath?: string;
    open: () => void;
  } | null>(null);
  useEffect(() => {
    if (!qaMenu) return;
    const close = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-qa-menu]')) return;
      setQaMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQaMenu(null);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [qaMenu]);
  // Right-click menu on an Este PC workspace folder (Abrir / Abrir em
  // nova aba / Remover pasta do programa). Removal reuses
  // onRemoveWorkspace — the same path as Mais ferramentas > FolderSwitcher:
  // it only drops the saved shortcut (persisted), never deletes on disk.
  const [wsMenu, setWsMenu] = useState<{
    x: number;
    y: number;
    workspace: WorkspaceRecord;
    view: 'menu' | 'confirm-remove' | 'properties';
    /** Inline feedback (caminho copiado, erro do Explorador...). */
    feedback?: string;
    properties?: FolderProperties | 'loading' | 'error';
  } | null>(null);
  useEffect(() => {
    if (!wsMenu) return;
    const close = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-ws-menu]')) return;
      setWsMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWsMenu(null);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [wsMenu]);
  const favPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!favPanelOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (favPanelRef.current && !favPanelRef.current.contains(e.target as Node)) {
        setFavPanelOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFavPanelOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [favPanelOpen]);
  const [openHdSubfolders, setOpenHdSubfolders] = useState(true);
  const [expandedFolderPaths, setExpandedFolderPaths] = useState<Set<string>>(
    () => new Set()
  );
  const [openFilters, setOpenFilters] = useState(false);
  const [openTags, setOpenTags] = useState(false);
  const [openSmartFolders, setOpenSmartFolders] = useState(false);
  const [openPinned, setOpenPinned] = useState(false);
  const [openStorage, setOpenStorage] = useState(false);
  // Everything beyond the mockup's lean sidebar lives in this section,
  // closed by default; it opens itself when a hidden section is active.
  const [openMoreTools, setOpenMoreTools] = useState(false);
  useEffect(() => {
    if (
      ['dashboard', 'organizer', 'notes', 'recent', 'favorites', 'trash'].includes(
        activeSection
      ) ||
      activeTagId ||
      activeSmartFolderId
    ) {
      setOpenMoreTools(true);
    }
  }, [activeSection, activeTagId, activeSmartFolderId]);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dropTargetGoogleDrive, setDropTargetGoogleDrive] = useState(false);
  const webHdHostSnap = useWebHdHost();
  const networkHdActive = networkHdPeersCount > 0 || webHdHostSnap.enabled;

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

  const handleGoogleDriveDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types ?? []);
    const hasLocal =
      types.includes('application/x-localdrive-paths') &&
      Boolean(onDropEntriesOnGoogleDrive);
    const hasExternal =
      types.includes('Files') && Boolean(onDropExternalFilesOnGoogleDrive);
    if (!hasLocal && !hasExternal) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropTargetGoogleDrive) setDropTargetGoogleDrive(true);
  };

  const handleGoogleDriveDragLeave = () => {
    if (dropTargetGoogleDrive) setDropTargetGoogleDrive(false);
  };

  const handleGoogleDriveDrop = (e: React.DragEvent) => {
    setDropTargetGoogleDrive(false);
    const paths = parseDraggedPaths(e);
    if (paths.length > 0 && onDropEntriesOnGoogleDrive) {
      e.preventDefault();
      e.stopPropagation();
      onDropEntriesOnGoogleDrive(paths);
      return;
    }
    const types = Array.from(e.dataTransfer.types ?? []);
    if (types.includes('Files') && onDropExternalFilesOnGoogleDrive) {
      e.preventDefault();
      e.stopPropagation();
      onDropExternalFilesOnGoogleDrive(e);
    }
  };

  const hdFolderTree = useMemo(
    () => buildHdFolderTree(folderPaths),
    [folderPaths]
  );

  // Follow navigation in the HD tree: open only the folders on the way to the
  // current one. Folders opened this way close again when you leave them;
  // folders you opened yourself (arrow / "expand all") stay as you left them.
  const autoExpandedRef = useRef<Set<string>>(new Set());
  const expandedRef = useRef(expandedFolderPaths);
  expandedRef.current = expandedFolderPaths;
  useEffect(() => {
    const clean = currentPath.replace(/^\/+|\/+$/g, '');
    const onPath = new Set<string>();
    let acc = '';
    for (const seg of clean.split('/').filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg;
      onPath.add(acc);
    }
    const prev = expandedRef.current;
    const next = new Set(prev);
    const auto = new Set<string>();
    for (const p of autoExpandedRef.current) {
      if (!onPath.has(p)) next.delete(p);
      else auto.add(p);
    }
    for (const p of onPath) {
      if (!next.has(p)) {
        next.add(p);
        auto.add(p);
      }
    }
    autoExpandedRef.current = auto;
    if (next.size !== prev.size || [...next].some((p) => !prev.has(p))) {
      setExpandedFolderPaths(next);
    }
  }, [currentPath]);

  const toggleExpandFolder = (folderPath: string) => {
    autoExpandedRef.current.delete(folderPath);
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

  const navItems = useMemo(() => {
    const base: {
      id: SidebarSection;
      label: string;
      icon: typeof HardDrive;
      count?: number;
    }[] = [
      { id: 'dashboard', label: 'Painel', icon: LayoutDashboard },
      { id: 'drive', label: 'Este PC', icon: HardDrive },
      { id: 'google-drive', label: 'Google Drive', icon: Cloud },
      { id: 'network-hd', label: 'Compartilhar HD na rede', icon: Network, count: networkHdPeersCount },
      { id: 'organizer', label: 'Organizador', icon: CalendarDays },
      { id: 'notes', label: 'Notas de estudo', icon: StickyNote, count: studyNotesCount },
      { id: 'recent', label: 'Recentes', icon: Clock, count: recentCount },
      { id: 'favorites', label: 'Favoritos', icon: Star, count: favoritesCount },
      { id: 'trash', label: 'Lixeira', icon: Trash2, count: trashCount },
    ];
    if (uiProfile === 'essential') {
      return base.filter(
        (i) => i.id !== 'dashboard' && i.id !== 'notes' && i.id !== 'network-hd'
      );
    }
    return base;
  }, [favoritesCount, networkHdPeersCount, recentCount, studyNotesCount, trashCount, uiProfile]);

  const filterItems: {
    id: FilterCategory;
    label: string;
    icon: typeof Layers;
  }[] = [
    { id: 'all', label: 'Todos os arquivos', icon: Layers },
    { id: 'document', label: 'Documentos', icon: FileText },
    { id: 'spreadsheet', label: 'Planilhas', icon: FileSpreadsheet },
    { id: 'pdf', label: 'PDFs', icon: FileText },
    { id: 'text', label: 'Texto e código', icon: FileCode2 },
    { id: 'media', label: 'Imagens e mídia', icon: ImageIcon },
  ];

  const renderPermissionStatus = () => {
    switch (permissionMode) {
      case 'granted':
        return (
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300" title={`Gravando direto em ${rootName}`}>
            <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>Gravação direta ativa</span>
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
              O navegador bloqueou a gravação. Tente de novo ou abra a pasta em modo cópia.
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
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300" title="Ao salvar, o navegador baixa uma cópia com as alterações">
            <Lock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Modo cópia</span>
          </div>
        );
      default:
        return (
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 shrink-0 text-slate-400" />
            <span>Nada sai do seu computador</span>
          </div>
        );
    }
  };

  // Compact desktop icon rail when sidebar is collapsed
  const collapsedRail = (
    <div className="flex flex-col items-center h-full w-[56px] ld-glass-sidebar border-r py-2 gap-1.5">
      <button
        type="button"
        onClick={onToggleCollapse}
        className="w-8 h-8 rounded-md ld-btn-primary flex items-center justify-center"
        title="Expandir barra lateral"
        aria-label="Expandir barra lateral"
      >
        <PanelLeftOpen className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={onConnectFolder}
        className="w-8 h-8 rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] text-[var(--ld-accent-solid)] hover:bg-white dark:hover:bg-white/[0.08] flex items-center justify-center transition-colors"
        title="Conectar pasta local"
        aria-label="Conectar pasta local"
      >
        <FolderPlus className="w-4 h-4" />
      </button>

      <div className="w-7 border-t border-slate-300/60 dark:border-white/[0.08] my-0.5" />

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
                className={`w-10 h-9 rounded-lg text-[11px] font-semibold tracking-tight flex items-center justify-center transition-colors ${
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
              title="Fixar pasta do HD no acesso rápido"
              aria-label="Fixar pasta do HD no acesso rápido"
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
          const isGoogleDriveItem = item.id === 'google-drive';
          return (
            <button
              key={item.id}
              type="button"
              onDragOver={isGoogleDriveItem ? handleGoogleDriveDragOver : undefined}
              onDragLeave={isGoogleDriveItem ? handleGoogleDriveDragLeave : undefined}
              onDrop={isGoogleDriveItem ? handleGoogleDriveDrop : undefined}
              onClick={() => {
                onSelectTag(null);
                onSelectSection(item.id);
              }}
              title={
                isGoogleDriveItem
                  ? `${item.label} (arraste arquivos aqui para enviar)`
                  : item.label
              }
              aria-label={item.label}
              className={`relative w-10 h-10 rounded-lg flex items-center justify-center ld-nav-item ${
                isGoogleDriveItem && dropTargetGoogleDrive
                  ? 'bg-blue-100/90 dark:bg-blue-900/70 text-blue-700 dark:text-blue-200 ring-2 ring-blue-500'
                  : active
                    ? 'ld-nav-item-active'
                    : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              {isGoogleDriveItem && googleDriveConnected && (
                <span
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
              )}
              {item.id === 'network-hd' && networkHdActive && (
                <span
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}

        {onOpenToolsHub && uiProfile !== 'essential' && (
          <button
            type="button"
            onClick={onOpenToolsHub}
            title="Ferramentas"
            aria-label="Ferramentas"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <Wrench className="w-4 h-4" />
          </button>
        )}
        {onOpenMusicLibrary && (
          <button
            type="button"
            onClick={onOpenMusicLibrary}
            title="Músicas"
            aria-label="Músicas"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <Music2 className="w-4 h-4" />
          </button>
        )}
        {onOpenVideoLibrary && (
          <button
            type="button"
            onClick={onOpenVideoLibrary}
            title="Vídeos"
            aria-label="Vídeos"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <Clapperboard className="w-4 h-4" />
          </button>
        )}
        {onOpenPhotoLibrary && (
          <button
            type="button"
            onClick={onOpenPhotoLibrary}
            title="Fotos"
            aria-label="Fotos"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <ImageIcon className="w-4 h-4" />
          </button>
        )}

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
              className={`w-10 h-9 rounded-lg flex items-center justify-center ld-nav-item ${
                active
                  ? 'ld-nav-item-active'
                  : 'text-slate-500 dark:text-slate-400'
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
              ? 'Modo cópia: salvar baixa um arquivo novo'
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


  // Mockup quick-access places, resolved against real connected folders:
  // a pinned quick-access folder, a connected workspace, or a top-level
  // subfolder of the current root with a matching name. When none exists,
  // clicking lets the user pin/connect that folder (nothing is invented).
  const knownFolders = useMemo(() => {
    const norm = (v: string) =>
      v
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
    const defs: {
      label: string;
      aliases: string[];
      icon: typeof Monitor;
    }[] = [
      { label: 'Área de Trabalho', aliases: ['area de trabalho', 'desktop'], icon: Monitor },
      { label: 'Downloads', aliases: ['downloads', 'download'], icon: Download },
      { label: 'Documentos', aliases: ['documentos', 'documents', 'documentos e arquivos'], icon: FileText },
      { label: 'Imagens', aliases: ['imagens', 'pictures', 'fotos', 'images'], icon: ImageIcon },
      { label: 'Vídeos', aliases: ['videos', 'video'], icon: Film },
    ];
    return defs.map((def) => {
      const qa = quickAccessFolders.find((q) =>
        def.aliases.includes(norm(q.name))
      );
      const ws = workspaces.find((w) => def.aliases.includes(norm(w.name)));
      const topPath = folderPaths.find((fp) => {
        const top = fp.replace(/^\/+|\/+$/g, '').split('/')[0];
        return top && def.aliases.includes(norm(top)) && !fp.includes('/');
      });
      const active = qa
        ? activeQuickAccessId === qa.id
        : topPath
          ? activeSection === 'drive' && currentPath === topPath
          : ws
            ? activeSection === 'drive' && activeWorkspaceId === ws.id && !currentPath
            : false;
      return { ...def, qa, ws, topPath, active };
    });
  }, [
    activeQuickAccessId,
    activeSection,
    activeWorkspaceId,
    currentPath,
    folderPaths,
    quickAccessFolders,
    workspaces,
  ]);

  // Exactly one highlighted item in the lean sidebar (reported bug:
  // "Acesso rápido", Downloads and the Este PC workspace all lit up at
  // once at a workspace root). Priority: the specific known folder >
  // the Este PC workspace > the Acesso rápido home entry, which only
  // lights when no folder/workspace entry matches the open view.
  const knownFolderActive = knownFolders.some((kf) => kf.active);
  const workspaceEntryActive = (wsId: string) =>
    !knownFolderActive &&
    activeSection === 'drive' &&
    activeWorkspaceId === wsId;
  const rootEntryActive =
    !knownFolderActive &&
    activeSection === 'drive' &&
    workspaces.length === 0 &&
    Boolean(rootName);
  const quickAccessHomeActive =
    !knownFolderActive &&
    !rootEntryActive &&
    workspaces.length === 0 &&
    activeSection === 'drive' &&
    !currentPath &&
    !activeTagId;

  const openKnownFolder = (kf: (typeof knownFolders)[number]) => {
    if (kf.qa && onSelectQuickAccessFolder) {
      onSelectQuickAccessFolder(kf.qa);
    } else if (kf.topPath && onSelectPinnedFolder) {
      onSelectTag(null);
      onSelectPinnedFolder(kf.topPath);
    } else if (kf.ws) {
      onSelectWorkspace(kf.ws);
    } else if (fsApiSupported && onPinHdFolder) {
      onPinHdFolder();
    } else {
      onConnectFolder();
    }
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="ld-sidebar-mockup flex flex-col h-full w-[272px] ld-glass-sidebar border-r">
      {/* Mobile drawer close (logo+tabs live in the full-width top bar) */}
      <div className="lg:hidden flex items-center justify-between px-3 h-10 shrink-0 border-b border-slate-300/60 dark:border-white/[0.08]">
        <span className="text-[13px] font-semibold">Navegação</span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="p-1 rounded-md text-slate-500 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          aria-label="Fechar menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pt-3 pb-3" aria-label="Navegação principal">
        <h2 className="px-2.5 pb-1.5 text-[13px] text-slate-500 dark:text-slate-400">
          Acesso rápido
        </h2>
        <div className="space-y-0.5">
          <div className="relative" ref={favPanelRef}>
            <button
              type="button"
              onClick={() => setFavPanelOpen((o) => !o)}
              aria-expanded={favPanelOpen}
              aria-haspopup="menu"
              title="Pastas preferidas: marque uma pasta com a estrela e ela aparece aqui"
              aria-current={quickAccessHomeActive ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
                quickAccessHomeActive || favPanelOpen
                  ? 'ld-nav-item-active font-medium'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
            >
              <Star
                className={`w-[18px] h-[18px] shrink-0 text-amber-500 ${
                  favoriteFolders.length > 0 ? 'fill-amber-500' : ''
                }`}
              />
              <span className="flex-1 text-left">Acesso rápido</span>
              {favoriteFolders.length > 0 && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {favoriteFolders.length}
                </span>
              )}
              {favPanelOpen ? (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>
            {favPanelOpen && (
              <div
                role="menu"
                aria-label="Pastas preferidas do Acesso rápido"
                className="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl border ld-glass-popover ld-animate-pop shadow-xl p-1.5"
              >
                {favoriteFolders.length === 0 ? (
                  <p className="px-2.5 py-2 text-[12.5px] leading-snug text-slate-500 dark:text-slate-400">
                    Nenhuma pasta preferida ainda. Passe o mouse numa pasta e
                    clique na <strong>estrela</strong> (ou use o botão
                    direito → Adicionar aos favoritos) e ela fica aqui, sem
                    precisar fixar na lateral nem em aba.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-0.5">
                    {favoriteFolders.map((fav) => (
                      <div
                        key={fav.path}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setQaMenu({
                            x: e.clientX,
                            y: e.clientY,
                            label: fav.name,
                            favPath: fav.path,
                            open: () => {
                              setFavPanelOpen(false);
                              onSelectTag(null);
                              if (onSelectPinnedFolder) onSelectPinnedFolder(fav.path);
                              else onSelectSection('drive');
                              onCloseMobile();
                            },
                          });
                        }}
                        className="group flex items-center gap-1 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setFavPanelOpen(false);
                            onSelectTag(null);
                            if (onSelectPinnedFolder) onSelectPinnedFolder(fav.path);
                            else onSelectSection('drive');
                            onCloseMobile();
                          }}
                          title={`Abrir ${fav.path}`}
                          className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left"
                        >
                          <Folder className="w-[18px] h-[18px] shrink-0 text-amber-500" />
                          <span className="min-w-0">
                            <span className="block truncate text-[13.5px] text-slate-800 dark:text-slate-100">
                              {fav.name}
                            </span>
                            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {fav.path}
                            </span>
                          </span>
                        </button>
                        {onToggleFavoriteFolder && (
                          <button
                            type="button"
                            onClick={() => onToggleFavoriteFolder(fav.path)}
                            title={`Remover ${fav.name} das preferidas`}
                            aria-label={`Remover ${fav.name} das preferidas`}
                            className="p-1.5 mr-1 rounded-md text-amber-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-amber-50 dark:hover:bg-amber-950/50 transition-opacity shrink-0"
                          >
                            <Star className="w-4 h-4 fill-amber-500" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.07]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFavPanelOpen(false);
                    onSelectTag(null);
                    if (onSelectPinnedFolder) onSelectPinnedFolder('');
                    else onSelectSection('drive');
                    onCloseMobile();
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] text-slate-600 dark:text-slate-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                >
                  <HardDrive className="w-4 h-4 shrink-0" />
                  <span>Ir para a pasta inicial</span>
                </button>
              </div>
            )}
          </div>
          {knownFolders.map((kf) => {
            const Icon = kf.icon;
            const connected = Boolean(kf.qa || kf.ws || kf.topPath);
            return (
              <button
                key={kf.label}
                type="button"
                onClick={() => openKnownFolder(kf)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setQaMenu({
                    x: e.clientX,
                    y: e.clientY,
                    label: kf.label,
                    qaId: kf.qa?.id,
                    open: () => openKnownFolder(kf),
                  });
                }}
                aria-current={kf.active ? 'page' : undefined}
                title={
                  connected
                    ? `Abrir ${kf.label}`
                    : `Conectar/fixar a pasta ${kf.label} do computador`
                }
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
                  kf.active
                    ? 'ld-nav-item-active font-medium'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="truncate">{kf.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onDragOver={handleGoogleDriveDragOver}
            onDragLeave={handleGoogleDriveDragLeave}
            onDrop={handleGoogleDriveDrop}
            onClick={() => {
              onSelectTag(null);
              onSelectSection('google-drive');
              onCloseMobile();
            }}
            title="Google Drive (opcional · arraste arquivos ou pastas aqui para enviar)"
            aria-current={activeSection === 'google-drive' ? 'page' : undefined}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
              dropTargetGoogleDrive
                ? 'bg-blue-100/90 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500'
                : activeSection === 'google-drive'
                  ? 'ld-nav-item-active font-medium'
                  : 'text-slate-700 dark:text-slate-200'
            }`}
          >
            <Cloud className="w-[18px] h-[18px] shrink-0" />
            <span className="flex-1 text-left truncate">
              {dropTargetGoogleDrive ? 'Soltar p/ enviar ao Drive' : 'Google Drive'}
            </span>
            {googleDriveConnected && !dropTargetGoogleDrive && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                title="Google Drive conectado"
              />
            )}
          </button>
          {uiProfile !== 'essential' && (
          <button
            type="button"
            onClick={() => {
              onSelectTag(null);
              onSelectSection('network-hd');
              onCloseMobile();
            }}
            aria-current={activeSection === 'network-hd' ? 'page' : undefined}
            className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
              activeSection === 'network-hd'
                ? 'ld-nav-item-active font-medium'
                : 'text-slate-700 dark:text-slate-200'
            }`}
          >
            <Network className="w-[18px] h-[18px] shrink-0 mt-0.5" />
            <span className="flex-1 text-left leading-snug">
              Compartilhar HD
              <br />
              na rede
            </span>
            {networkHdActive && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 mt-2"
                title="Compartilhando HD na rede"
              />
            )}
            {networkHdPeersCount > 0 && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {networkHdPeersCount}
              </span>
            )}
          </button>
          )}
        </div>

        <div className="my-3 border-t border-slate-300/45 dark:border-white/[0.06]" />

        <h2 className="px-2.5 pb-1.5 text-[13px] text-slate-500 dark:text-slate-400">
          Este PC
        </h2>
        <div className="space-y-0.5">
          {workspaces.length > 0 ? (
            workspaces.map((ws) => {
              const active = workspaceEntryActive(ws.id);
              return (
                <button
                  key={ws.id}
                  type="button"
                  data-workspace-name={ws.name}
                  onDragOver={(e) => handleFolderDragOver(e, '')}
                  onDragLeave={() => handleFolderDragLeave('')}
                  onDrop={(e) => handleFolderDrop(e, '')}
                  onClick={() => {
                    onSelectTag(null);
                    onSelectWorkspace(ws);
                    onCloseMobile();
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setWsMenu({
                      x: e.clientX,
                      y: e.clientY,
                      workspace: ws,
                      view: 'menu',
                    });
                  }}
                  aria-current={active ? 'page' : undefined}
                  title={`Abrir ${ws.name} (botão direito: mais ações)`}
                  className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
                    active
                      ? 'ld-nav-item-active font-medium'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <HardDrive className="w-[18px] h-[18px] shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate leading-snug">{ws.name}</span>
                    {active && (
                      <span className="block text-[11.5px] font-normal text-slate-500 dark:text-slate-400 leading-snug">
                        {permissionMode === 'fallback'
                          ? 'Modo cópia'
                          : permissionMode === 'granted'
                            ? 'Gravação direta'
                            : 'Pasta conectada'}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          ) : rootName ? (
            <button
              type="button"
              onClick={() => {
                onSelectTag(null);
                if (onSelectPinnedFolder) onSelectPinnedFolder('');
                else onSelectSection('drive');
                onCloseMobile();
              }}
              aria-current={rootEntryActive ? 'page' : undefined}
              className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-[14px] ld-nav-item ${
                rootEntryActive
                  ? 'ld-nav-item-active font-medium'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
            >
              <HardDrive className="w-[18px] h-[18px] shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate leading-snug">{rootName}</span>
                <span className="block text-[11.5px] font-normal text-slate-500 dark:text-slate-400 leading-snug">
                  {permissionMode === 'fallback'
                    ? 'Modo cópia'
                    : permissionMode === 'granted'
                      ? 'Gravação direta'
                      : 'Pasta conectada'}
                </span>
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  onConnectFolder();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] text-slate-700 dark:text-slate-200 ld-nav-item"
              >
                <FolderPlus className="w-[18px] h-[18px] shrink-0" />
                <span>Conectar pasta</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onFallbackFolder();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] text-slate-700 dark:text-slate-200 ld-nav-item"
              >
                <FolderOpen className="w-[18px] h-[18px] shrink-0" />
                <span>Abrir em modo cópia</span>
              </button>
            </>
          )}
        </div>

        <div className="my-3 border-t border-slate-300/45 dark:border-white/[0.06]" />

        {/* Everything else, closed by default (mockup: lean sidebar) */}
        <button
          type="button"
          onClick={() => setOpenMoreTools((o) => !o)}
          aria-expanded={openMoreTools}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[14px] text-slate-700 dark:text-slate-200 ld-nav-item"
        >
          <Wrench className="w-[18px] h-[18px] shrink-0" />
          <span className="flex-1 text-left">Mais ferramentas</span>
          {openMoreTools ? (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>
        {openMoreTools && (
          <div className="mt-1 space-y-2.5">
      {/* Current folder + every way to change it */}
      <div className="px-2.5 py-2 shrink-0 border-b border-slate-300/45 dark:border-white/[0.06]">
        <FolderSwitcher
          rootName={rootName}
          permissionMode={permissionMode}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          onSelectWorkspace={onSelectWorkspace}
          onOpenWorkspaceInNewTab={onOpenWorkspaceInNewTab}
          onRemoveWorkspace={onRemoveWorkspace}
          onConnectFolder={onConnectFolder}
          onFallbackFolder={onFallbackFolder}
          onDone={onCloseMobile}
        />
      </div>

        {/* Quick Access Pinned HD Folders Selector */}
        <div>
          <div className="flex items-center justify-between gap-1 px-2.5 pb-1">
            <button
              type="button"
              onClick={() => setOpenQuickAccess((o) => !o)}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors min-w-0"
            >
              <span className="truncate">Acesso rápido</span>
              {quickAccessFolders.length > 0 && (
                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums">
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
                  title="Fixar pasta específica do HD no acesso rápido"
                  aria-label="Fixar pasta do HD no acesso rápido"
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
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-left text-[13px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  <span>Fixar uma pasta aqui</span>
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
                      className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs ld-nav-item ${
                        isActive
                          ? 'ld-nav-item-active font-medium'
                          : 'text-slate-700 dark:text-slate-300'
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
                          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                        ) : (
                          <Folder className="w-3.5 h-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate leading-tight">
                            {qa.name}
                          </span>
                          {subtitle && subtitle !== qa.name && (
                            <span className="block truncate text-[11px] text-slate-400 dark:text-slate-500 leading-tight">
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
                            title="Remover do acesso rápido (não apaga do HD)"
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

        {rootName && (
          <div>
            <button
              type="button"
              onClick={() => setOpenHdSubfolders((o) => !o)}
              className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              aria-expanded={openHdSubfolders}
            >
              <span className="truncate">Subpastas de {rootName}</span>
              {openHdSubfolders ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
            {openHdSubfolders && (
              <div className="ml-1">
                <FolderTree
                  nodes={hdFolderTree}
                  rootName={rootName}
                  currentPath={activeSection === 'drive' ? currentPath.replace(/^\/+|\/+$/g, '') : null}
                  expanded={expandedFolderPaths}
                  onToggle={toggleExpandFolder}
                  onSetExpanded={(paths) => {
                    autoExpandedRef.current = new Set();
                    setExpandedFolderPaths(paths);
                  }}
                  onOpen={(path) => {
                    onSelectTag(null);
                    onSelectPinnedFolder?.(path);
                    onCloseMobile();
                  }}
                  loading={indexing}
                  lockedPaths={lockedFolderPaths}
                  pinnedPaths={pinnedTabPaths}
                  onTogglePin={onPinFolderToTab}
                  dropTargetPath={dropTargetPath}
                  onDragOverFolder={handleFolderDragOver}
                  onDragLeaveFolder={handleFolderDragLeave}
                  onDropOnFolder={handleFolderDrop}
                />
              </div>
            )}
          </div>
        )}

        <div className="space-y-0.5">
          {navItems.filter((item) =>
            ['dashboard', 'organizer', 'notes', 'recent', 'favorites'].includes(item.id)
          ).map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id && !activeTagId;
            const isDriveItem = item.id === 'drive';
            const isGoogleDriveItem = item.id === 'google-drive';
            return (
              <div key={item.id}>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onDragOver={
                      isDriveItem
                        ? (e) => handleFolderDragOver(e, '')
                        : isGoogleDriveItem
                          ? handleGoogleDriveDragOver
                          : undefined
                    }
                    onDragLeave={
                      isDriveItem
                        ? () => handleFolderDragLeave('')
                        : isGoogleDriveItem
                          ? handleGoogleDriveDragLeave
                          : undefined
                    }
                    onDrop={
                      isDriveItem
                        ? (e) => handleFolderDrop(e, '')
                        : isGoogleDriveItem
                          ? handleGoogleDriveDrop
                          : undefined
                    }
                    onClick={() => {
                      onSelectTag(null);
                      onSelectSection(item.id);
                      onCloseMobile();
                    }}
                    title={
                      isGoogleDriveItem
                        ? 'Google Drive (opcional · arraste arquivos ou pastas aqui para enviar)'
                        : undefined
                    }
                    className={`flex-1 flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium ld-nav-item min-w-0 ${
                      (isDriveItem && dropTargetPath === '') ||
                      (isGoogleDriveItem && dropTargetGoogleDrive)
                        ? 'bg-blue-100/90 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500'
                        : active && (!isDriveItem || !currentPath)
                          ? 'ld-nav-item-active'
                          : active
                            ? 'bg-black/[0.04] dark:bg-white/[0.06] text-slate-900 dark:text-slate-100'
                            : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {isGoogleDriveItem && dropTargetGoogleDrive
                          ? 'Soltar p/ enviar ao Drive'
                          : item.label}
                      </span>
                    </span>
                    {isGoogleDriveItem && googleDriveConnected && !dropTargetGoogleDrive && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                        title="Google Drive conectado"
                      />
                    )}
                    {item.id === 'network-hd' && webHdHostSnap.enabled && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                        title="Compartilhando HD na rede"
                      />
                    )}
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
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

              </div>
            );
          })}
        </div>

        {(onOpenMusicLibrary || onOpenVideoLibrary || onOpenPhotoLibrary) && (
          <div className="space-y-0.5 pt-1.5 border-t border-slate-300/45 dark:border-white/[0.06]">
            <p className="px-2 pt-0.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Mídia
            </p>
            {onOpenMusicLibrary && (
              <button
                type="button"
                onClick={() => {
                  onOpenMusicLibrary();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium text-slate-700 dark:text-slate-300 ld-nav-item"
              >
                <Music2 className="w-3.5 h-3.5 shrink-0" />
                <span>Músicas</span>
              </button>
            )}
            {onOpenVideoLibrary && (
              <button
                type="button"
                onClick={() => {
                  onOpenVideoLibrary();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium text-slate-700 dark:text-slate-300 ld-nav-item"
              >
                <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                <span>Vídeos</span>
              </button>
            )}
            {onOpenPhotoLibrary && (
              <button
                type="button"
                onClick={() => {
                  onOpenPhotoLibrary();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium text-slate-700 dark:text-slate-300 ld-nav-item"
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Fotos</span>
              </button>
            )}
          </div>
        )}

        <div className="space-y-0.5 pt-1.5 border-t border-slate-300/45 dark:border-white/[0.06]">
          {onOpenToolsHub && uiProfile !== 'essential' && (
            <button
              type="button"
              onClick={() => {
                onOpenToolsHub();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium text-slate-700 dark:text-slate-300 ld-nav-item"
            >
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span>Ferramentas</span>
            </button>
          )}
          {navItems
            .filter((item) => item.id === 'trash')
            .map((item) => {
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
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium ld-nav-item ${
                    active
                      ? 'ld-nav-item-active'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{item.count}</span>
                  )}
                </button>
              );
            })}
        </div>

        {onOpenShelf && (
          <button
            type="button"
            onClick={() => {
              onOpenShelf();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] font-medium text-slate-700 dark:text-slate-300 ld-nav-item"
            title="Prateleira: colete arquivos de várias pastas e mova/copie/compacte tudo junto"
          >
            <Inbox className="w-3.5 h-3.5 shrink-0" />
            <span>Prateleira</span>
          </button>
        )}

        {/* Category filters (collapsible) */}
        <div className="pt-1.5 border-t border-slate-300/45 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setOpenFilters((o) => !o)}
            className="w-full flex items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <span>Filtrar por tipo</span>
            {openFilters ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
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
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-[12.5px] ld-nav-item ${
                      active
                        ? 'ld-nav-item-active font-medium'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {rootName && count > 0 && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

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
                      className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs ld-nav-item ${
                        active
                          ? 'ld-nav-item-active font-medium'
                          : 'text-slate-600 dark:text-slate-400'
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
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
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

        {/* Smart Folders (Built-in quick views + user saved Pastas Inteligentes) */}
        {rootName && onSelectSmartFolder && (
          <div>
            <button
              type="button"
              onClick={() => setOpenSmartFolders((o) => !o)}
              className="w-full flex items-center justify-between px-2.5 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Bookmark className="w-3 h-3" />
                <span>
                  Pastas inteligentes ({smartFolders.length + 4})
                </span>
              </span>
              {openSmartFolders ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {openSmartFolders && (
              <div className="space-y-0.5">
                {(
                  [
                    {
                      id: '__builtin_pdfs_week__',
                      name: 'PDFs desta semana',
                      query: '',
                      category: 'pdf',
                      filters: {
                        sizeRange: 'any',
                        dateRange: 'week',
                        extension: '',
                        tagIds: [],
                        tagMatchMode: 'all',
                      },
                      createdAt: 0,
                    },
                    {
                      id: '__builtin_huge__',
                      name: 'Arquivos > 100 MB',
                      query: '',
                      category: 'all',
                      filters: {
                        sizeRange: 'huge',
                        dateRange: 'any',
                        extension: '',
                        tagIds: [],
                        tagMatchMode: 'all',
                      },
                      createdAt: 0,
                    },
                    {
                      id: '__builtin_today__',
                      name: 'Editados hoje',
                      query: '',
                      category: 'all',
                      filters: {
                        sizeRange: 'any',
                        dateRange: 'today',
                        extension: '',
                        tagIds: [],
                        tagMatchMode: 'all',
                      },
                      createdAt: 0,
                    },
                    {
                      id: '__builtin_media_month__',
                      name: 'Mídia do mês',
                      query: '',
                      category: 'media',
                      filters: {
                        sizeRange: 'any',
                        dateRange: 'month',
                        extension: '',
                        tagIds: [],
                        tagMatchMode: 'all',
                      },
                      createdAt: 0,
                    },
                  ] as SmartFolder[]
                ).map((presetSf) => {
                  const active = activeSmartFolderId === presetSf.id;
                  return (
                    <button
                      key={presetSf.id}
                      type="button"
                      onClick={() => {
                        onSelectSmartFolder(presetSf);
                        onCloseMobile();
                      }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                      }`}
                      title={`Aplicar filtro rápido "${presetSf.name}"`}
                    >
                      <Bookmark className="w-3.5 h-3.5 shrink-0 text-blue-500/80 dark:text-blue-400/80" />
                      <span className="truncate">{presetSf.name}</span>
                    </button>
                  );
                })}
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
                        <Bookmark className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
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
                <span>Atalhos fixados ({pinnedFolders.length})</span>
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
                        <Folder className="w-3.5 h-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                        <span className="truncate flex-1">{pf.name}</span>
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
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
        )}
      </nav>

      {/* Ajuda e Configurações (mockup) */}
      <div className="px-2 py-2 border-t border-slate-200 dark:border-white/[0.07] shrink-0 space-y-0.5">
        <button type="button" onClick={() => { onOpenShortcutsModal?.(); onCloseMobile(); }}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] text-slate-700 dark:text-slate-200 ld-nav-item">
          <CircleHelp className="w-[18px] h-[18px] shrink-0" /><span>Ajuda e suporte</span>
        </button>
        <button type="button" onClick={() => { onOpenToolsHub?.(); onCloseMobile(); }}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] text-slate-700 dark:text-slate-200 ld-nav-item">
          <Settings className="w-[18px] h-[18px] shrink-0" /><span>Configurações</span>
        </button>
      </div>

    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 relative z-30">
        {collapsed ? collapsedRail : sidebarContent}
      </aside>

      {qaMenu && (
        <div
          role="menu"
          data-qa-menu="true"
          aria-label={`Ações de ${qaMenu.label} no Acesso rápido`}
          className="fixed z-[90] w-60 rounded-xl border ld-glass-popover shadow-xl p-1.5 text-[13px]"
          style={{
            left: Math.min(qaMenu.x, window.innerWidth - 250),
            top: Math.min(qaMenu.y, window.innerHeight - 190),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
            onClick={() => {
              const open = qaMenu.open;
              setQaMenu(null);
              open();
            }}
          >
            Abrir
          </button>
          {!qaMenu.favPath && onChangeQuickAccessFolder && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
              onClick={() => {
                const { label, qaId } = qaMenu;
                setQaMenu(null);
                onChangeQuickAccessFolder(label, qaId);
              }}
            >
              Alterar pasta de abertura...
            </button>
          )}
          {(qaMenu.qaId || qaMenu.favPath) && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400"
              onClick={() => {
                const { qaId, favPath } = qaMenu;
                setQaMenu(null);
                if (favPath) onToggleFavoriteFolder?.(favPath);
                else if (qaId) onRemoveQuickAccessFolder?.(qaId);
              }}
            >
              Remover do Acesso rápido
            </button>
          )}
        </div>
      )}

      {wsMenu && (
        <div
          role="menu"
          data-ws-menu="true"
          aria-label={`Ações da pasta ${wsMenu.workspace.name} em Este PC`}
          className="fixed z-[90] w-80 max-w-[calc(100vw-16px)] rounded-xl border ld-glass-popover shadow-xl p-1.5 text-[13px]"
          style={{
            left: Math.min(wsMenu.x, window.innerWidth - 330),
            top: Math.min(wsMenu.y, Math.max(8, window.innerHeight - 430)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {wsMenu.view === 'confirm-remove' ? (
            <div className="px-2.5 py-2 space-y-2">
              <p className="leading-snug text-slate-700 dark:text-slate-200">
                Remover <strong>“{wsMenu.workspace.name}”</strong> do
                programa? Ela sai da lateral (Este PC), mas{' '}
                <strong>não apaga nada do disco</strong> — os arquivos
                continuam na pasta e dá para conectar de novo depois.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  role="menuitem"
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                  onClick={() => {
                    const { workspace } = wsMenu;
                    setWsMenu(null);
                    onRemoveWorkspace(workspace.id);
                    onCloseMobile();
                  }}
                >
                  Remover do programa
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                  onClick={() => setWsMenu(null)}
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : wsMenu.view === 'properties' ? (
            <div className="px-2.5 py-2 space-y-2">
              <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                Propriedades de “{wsMenu.workspace.name}”
              </p>
              {wsMenu.properties === 'loading' || !wsMenu.properties ? (
                <p className="text-slate-500 dark:text-slate-400">
                  Calculando tamanho e contando arquivos…
                </p>
              ) : wsMenu.properties === 'error' ? (
                <p className="leading-snug text-slate-600 dark:text-slate-300">
                  Sem permissão para ler esta pasta agora. Abra a pasta uma
                  vez para autorizar e tente de novo.
                </p>
              ) : (
                <dl className="space-y-1 text-slate-700 dark:text-slate-200 tabular-nums">
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Tamanho total</dt>
                    <dd className="font-medium">{formatBytes(wsMenu.properties.totalBytes)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Arquivos</dt>
                    <dd className="font-medium">{wsMenu.properties.fileCount.toLocaleString('pt-BR')}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400">Subpastas</dt>
                    <dd className="font-medium">{wsMenu.properties.folderCount.toLocaleString('pt-BR')}</dd>
                  </div>
                  {wsMenu.properties.unreadable > 0 && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400">Não lidos</dt>
                      <dd className="font-medium">{wsMenu.properties.unreadable.toLocaleString('pt-BR')}</dd>
                    </div>
                  )}
                </dl>
              )}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  role="menuitem"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                  onClick={() =>
                    setWsMenu((prev) =>
                      prev ? { ...prev, view: 'menu', properties: undefined } : prev
                    )
                  }
                >
                  Voltar
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                  onClick={() => setWsMenu(null)}
                >
                  Fechar
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                onClick={() => {
                  const { workspace } = wsMenu;
                  setWsMenu(null);
                  onSelectTag(null);
                  onSelectWorkspace(workspace);
                  onCloseMobile();
                }}
              >
                <FolderOpen className="w-4 h-4 shrink-0 text-slate-500" />
                <span>Abrir</span>
              </button>
              {onOpenWorkspaceInNewTab && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                  onClick={() => {
                    const { workspace } = wsMenu;
                    setWsMenu(null);
                    onOpenWorkspaceInNewTab(workspace);
                    onCloseMobile();
                  }}
                >
                  <SquarePlus className="w-4 h-4 shrink-0 text-slate-500" />
                  <span>Abrir em nova guia</span>
                </button>
              )}
              {onToggleWorkspaceQuickAccess && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                  onClick={() => {
                    const { workspace } = wsMenu;
                    setWsMenu(null);
                    onToggleWorkspaceQuickAccess(workspace);
                    onCloseMobile();
                  }}
                >
                  {quickAccessFolders.some(
                    (qa) =>
                      qa.handle === wsMenu.workspace.handle ||
                      (qa.name === wsMenu.workspace.name && !qa.relativePath)
                  ) ? (
                    <>
                      <PinOff className="w-4 h-4 shrink-0 text-slate-500" />
                      <span>Desafixar do Acesso rápido</span>
                    </>
                  ) : (
                    <>
                      <Pin className="w-4 h-4 shrink-0 text-slate-500" />
                      <span>Fixar no Acesso rápido</span>
                    </>
                  )}
                </button>
              )}
              {onOrganizeWorkspace && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                  onClick={() => {
                    const { workspace } = wsMenu;
                    setWsMenu(null);
                    onOrganizeWorkspace(workspace, 'organize');
                    onCloseMobile();
                  }}
                >
                  <FolderTreeIcon className="w-4 h-4 shrink-0 text-slate-500" />
                  <span>Organizar esta pasta</span>
                </button>
              )}
              {getWorkspaceAutomaticState &&
                (() => {
                  const auto = getWorkspaceAutomaticState(wsMenu.workspace);
                  if (!auto.hasRule) {
                    return onOrganizeWorkspace ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                        onClick={() => {
                          const { workspace } = wsMenu;
                          setWsMenu(null);
                          onOrganizeWorkspace(workspace, 'watched');
                          onCloseMobile();
                        }}
                      >
                        <Radio className="w-4 h-4 shrink-0 text-slate-500" />
                        <span>
                          Rotina automática: ativar…
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            Nenhuma nesta pasta ainda — abre o organizador na vigia
                          </span>
                        </span>
                      </button>
                    ) : null;
                  }
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      aria-checked={auto.enabled}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                      onClick={() => {
                        const { workspace } = wsMenu;
                        setWsMenu(null);
                        onToggleWorkspaceAutomatic?.(workspace);
                        onCloseMobile();
                      }}
                    >
                      <Radio
                        className={`w-4 h-4 shrink-0 ${
                          auto.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                        }`}
                      />
                      <span>
                        Rotina automática: {auto.enabled ? 'desligar' : 'ligar'}
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {auto.enabled
                            ? 'Ligada — arquivo novo se organiza sozinho'
                            : 'Desligada — arquivo novo fica onde chegar'}
                        </span>
                      </span>
                    </button>
                  );
                })()}
              <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.07]" />
              <button
                type="button"
                role="menuitem"
                disabled={!isDesktopApp()}
                title={
                  isDesktopApp()
                    ? 'Copiar o caminho da pasta no disco'
                    : 'O navegador não revela o caminho no disco; disponível no aplicativo instalado'
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100 disabled:opacity-50 disabled:hover:bg-transparent"
                onClick={() => {
                  const { workspace } = wsMenu;
                  void (async () => {
                    const abs = await getFolderAbsolutePath(workspace.handle);
                    if (!abs) {
                      setWsMenu((prev) =>
                        prev
                          ? { ...prev, feedback: 'Não consegui localizar o caminho desta pasta.' }
                          : prev
                      );
                      return;
                    }
                    try {
                      await navigator.clipboard.writeText(abs);
                      setWsMenu((prev) =>
                        prev ? { ...prev, feedback: `Caminho copiado: ${abs}` } : prev
                      );
                    } catch {
                      setWsMenu((prev) =>
                        prev ? { ...prev, feedback: `Caminho: ${abs}` } : prev
                      );
                    }
                  })();
                }}
              >
                <Copy className="w-4 h-4 shrink-0 text-slate-500" />
                <span>
                  Copiar caminho
                  {!isDesktopApp() && (
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Só no aplicativo instalado — o navegador não revela o caminho
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!isDesktopApp()}
                title={
                  isDesktopApp()
                    ? 'Abrir a pasta no Explorador do Windows'
                    : 'Disponível apenas no aplicativo instalado'
                }
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100 disabled:opacity-50 disabled:hover:bg-transparent"
                onClick={() => {
                  const { workspace } = wsMenu;
                  void (async () => {
                    const { result, message } = await openInSystem(
                      workspace.handle,
                      '',
                      'open'
                    );
                    if (result === 'ok' || result === 'cancelled') {
                      setWsMenu(null);
                      onCloseMobile();
                    } else {
                      setWsMenu((prev) =>
                        prev
                          ? {
                              ...prev,
                              feedback:
                                message ??
                                'Não consegui localizar esta pasta no disco.',
                            }
                          : prev
                      );
                    }
                  })();
                }}
              >
                <Monitor className="w-4 h-4 shrink-0 text-slate-500" />
                <span>
                  Abrir no Explorador do Windows
                  {!isDesktopApp() && (
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Só no aplicativo instalado
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-slate-800 dark:text-slate-100"
                onClick={() => {
                  const { workspace } = wsMenu;
                  setWsMenu((prev) =>
                    prev ? { ...prev, view: 'properties', properties: 'loading' } : prev
                  );
                  void collectFolderProperties(
                    workspace.handle as Parameters<typeof collectFolderProperties>[0]
                  )
                    .then((properties) =>
                      setWsMenu((prev) =>
                        prev && prev.workspace.id === workspace.id
                          ? { ...prev, view: 'properties', properties }
                          : prev
                      )
                    )
                    .catch(() =>
                      setWsMenu((prev) =>
                        prev && prev.workspace.id === workspace.id
                          ? { ...prev, view: 'properties', properties: 'error' }
                          : prev
                      )
                    );
                }}
              >
                <Info className="w-4 h-4 shrink-0 text-slate-500" />
                <span>Propriedades</span>
              </button>
              {wsMenu.feedback && (
                <p className="px-2.5 py-1.5 text-[11.5px] leading-snug text-slate-600 dark:text-slate-300 break-all">
                  {wsMenu.feedback}
                </p>
              )}
              <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.07]" />
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400"
                onClick={() =>
                  setWsMenu((prev) =>
                    prev ? { ...prev, view: 'confirm-remove' } : prev
                  )
                }
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Remover pasta do programa (não apaga do disco)</span>
              </button>
            </>
          )}
        </div>
      )}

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
