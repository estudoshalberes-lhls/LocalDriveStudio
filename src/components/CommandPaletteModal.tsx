import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Wrench,
  Smartphone,
  Download,
  BookOpen,
  Calendar,
  Camera,
  Edit3,
  FileCode2,
  FileSpreadsheet,
  FileStack,
  FileText,
  Folder,
  FolderPlus,
  FolderSync,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  Keyboard,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Moon,
  Music2,
  PanelRight,
  PenTool,
  PieChart,
  Pin,
  Replace,
  ScanText,
  Search,
  Shield,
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
import {
  getDefaultShortcutMap,
  type ShortcutMap,
} from '../utils/appShortcuts';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';
import { readOrganizerIndex } from '../services/organizerBackground';
import { formatShortDate, searchOrganizer } from '../utils/organizer';

interface CommandItem {
  id: string;
  group:
    | 'Operações em lote'
    | 'Ações rápidas'
    | 'Espaços de trabalho'
    | 'Arquivos e pastas'
    | 'Organizador';
  label: string;
  subtitle?: string;
  /** Extra search terms (e.g. English names) that are not shown. */
  keywords?: string;
  shortcut?: string;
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
  /** Opens a card of the Organizador (found in its cached index). */
  onOpenOrganizerCard?: (cardId: string) => void;
  onSelectWorkspace: (ws: WorkspaceRecord) => void;
  onConnectFolder: () => void;
  onCreateFolder: () => void;
  onCreateFile: (type: NewFileType) => void;
  onOpenStorageAnalyzer: () => void;
  onOpenFolderOrganizer?: () => void;
  onOpenIntegrityChecker?: () => void;
  onOpenFolderSync?: () => void;
  onOpenBatchRename?: () => void;
  onOpenBatchFindReplace?: () => void;
  onOpenBatchImageModal?: () => void;
  onOpenBatchPdf?: () => void;
  onOpenBatchAudioTags?: () => void;
  onOpenPhotoGallery?: () => void;
  onOpenPrivacySanitizer?: () => void;
  onOpenShortcutsModal?: () => void;
  shortcuts?: ShortcutMap;
  onOpenPdfDossier?: () => void;
  onOpenOcr?: () => void;
  onOpenWhiteboard?: () => void;
  onOpenCalendarTimeline?: () => void;
  onOpenSpatialBoard?: () => void;
  onOpenToolsHub?: () => void;
  onSendToDevice?: () => void;
  onReceiveFromDevice?: () => void;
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
  onOpenBatchRename,
  onOpenBatchFindReplace,
  onOpenBatchImageModal,
  onOpenBatchPdf,
  onOpenBatchAudioTags,
  onOpenPhotoGallery,
  onOpenPrivacySanitizer,
  onOpenShortcutsModal,
  shortcuts: customShortcuts,
  onOpenPdfDossier,
  onOpenOcr,
  onOpenWhiteboard,
  onOpenCalendarTimeline,
  onOpenOrganizerCard,
  onOpenSpatialBoard,
  onOpenToolsHub,
  onSendToDevice,
  onReceiveFromDevice,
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
  const shortcuts = useMemo(
    () => customShortcuts ?? getDefaultShortcutMap(),
    [customShortcuts]
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const allItems = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CommandItem[] = [];

    // Dedicated Batch Operations section aggregating batch renaming, batch find/replace, and bulk image processing
    const batchOperations: CommandItem[] = [];

    if (onOpenBatchRename) {
      batchOperations.push({
        id: 'batch-rename',
        group: 'Operações em lote',
        label: 'Renomear vários arquivos',
        keywords: 'batch rename lote',
        subtitle:
          'Renomear múltiplos arquivos com prefixo, sufixo, numeração sequencial ou busca/substituição',
        shortcut: shortcuts.batchRename,
        icon: <Edit3 className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenBatchRename,
      });
    }

    if (onOpenBatchFindReplace) {
      batchOperations.push({
        id: 'batch-find-replace',
        group: 'Operações em lote',
        label: 'Buscar e substituir em vários arquivos',
        keywords: 'batch find replace regex lote',
        subtitle:
          'Pesquisar e substituir padrões de texto ou Regex simultaneamente em vários arquivos',
        shortcut: shortcuts.batchFindReplace,
        icon: <Replace className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenBatchFindReplace,
      });
    }

    if (onOpenBatchImageModal) {
      batchOperations.push({
        id: 'batch-image-process',
        group: 'Operações em lote',
        label: 'Converter e redimensionar imagens',
        keywords: 'bulk image batch lote webp png jpeg',
        subtitle:
          'Converter formatos (WebP, PNG, JPEG), redimensionar e comprimir imagens em massa',
        shortcut: shortcuts.batchImageProcess,
        icon: (
          <ImageIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
        ),
        onRun: onOpenBatchImageModal,
      });
    }

    if (onOpenBatchPdf) {
      batchOperations.push({
        id: 'batch-pdf-ops',
        group: 'Operações em lote',
        label: 'Unir, dividir e girar PDFs',
        keywords: 'pdf lote batch marca d’água marca dagua otimizar merge split',
        subtitle:
          'Manipular múltiplos arquivos PDF diretamente no navegador sem enviar nada',
        icon: <FileStack className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenBatchPdf,
      });
    }

    if (onOpenBatchAudioTags) {
      batchOperations.push({
        id: 'batch-audio-tags',
        group: 'Operações em lote',
        label: 'Editor de tags MP3 / ID3 em lote',
        subtitle:
          'Aplicar artista, álbum, ano, capa e numeração automática de faixas (1/N)',
        icon: <Music2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenBatchAudioTags,
      });
    }

    if (onOpenPrivacySanitizer) {
      batchOperations.push({
        id: 'batch-privacy-sanitizer',
        group: 'Operações em lote',
        label: 'Remover metadados e dados de localização',
        keywords: 'privacidade sanitizar exif gps pdf docx metadata',
        subtitle:
          'Inspecionar e limpar dados ocultos de câmera, GPS e autor em um ou vários arquivos',
        icon: <Shield className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenPrivacySanitizer,
      });
    }

    if (canMutate && onOpenFolderOrganizer) {
      batchOperations.push({
        id: 'batch-organize-folder',
        group: 'Operações em lote',
        label: 'Organizar arquivos automaticamente',
        keywords: 'pastas vigiadas regras auto organizer lote',
        subtitle:
          'Criar pastas por tipo/regras e ativar auto-organização em tempo real',
        icon: (
          <FolderTree className="w-4 h-4 text-slate-500 dark:text-slate-400" />
        ),
        onRun: onOpenFolderOrganizer,
      });
    }

    for (const bItem of batchOperations) {
      if (
        !q ||
        bItem.label.toLowerCase().includes(q) ||
        bItem.subtitle?.toLowerCase().includes(q) ||
        bItem.shortcut?.toLowerCase().includes(q) ||
        bItem.keywords?.toLowerCase().includes(q) ||
        'operações em lote batch'.includes(q)
      ) {
        list.push(bItem);
      }
    }

    const actions: CommandItem[] = [
      ...(onOpenShortcutsModal
        ? [
            {
              id: 'act-shortcuts-modal',
              group: 'Ações rápidas' as const,
              label: 'Ver e personalizar atalhos de teclado',
        keywords: 'app shortcuts atalhos teclas keyboard',
              subtitle: `Consultar e editar atalhos (${shortcuts.commandPalette}, ${shortcuts.searchFiles}, ${shortcuts.renameEntry}, ${shortcuts.altCChord})`,
              shortcut: shortcuts.openShortcutsModal,
              icon: (
                <Keyboard className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ),
              onRun: onOpenShortcutsModal,
            },
          ]
        : []),
      {
        id: 'act-connect',
        group: 'Ações rápidas',
        label: 'Conectar nova pasta do HD local',
        subtitle: 'File System Access API',
        icon: <FolderPlus className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onConnectFolder,
      },
      {
        id: 'act-analyzer',
        group: 'Ações rápidas',
        label: 'Analisar espaço e encontrar duplicados',
        keywords: 'armazenamento saúde hd duplicados sha-256 storage',
        subtitle: 'Limpar arquivos 0 bytes, temporários (~$, .tmp), pastas vazias e duplicados',
        icon: <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenStorageAnalyzer,
      },
      ...(onOpenPhotoGallery
        ? [
            {
              id: 'act-photo-gallery',
              group: 'Ações rápidas' as const,
              label: 'Ver fotos em galeria',
        keywords: 'lightbox exif gps antes depois fotos gallery',
              subtitle: 'Triagem por estrelas, slideshow, comparação lado a lado e limpeza EXIF',
              icon: <Camera className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
              onRun: onOpenPhotoGallery,
            },
          ]
        : []),
      {
        id: 'act-theme',
        group: 'Ações rápidas',
        label: theme === 'light' ? 'Alternar para tema escuro' : 'Alternar para tema claro',
        subtitle: theme === 'dark' ? 'Atual: escuro' : 'Atual: claro',
        icon:
          theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : (
            <Moon className="w-4 h-4 text-slate-500" />
          ),
        onRun: onToggleTheme,
      },
      ...(onSendToDevice
        ? [
            {
              id: 'act-lan-send',
              group: 'Ações rápidas' as const,
              label: 'Enviar para outro aparelho',
              subtitle: 'Celular ou tablet no mesmo Wi-Fi, por QR code',
              keywords: 'celular wifi qr compartilhar rede local transferir send phone',
              icon: <Smartphone className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
              onRun: onSendToDevice,
            },
          ]
        : []),
      ...(onReceiveFromDevice
        ? [
            {
              id: 'act-lan-receive',
              group: 'Ações rápidas' as const,
              label: 'Receber de outro aparelho',
              subtitle: 'Fotos e arquivos do celular para a pasta aberta',
              keywords: 'celular wifi qr receber rede local importar receive phone',
              icon: <Download className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
              onRun: onReceiveFromDevice,
            },
          ]
        : []),
      ...(onOpenToolsHub
        ? [
            {
              id: 'act-tools-hub',
              group: 'Ações rápidas' as const,
              label: 'Ver todas as ferramentas',
              subtitle: 'Organizar, converter, privacidade e estudo',
              keywords: 'tools ferramentas hub central',
              icon: <Wrench className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
              onRun: onOpenToolsHub,
            },
          ]
        : []),
      {
        id: 'act-view',
        group: 'Ações rápidas',
        label:
          viewMode === 'list'
            ? 'Alternar para visualização em grade'
            : 'Alternar para visualização em Lista',
        icon: <LayoutGrid className="w-4 h-4 text-slate-500" />,
        onRun: onToggleViewMode,
      },
      {
        id: 'act-details',
        group: 'Ações rápidas',
        label: 'Alternar painel de detalhes e prévia rápida',
        subtitle: `Atalho: ${shortcuts.quickLookSpace}`,
        shortcut: shortcuts.quickLookSpace,
        icon: <PanelRight className="w-4 h-4 text-slate-500" />,
        onRun: onToggleDetails,
      },
      ...(onToggleFocusMode
        ? [
            {
              id: 'act-focus-mode',
              group: 'Ações rápidas' as const,
              label: focusMode
                ? 'Sair do modo foco (restaurar painéis)'
                : 'Ativar modo foco (ocultar barra lateral e detalhes)',
              subtitle: `Atalho: ${shortcuts.focusMode}`,
              shortcut: shortcuts.focusMode,
              icon: focusMode ? (
                <Minimize2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ) : (
                <Maximize2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ),
              onRun: onToggleFocusMode,
            },
          ]
        : []),
    ];

    if (onOpenPdfDossier) {
      actions.push({
        id: 'act-pdf-dossier',
        group: 'Ações rápidas',
        label: 'Juntar PDFs, imagens e notas em um PDF',
        keywords: 'dossiê dossie pdf imagens markdown',
        subtitle: 'Combinar múltiplos formatos com capa e sumário em PDF',
        icon: <BookOpen className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenPdfDossier,
      });
    }

    if (onOpenIntegrityChecker) {
      actions.push({
        id: 'act-integrity',
        group: 'Ações rápidas',
        label: 'Verificar integridade dos arquivos',
        keywords: 'sha-256 sha256 hash checksum integridade',
        subtitle: 'Gerar ou conferir manifesto de arquivos locais',
        icon: <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        onRun: onOpenIntegrityChecker,
      });
    }

    if (onOpenOcr) {
      actions.push({
        id: 'act-ocr',
        group: 'Ações rápidas',
        label: 'OCR local: extrair texto de imagem ou PDF',
        subtitle: 'Reconhecimento de texto offline em português, inglês e espanhol',
        icon: <ScanText className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenOcr,
      });
    }

    if (onOpenWhiteboard) {
      actions.push({
        id: 'act-whiteboard',
        group: 'Ações rápidas',
        label: 'Abrir quadro branco',
        keywords: 'whiteboard vetorial svg desenho',
        subtitle: 'Desenhar diagramas e fluxos com exportação SVG ou PNG',
        icon: <PenTool className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenWhiteboard,
      });
    }

    if (onOpenCalendarTimeline) {
      actions.push({
        id: 'act-calendar-timeline',
        group: 'Ações rápidas',
        label: 'Encontrar arquivos pela data de edição',
        keywords: 'calendário linha do tempo timeline dia',
        subtitle: 'Encontrar arquivos pela data exata de modificação no HD',
        icon: <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenCalendarTimeline,
      });
    }

    if (onOpenSpatialBoard) {
      actions.push({
        id: 'act-spatial-board',
        group: 'Ações rápidas',
        label: 'Organizar projetos em uma mesa livre',
        keywords: 'canvas mesa infinita spatial board',
        subtitle: 'Organizar arquivos reais, notas adesivas e conexões visualmente',
        icon: <LayoutDashboard className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        onRun: onOpenSpatialBoard,
      });
    }

    if (onOpenDiskTreemap) {
      actions.push({
        id: 'act-disk-treemap',
        group: 'Ações rápidas',
        label: 'Ver mapa de espaço em disco',
        keywords: 'treemap disco espaço disk map',
        subtitle: 'Visualizar blocos proporcionais ao tamanho de pastas e arquivos no HD',
        icon: <PieChart className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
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
          icon: <Pin className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
          onRun: () => onNavigatePath(pf.path),
        });
      });
    }

    if (canMutate) {
      if (onOpenFolderSync) {
        actions.unshift({
          id: 'act-folder-sync',
          group: 'Ações rápidas',
          label: 'Sync local: backup incremental entre pastas',
          subtitle: 'Comparar e espelhar arquivos novos ou modificados para outra pasta',
          icon: <FolderSync className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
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
          icon: <SlidersHorizontal className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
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
          icon: <FolderTree className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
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
          icon: <FileText className="w-4 h-4 text-[#2a5bd7] dark:text-[#86a8f2]" />,
          onRun: () => onCreateFile('docx'),
        },
        {
          id: 'act-new-xlsx',
          group: 'Ações rápidas',
          label: 'Nova planilha Excel (.xlsx)',
          icon: (
            <FileSpreadsheet className="w-4 h-4 text-[#1f8a4f] dark:text-[#6fd09a]" />
          ),
          onRun: () => onCreateFile('xlsx'),
        },
        {
          id: 'act-new-md',
          group: 'Ações rápidas',
          label: 'Nova nota Markdown (.md)',
          icon: <FileCode2 className="w-4 h-4 text-[#5a55c9] dark:text-[#a9a5f2]" />,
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
        act.subtitle?.toLowerCase().includes(q) ||
        act.keywords?.toLowerCase().includes(q)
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
          group: 'Espaços de trabalho',
          label: `Alternar para "${ws.name}"`,
          subtitle: 'Espaço de trabalho local',
          icon: <Folder className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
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
        group: 'Arquivos e pastas',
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

    if (q && onOpenOrganizerCard) {
      for (const c of searchOrganizer(readOrganizerIndex(), q, 8)) {
        list.push({
          id: `org-${c.id}`,
          group: 'Organizador',
          label: c.title,
          subtitle: `${c.date ? `${formatShortDate(c.date)} · ` : ''}${c.where}${c.done ? ' · concluído' : ''}`,
          keywords: c.text,
          icon: <Calendar className="w-4 h-4" />,
          onRun: () => onOpenOrganizerCard(c.id),
        });
      }
    }

    return list;
  }, [
    onOpenOrganizerCard,
    activeWorkspaceId,
    canMutate,
    entries,
    onConnectFolder,
    onCreateFile,
    onCreateFolder,
    onNavigatePath,
    onOpenBatchAudioTags,
    onOpenBatchFindReplace,
    onOpenBatchImageModal,
    onOpenBatchPdf,
    onOpenBatchRename,
    onOpenCalendarTimeline,
    onOpenDiskTreemap,
    onOpenToolsHub,
    onSendToDevice,
    onReceiveFromDevice,
    onOpenEntry,
    onOpenFolderOrganizer,
    onOpenFolderSync,
    onOpenIntegrityChecker,
    onOpenOcr,
    onOpenPdfDossier,
    onOpenPhotoGallery,
    onOpenPrivacySanitizer,
    onOpenShortcutsModal,
    onOpenSpatialBoard,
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
    shortcuts,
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
            placeholder="Ir para arquivo, pasta, operação em lote ou comando..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {onOpenShortcutsModal && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShortcutsModal();
              }}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              title="Personalizar atalhos do aplicativo"
            >
              <Keyboard className="w-3 h-3 text-slate-500 dark:text-slate-400" />
              <span>Atalhos</span>
            </button>
          )}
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
                    <div className="px-3 pt-2.5 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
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
                    {item.shortcut && (
                      <kbd className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>↑↓ navegar · Enter executar · Esc fechar</span>
          <span className="font-mono">{shortcuts.commandPalette}</span>
        </div>
      </div>
    </div>
  );
}
