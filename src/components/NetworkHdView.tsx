import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Folder,
  FolderPlus,
  Grid2x2,
  HardDrive,
  HardDriveDownload,
  Image as ImageIcon,
  Laptop,
  List,
  Loader2,
  Music2,
  Network,
  Pencil,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  buildNetworkHdFileUrl,
  buildNetworkHdStreamUrl,
  buildNetworkHdThumbUrl,
  createNetworkHdFolder,
  deleteNetworkHdItem,
  discoverNetworkHdHosts,
  fetchNetworkHdPeerSession,
  fetchNetworkHdStatus,
  listNetworkHdDirectory,
  materializeNetworkFileAsLocalEntry,
  pairNetworkHdPeer,
  removeNetworkHdPeer,
  renameNetworkHdItem,
  searchNetworkHdShare,
  uploadFileToNetworkHd,
  type DiscoveredLanHost,
  type NetworkHdPeer,
  type NetworkHdRawEntry,
  type NetworkHdShare,
} from '../services/networkHdClient';
import type { LocalEntry, ToastItem } from '../types/files';
import {
  classifyFile,
  formatBytes,
  formatDate,
  getExtension,
  isAudioExtension,
  isImageExtension,
  isTranscodeRecommendedVideoExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface NetworkHdViewProps {
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  onOpenEntryInStudio: (entry: LocalEntry) => void;
  onOpenEntrySideBySide?: (entry: LocalEntry) => void;
  onOpenPhotoGallery?: (images: LocalEntry[], initialPath: string) => void;
  onOpenShareThisPc?: () => void;
  canSaveToLocalHd?: boolean;
  localRootName?: string | null;
  onSaveBlobToLocalHd?: (blob: Blob, fileName: string) => Promise<void>;
  onPeersCountChange?: (count: number) => void;
}

type SortKey = 'name' | 'size' | 'lastModified';

interface ContextMenuState {
  x: number;
  y: number;
  item: NetworkHdRawEntry;
  relPath: string;
}

interface MediaPreviewState {
  kind: 'video' | 'audio' | 'image';
  name: string;
  relPath: string;
  size: number;
  useTranscode: boolean;
}

function clampMenu(x: number, y: number, w = 240, h = 290) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    left: Math.max(8, Math.min(x, vw - w - 8)),
    top: Math.max(8, Math.min(y, vh - h - 8)),
  };
}

export const NetworkHdView = memo(function NetworkHdView({
  onNotify,
  onOpenEntryInStudio,
  onOpenEntrySideBySide,
  onOpenPhotoGallery,
  onOpenShareThisPc,
  canSaveToLocalHd = false,
  localRootName = null,
  onSaveBlobToLocalHd,
  onPeersCountChange,
}: NetworkHdViewProps) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [localComputer, setLocalComputer] = useState('');
  const [peers, setPeers] = useState<NetworkHdPeer[]>([]);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);

  // Live connection state for selected peer
  const [peerOnline, setPeerOnline] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle');
  const [peerError, setPeerError] = useState<string | null>(null);
  const [shares, setShares] = useState<NetworkHdShare[]>([]);
  const [selectedShareId, setSelectedShareId] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<NetworkHdRawEntry[]>([]);
  const [loadingDir, setLoadingDir] = useState(false);

  // Search & View preferences
  const [searchInput, setSearchInput] = useState('');
  const [deepSearchActive, setDeepSearchActive] = useState(false);
  const [deepSearchLoading, setDeepSearchLoading] = useState(false);
  const [deepSearchResults, setDeepSearchResults] = useState<NetworkHdRawEntry[]>([]);
  const [deepSearchTruncated, setDeepSearchTruncated] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Connect PC Modal state
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredHosts, setDiscoveredHosts] = useState<DiscoveredLanHost[]>([]);
  const [pairingInput, setPairingInput] = useState('');
  const [manualHost, setManualHost] = useState('');
  const [manualPort, setManualPort] = useState('47821');
  const [manualCode, setManualCode] = useState('');
  const [customPeerName, setCustomPeerName] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  // Mutations & interactive modals
  const [uploadingState, setUploadingState] = useState<{
    fileName: string;
    index: number;
    total: number;
    percent: number;
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{
    item: NetworkHdRawEntry;
    relPath: string;
    value: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    item: NetworkHdRawEntry;
    relPath: string;
  } | null>(null);
  const [removePeerTarget, setRemovePeerTarget] = useState<NetworkHdPeer | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [mediaPreview, setMediaPreview] = useState<MediaPreviewState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPeer = useMemo(
    () => peers.find((p) => p.id === selectedPeerId) ?? null,
    [peers, selectedPeerId]
  );

  const selectedShare = useMemo(
    () => shares.find((s) => s.id === selectedShareId) ?? null,
    [shares, selectedShareId]
  );

  // Initial status fetch
  const refreshStatus = useCallback(async () => {
    try {
      const st = await fetchNetworkHdStatus();
      setAvailable(st.available);
      setLocalComputer(st.computer || '');
      setPeers(st.peers);
      onPeersCountChange?.(st.peers.length);
      setSelectedPeerId((prev) => {
        if (prev && st.peers.some((p) => p.id === prev)) return prev;
        return st.peers[0]?.id ?? null;
      });
    } catch {
      setAvailable(false);
    }
  }, [onPeersCountChange]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  // Connect to selected peer & fetch its shares
  const connectToPeer = useCallback(async (peerId: string) => {
    setPeerOnline('checking');
    setPeerError(null);
    setShares([]);
    setSelectedShareId(null);
    setCurrentPath('');
    setEntries([]);
    setDeepSearchActive(false);
    setDeepSearchResults([]);

    try {
      const session = await fetchNetworkHdPeerSession(peerId);
      setShares(session.shares);
      setSelectedShareId(session.shares[0]?.id ?? null);
      setPeerOnline('online');
    } catch (err) {
      setPeerOnline('offline');
      setPeerError(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao computador.'
      );
    }
  }, []);

  useEffect(() => {
    if (!available || !selectedPeerId) {
      setPeerOnline('idle');
      setShares([]);
      setSelectedShareId(null);
      setEntries([]);
      return;
    }
    void connectToPeer(selectedPeerId);
  }, [available, connectToPeer, selectedPeerId]);

  // Load directory contents
  const loadDirectory = useCallback(
    async (peerId: string, shareId: string, relPath: string) => {
      setLoadingDir(true);
      setDeepSearchActive(false);
      setDeepSearchResults([]);
      try {
        const list = await listNetworkHdDirectory(peerId, shareId, relPath);
        setEntries(list);
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Não foi possível abrir a pasta',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setLoadingDir(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!selectedPeerId || !selectedShareId || peerOnline !== 'online') return;
    void loadDirectory(selectedPeerId, selectedShareId, currentPath);
  }, [currentPath, loadDirectory, peerOnline, selectedPeerId, selectedShareId]);

  // Close context menu on click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  // Discover LAN hosts
  const handleDiscover = useCallback(async () => {
    setDiscovering(true);
    try {
      const hosts = await discoverNetworkHdHosts();
      setDiscoveredHosts(hosts);
      if (hosts.length === 0) {
        onNotify({
          type: 'info',
          title: 'Nenhum outro PC encontrado automaticamente',
          description:
            'Verifique se o compartilhamento está ligado no outro PC ou cole o código de conexão manualmente.',
        });
      }
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao procurar PCs na rede',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDiscovering(false);
    }
  }, [onNotify]);

  // Pair new PC
  const handlePairSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setPairingBusy(true);
      setPairingError(null);
      try {
        const res = await pairNetworkHdPeer(
          pairingInput.trim()
            ? {
                pairingUrl: pairingInput.trim(),
                customName: customPeerName.trim() || undefined,
              }
            : {
                host: manualHost.trim(),
                port: Number(manualPort) || 47821,
                code: manualCode.trim(),
                customName: customPeerName.trim() || undefined,
              }
        );
        setPeers((prev) => {
          const next = [res.peer, ...prev.filter((p) => p.id !== res.peer.id)];
          onPeersCountChange?.(next.length);
          return next;
        });
        setSelectedPeerId(res.peer.id);
        setShares(res.shares);
        setSelectedShareId(res.shares[0]?.id ?? null);
        setCurrentPath('');
        setPeerOnline('online');
        setConnectModalOpen(false);
        setPairingInput('');
        setManualHost('');
        setManualCode('');
        setCustomPeerName('');
        onNotify({
          type: 'success',
          title: `Conectado a ${res.peer.name}`,
          description: `${res.shares.length} ${
            res.shares.length === 1 ? 'pasta disponível' : 'pastas disponíveis'
          } na rede local.`,
        });
      } catch (err) {
        setPairingError(
          err instanceof Error ? err.message : 'Não foi possível parear.'
        );
      } finally {
        setPairingBusy(false);
      }
    },
    [
      customPeerName,
      manualCode,
      manualHost,
      manualPort,
      onNotify,
      onPeersCountChange,
      pairingInput,
    ]
  );

  // Remove saved peer
  const handleConfirmRemovePeer = useCallback(async () => {
    if (!removePeerTarget) return;
    setActionBusy(true);
    try {
      await removeNetworkHdPeer(removePeerTarget.id);
      const nextPeers = peers.filter((p) => p.id !== removePeerTarget.id);
      setPeers(nextPeers);
      onPeersCountChange?.(nextPeers.length);
      if (selectedPeerId === removePeerTarget.id) {
        setSelectedPeerId(nextPeers[0]?.id ?? null);
      }
      setRemovePeerTarget(null);
      onNotify({
        type: 'info',
        title: `Computador "${removePeerTarget.name}" removido`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Não foi possível remover',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionBusy(false);
    }
  }, [onNotify, onPeersCountChange, peers, removePeerTarget, selectedPeerId]);

  // Deep search across the entire share
  const handleRunDeepSearch = useCallback(async () => {
    const q = searchInput.trim();
    if (!q || !selectedPeerId || !selectedShareId) return;
    setDeepSearchLoading(true);
    setDeepSearchActive(true);
    try {
      const res = await searchNetworkHdShare(selectedPeerId, selectedShareId, q);
      setDeepSearchResults(res.entries);
      setDeepSearchTruncated(res.truncated);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha na busca remota',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeepSearchLoading(false);
    }
  }, [onNotify, searchInput, selectedPeerId, selectedShareId]);

  // Upload files (drag-drop or file picker)
  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!selectedPeer || !selectedShare) return;
      if (!selectedShare.writable) {
        onNotify({
          type: 'warning',
          title: 'Pasta somente leitura',
          description:
            'Ative a permissão "Pode editar" no outro computador para enviar arquivos.',
        });
        return;
      }
      const list = Array.from(files);
      if (list.length === 0) return;

      let uploaded = 0;
      try {
        for (let i = 0; i < list.length; i += 1) {
          const f = list[i];
          const targetRel = currentPath ? `${currentPath}/${f.name}` : f.name;
          setUploadingState({
            fileName: f.name,
            index: i + 1,
            total: list.length,
            percent: 0,
          });
          await uploadFileToNetworkHd({
            peerId: selectedPeer.id,
            shareId: selectedShare.id,
            relPath: targetRel,
            data: f,
            mode: 'new',
            onProgress: (loaded, total) => {
              const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
              setUploadingState({
                fileName: f.name,
                index: i + 1,
                total: list.length,
                percent: pct,
              });
            },
          });
          uploaded += 1;
        }
        onNotify({
          type: 'success',
          title:
            uploaded === 1
              ? 'Arquivo enviado para o HD da rede'
              : `${uploaded} arquivos enviados para o HD da rede`,
          description: `${selectedPeer.name} / ${selectedShare.name}`,
        });
        await loadDirectory(selectedPeer.id, selectedShare.id, currentPath);
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Falha ao enviar para o HD da rede',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setUploadingState(null);
      }
    },
    [currentPath, loadDirectory, onNotify, selectedPeer, selectedShare]
  );

  // Create folder
  const handleCreateFolder = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedPeer || !selectedShare || !newFolderName.trim()) return;
      setActionBusy(true);
      try {
        await createNetworkHdFolder(
          selectedPeer.id,
          selectedShare.id,
          currentPath,
          newFolderName.trim()
        );
        setNewFolderOpen(false);
        setNewFolderName('');
        await loadDirectory(selectedPeer.id, selectedShare.id, currentPath);
        onNotify({ type: 'success', title: 'Pasta criada no HD da rede' });
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Não foi possível criar a pasta',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setActionBusy(false);
      }
    },
    [currentPath, loadDirectory, newFolderName, onNotify, selectedPeer, selectedShare]
  );

  // Rename item
  const handleRenameSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedPeer || !selectedShare || !renameTarget) return;
      const trimmed = renameTarget.value.trim();
      if (!trimmed || trimmed === renameTarget.item.name) {
        setRenameTarget(null);
        return;
      }
      setActionBusy(true);
      try {
        await renameNetworkHdItem(
          selectedPeer.id,
          selectedShare.id,
          renameTarget.relPath,
          trimmed
        );
        setRenameTarget(null);
        await loadDirectory(selectedPeer.id, selectedShare.id, currentPath);
        onNotify({ type: 'success', title: 'Item renomeado no HD da rede' });
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Não foi possível renomear',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setActionBusy(false);
      }
    },
    [currentPath, loadDirectory, onNotify, renameTarget, selectedPeer, selectedShare]
  );

  // Delete item (moves to Host PC's Recycle Bin)
  const handleDeleteConfirm = useCallback(async () => {
    if (!selectedPeer || !selectedShare || !deleteTarget) return;
    setActionBusy(true);
    try {
      await deleteNetworkHdItem(
        selectedPeer.id,
        selectedShare.id,
        deleteTarget.relPath
      );
      setDeleteTarget(null);
      await loadDirectory(selectedPeer.id, selectedShare.id, currentPath);
      onNotify({
        type: 'success',
        title: 'Movido para a lixeira do outro computador',
        description: deleteTarget.item.name,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Não foi possível excluir',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionBusy(false);
    }
  }, [currentPath, deleteTarget, loadDirectory, onNotify, selectedPeer, selectedShare]);

  // Save copy to local HD
  const handleSaveCopyToLocalHd = useCallback(
    async (item: NetworkHdRawEntry, relPath: string) => {
      if (!selectedPeer || !selectedShare || !onSaveBlobToLocalHd) return;
      try {
        const url = buildNetworkHdFileUrl(selectedPeer.id, selectedShare.id, relPath);
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        await onSaveBlobToLocalHd(blob, item.name);
        onNotify({
          type: 'success',
          title: 'Cópia salva no seu HD local',
          description: localRootName
            ? `${item.name} gravado em ${localRootName}`
            : item.name,
        });
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Falha ao copiar para o HD local',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [localRootName, onNotify, onSaveBlobToLocalHd, selectedPeer, selectedShare]
  );

  // Open file or folder
  const handleActivateItem = useCallback(
    (item: NetworkHdRawEntry, relPath: string, forceStudio = false) => {
      if (!selectedPeer || !selectedShare) return;
      if (item.kind === 'directory') {
        setSearchInput('');
        setDeepSearchActive(false);
        setCurrentPath(relPath);
        return;
      }
      const ext = getExtension(item.name);
      if (!forceStudio && isVideoExtension(ext)) {
        setMediaPreview({
          kind: 'video',
          name: item.name,
          relPath,
          size: item.size,
          useTranscode: isTranscodeRecommendedVideoExtension(ext),
        });
        return;
      }
      if (!forceStudio && isAudioExtension(ext)) {
        setMediaPreview({
          kind: 'audio',
          name: item.name,
          relPath,
          size: item.size,
          useTranscode: false,
        });
        return;
      }
      if (!forceStudio && isImageExtension(ext) && onOpenPhotoGallery) {
        const imageEntries = displayedItems
          .filter((x) => x.item.kind === 'file' && isImageExtension(getExtension(x.item.name)))
          .map((x) =>
            materializeNetworkFileAsLocalEntry({
              peer: selectedPeer,
              share: selectedShare,
              item: x.item,
              relPath: x.relPath,
            })
          );
        const targetEntry = materializeNetworkFileAsLocalEntry({
          peer: selectedPeer,
          share: selectedShare,
          item,
          relPath,
        });
        onOpenPhotoGallery(
          imageEntries.length > 0 ? imageEntries : [targetEntry],
          targetEntry.path
        );
        return;
      }
      const localEntry = materializeNetworkFileAsLocalEntry({
        peer: selectedPeer,
        share: selectedShare,
        item,
        relPath,
      });
      onOpenEntryInStudio(localEntry);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onOpenEntryInStudio, onOpenPhotoGallery, selectedPeer, selectedShare]
  );

  // Filtered + sorted items
  const displayedItems = useMemo(() => {
    const source = deepSearchActive ? deepSearchResults : entries;
    const q = deepSearchActive ? '' : searchInput.trim().toLowerCase();
    const mapped = source
      .filter((item) => !q || item.name.toLowerCase().includes(q))
      .map((item) => ({
        item,
        relPath: item.path
          ? item.path
          : currentPath
            ? `${currentPath}/${item.name}`
            : item.name,
      }));

    mapped.sort((a, b) => {
      if (a.item.kind !== b.item.kind) {
        return a.item.kind === 'directory' ? -1 : 1;
      }
      let cmp = 0;
      if (sortBy === 'name') {
        cmp = a.item.name.localeCompare(b.item.name, 'pt-BR', { numeric: true });
      } else if (sortBy === 'size') {
        cmp = a.item.size - b.item.size;
      } else {
        cmp = a.item.lastModified - b.item.lastModified;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return mapped;
  }, [currentPath, deepSearchActive, deepSearchResults, entries, searchInput, sortBy, sortDir]);

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const handleDragOver = (e: ReactDragEvent) => {
    if (!selectedShare?.writable) return;
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsDraggingFiles(true);
    }
  };

  const handleDrop = (e: ReactDragEvent) => {
    setIsDraggingFiles(false);
    if (!selectedShare?.writable) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const openContextMenu = (
    e: ReactMouseEvent,
    item: NetworkHdRawEntry,
    relPath: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = clampMenu(e.clientX, e.clientY);
    setContextMenu({ x: pos.left, y: pos.top, item, relPath });
  };

  // Cloud / remote web preview fallback
  if (available === false) {
    return (
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden ld-glass-main ld-animate-view">
        <header className="px-5 sm:px-7 py-4 border-b border-slate-200/75 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Rede local</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-600 dark:text-amber-400 font-medium">Visualização na nuvem (web)</span>
            </div>
            <h1 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              HD na Rede
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {onOpenShareThisPc && (
              <button
                type="button"
                onClick={onOpenShareThisPc}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>Compartilhar HD deste PC</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onNotify({
                  type: 'info',
                  title: 'Disponível no app instalado ou servidor local',
                  description:
                    'Na prévia web pela internet não é possível alcançar IPs da sua rede doméstica. Abra o LocalDrive Studio Desktop no seu PC para conectar.',
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ld-btn-primary opacity-80 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Conectar PC</span>
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-10">
          <div className="max-w-3xl mx-auto rounded-2xl border ld-card-surface p-7 sm:p-8">
            <div className="w-11 h-11 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-5">
              <Network className="w-5 h-5" />
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              HD na Rede Local (PC para PC)
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Você está acessando a prévia web hospedada na nuvem. Para descobrir computadores no seu Wi-Fi/cabo, compartilhar pastas deste PC ou conectar ao HD de outro PC com velocidade local, abra o <strong>LocalDrive Studio Desktop</strong> instalado no seu computador (ou rode o servidor local em <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs">localhost:3000</code>).
            </p>
            <div className="mt-6 pt-5 border-t border-slate-200/70 dark:border-white/[0.08] space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                Como configurar nos seus dois computadores:
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 marker:text-slate-400">
                <li>No computador dono do HD, abra o app Desktop → <strong>Ferramentas → Compartilhar HD na rede (PC e celular)</strong>, escolha as pastas e clique em <strong>Copiar código de conexão</strong>.</li>
                <li>No segundo computador, abra esta aba <strong>HD na Rede</strong> e clique em <strong>Conectar PC</strong> (ou <strong>Procurar PCs</strong> para descoberta automática na rede).</li>
                <li>Os arquivos abrem direto nos editores do app, vídeos tocam em streaming imediato e alterações salvam direto no HD do outro PC.</li>
              </ol>
            </div>
            {onOpenShareThisPc && (
              <div className="mt-6 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onOpenShareThisPc}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1]"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Ver como compartilhar HD deste PC</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden ld-glass-main ld-animate-view relative"
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop overlay */}
      {isDraggingFiles && selectedShare?.writable && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-500/10 backdrop-blur-xs flex flex-col items-center justify-center gap-2">
          <Upload className="w-8 h-8 text-blue-600 dark:text-blue-400" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Solte para enviar para {selectedPeer?.name} / {selectedShare.name}
          </p>
        </div>
      )}

      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Top Header */}
      <header className="px-5 sm:px-7 py-4 border-b border-slate-200/75 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Rede local</span>
            {localComputer && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">Este PC: {localComputer}</span>
              </>
            )}
          </div>
          <h1 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            HD na Rede
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {onOpenShareThisPc && (
            <button
              type="button"
              onClick={onOpenShareThisPc}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span>Compartilhar este PC</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPairingError(null);
              setConnectModalOpen(true);
              void handleDiscover();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Conectar PC</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {available === null ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
        </div>
      ) : peers.length === 0 ? (
        /* Empty state: no paired PCs yet */
        <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-12">
          <div className="max-w-2xl mx-auto rounded-2xl border ld-card-surface p-8">
            <div className="w-11 h-11 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-5">
              <Laptop className="w-5 h-5" />
            </div>
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              Conecte o HD de outro computador na sua rede
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Acesse pastas inteiras, assista vídeos em streaming, veja fotos com miniaturas rápidas e edite documentos salvando direto no outro PC — tudo no Wi-Fi ou cabo local, sem nuvem.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setPairingError(null);
                  setConnectModalOpen(true);
                  void handleDiscover();
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl ld-btn-primary whitespace-nowrap"
              >
                <Radar className="w-4 h-4 shrink-0" />
                <span>Procurar e conectar PC</span>
              </button>
              {onOpenShareThisPc && (
                <button
                  type="button"
                  onClick={onOpenShareThisPc}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap"
                >
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>Compartilhar HD deste PC</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Paired PCs bar */}
          <div className="px-5 sm:px-7 py-2.5 border-b border-slate-200/60 dark:border-white/[0.06] flex items-center gap-2 overflow-x-auto shrink-0">
            {peers.map((peer) => {
              const active = peer.id === selectedPeerId;
              return (
                <div
                  key={peer.id}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors shrink-0 ${
                    active
                      ? 'border-blue-500/40 bg-blue-50/80 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                      : 'border-slate-200/80 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.07]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPeerId(peer.id)}
                    className="inline-flex items-center gap-2 text-left whitespace-nowrap"
                  >
                    <Laptop className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-medium">{peer.name}</span>
                    <span className="text-[11px] opacity-70 font-mono tabular-nums">
                      {peer.host}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemovePeerTarget(peer)}
                    className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    title={`Desconectar ${peer.name}`}
                    aria-label={`Remover ${peer.name}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Connection status or Share explorer */}
          {peerOnline === 'checking' ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-sm">Conectando a {selectedPeer?.name}...</p>
            </div>
          ) : peerOnline === 'offline' ? (
            <div className="flex-1 flex items-center justify-center px-6">
              <div className="max-w-md text-center">
                <WifiOff className="w-9 h-9 text-slate-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {selectedPeer?.name} está inacessível
                </h2>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {peerError ||
                    'Verifique se o outro computador está ligado, na mesma rede Wi-Fi/cabo e com o compartilhamento ativado.'}
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => selectedPeerId && void connectToPeer(selectedPeerId)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Tentar novamente</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedPeer) {
                        setManualHost(selectedPeer.host);
                        setManualPort(String(selectedPeer.port));
                        setCustomPeerName(selectedPeer.name);
                      }
                      setPairingError(null);
                      setConnectModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <span>Parear novamente</span>
                  </button>
                </div>
              </div>
            </div>
          ) : shares.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
              <HardDrive className="w-8 h-8 text-slate-400 mb-2" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Nenhuma pasta compartilhada em {selectedPeer?.name}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                No outro computador, abra “Compartilhar HD na rede” e libere pelo menos uma pasta.
              </p>
            </div>
          ) : (
            <>
              {/* Shares strip + Toolbar */}
              <div className="px-5 sm:px-7 py-3 border-b border-slate-200/60 dark:border-white/[0.06] space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Shares selector */}
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100/90 dark:bg-slate-800/80 overflow-x-auto">
                    {shares.map((share) => {
                      const active = share.id === selectedShareId;
                      return (
                        <button
                          key={share.id}
                          type="button"
                          onClick={() => {
                            setSelectedShareId(share.id);
                            setCurrentPath('');
                            setSearchInput('');
                            setDeepSearchActive(false);
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          <HardDrive className="w-3.5 h-3.5 shrink-0" />
                          <span>{share.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Clean unboxed permission metadata + write actions */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {selectedShare && (
                      <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <Wifi className="w-3.5 h-3.5 inline mr-1 text-emerald-600 dark:text-emerald-400" />
                        {selectedShare.writable
                          ? 'Leitura e edição'
                          : 'Somente leitura'}
                      </span>
                    )}
                    {selectedShare?.writable && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setNewFolderName('');
                            setNewFolderOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] whitespace-nowrap"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>Nova pasta</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Enviar arquivos</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Breadcrumbs + Search + Sort + View toggle */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 overflow-x-auto min-w-0">
                    {currentPath && (
                      <button
                        type="button"
                        onClick={() => {
                          const parent = currentPath.includes('/')
                            ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                            : '';
                          setCurrentPath(parent);
                        }}
                        className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
                        title="Voltar uma pasta"
                        aria-label="Voltar uma pasta"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentPath('');
                        setDeepSearchActive(false);
                      }}
                      className="font-medium hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap px-1 py-0.5 rounded"
                    >
                      {selectedShare?.name}
                    </button>
                    {breadcrumbs.map((crumb) => (
                      <div key={crumb.path} className="inline-flex items-center gap-1 shrink-0">
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPath(crumb.path);
                            setDeepSearchActive(false);
                          }}
                          className="hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap px-1 py-0.5 rounded"
                        >
                          {crumb.name}
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleRunDeepSearch();
                      }}
                      className="relative flex items-center gap-1.5"
                    >
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={searchInput}
                          onChange={(e) => {
                            setSearchInput(e.target.value);
                            if (!e.target.value.trim()) setDeepSearchActive(false);
                          }}
                          placeholder="Filtrar ou buscar no HD..."
                          className="pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/80 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 w-48 sm:w-56 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                        />
                        {searchInput && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchInput('');
                              setDeepSearchActive(false);
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            aria-label="Limpar busca"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {searchInput.trim() && (
                        <button
                          type="submit"
                          disabled={deepSearchLoading}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1] whitespace-nowrap"
                          title="Pesquisar em todas as subpastas deste HD compartilhado"
                        >
                          {deepSearchLoading ? 'Buscando...' : 'Buscar no HD todo'}
                        </button>
                      )}
                    </form>

                    <select
                      aria-label="Ordenar por"
                      value={`${sortBy}:${sortDir}`}
                      onChange={(e) => {
                        const [k, d] = e.target.value.split(':') as [
                          SortKey,
                          'asc' | 'desc',
                        ];
                        setSortBy(k);
                        setSortDir(d);
                      }}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200"
                    >
                      <option value="name:asc">Nome (A-Z)</option>
                      <option value="name:desc">Nome (Z-A)</option>
                      <option value="lastModified:desc">Mais recentes</option>
                      <option value="size:desc">Maior tamanho</option>
                    </select>

                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/80">
                      <button
                        type="button"
                        onClick={() => setViewMode('list')}
                        className={`p-1.5 rounded-md ${
                          viewMode === 'list'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                        title="Lista"
                        aria-label="Visualização em lista"
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('grid')}
                        className={`p-1.5 rounded-md ${
                          viewMode === 'grid'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                        title="Grade"
                        aria-label="Visualização em grade"
                      >
                        <Grid2x2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        selectedPeerId &&
                        selectedShareId &&
                        void loadDirectory(selectedPeerId, selectedShareId, currentPath)
                      }
                      disabled={loadingDir}
                      className="p-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.1]"
                      title="Atualizar pasta"
                      aria-label="Atualizar pasta"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingDir ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Upload progress bar */}
                {uploadingState && (
                  <div className="pt-1">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="truncate">
                        Enviando ({uploadingState.index}/{uploadingState.total}):{' '}
                        {uploadingState.fileName}
                      </span>
                      <span>{uploadingState.percent}%</span>
                    </div>
                    <div className="mt-1 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-blue-600 rounded-full transition-all"
                        style={{ width: `${uploadingState.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {deepSearchActive && (
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Resultados da busca em todo o HD “{selectedShare?.name}” ({displayedItems.length}
                      {deepSearchTruncated ? '+' : ''})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDeepSearchActive(false);
                        setSearchInput('');
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Voltar para a pasta
                    </button>
                  </div>
                )}
              </div>

              {/* Directory listing */}
              <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-4">
                {loadingDir || deepSearchLoading ? (
                  <div className="space-y-2">
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <div
                        key={i}
                        className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800/50 animate-pulse"
                      />
                    ))}
                  </div>
                ) : displayedItems.length === 0 ? (
                  <div className="py-16 text-center text-slate-500 dark:text-slate-400">
                    <Folder className="w-9 h-9 mx-auto mb-2 text-slate-300 dark:text-slate-700" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      {searchInput.trim()
                        ? 'Nenhum item encontrado para essa busca.'
                        : 'Esta pasta está vazia.'}
                    </p>
                    {selectedShare?.writable && !searchInput.trim() && (
                      <p className="mt-1 text-xs">
                        Arraste arquivos aqui ou clique em “Enviar arquivos” para gravar no outro PC.
                      </p>
                    )}
                  </div>
                ) : viewMode === 'list' ? (
                  <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {displayedItems.map(({ item, relPath }) => {
                      const ext = getExtension(item.name);
                      const { category } = classifyFile(item.name, item.kind);
                      return (
                        <div
                          key={relPath}
                          onContextMenu={(e) => openContextMenu(e, item, relPath)}
                          className="group flex items-center gap-3 py-2.5 px-2 -mx-2 rounded-lg hover:bg-slate-100/70 dark:hover:bg-white/[0.04] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handleActivateItem(item, relPath)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left"
                          >
                            {item.kind === 'directory' ? (
                              <Folder className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                            ) : (
                              <FileTypeIcon
                                category={category}
                                extension={ext}
                                className="w-5 h-5 shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">
                                {item.name}
                              </div>
                              {deepSearchActive && item.parentPath && (
                                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                  {item.parentPath}
                                </div>
                              )}
                            </div>
                          </button>

                          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0 w-24 text-right">
                            {item.kind === 'directory' ? 'Pasta' : formatBytes(item.size)}
                          </span>
                          <span className="hidden md:inline text-xs text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0 w-32 text-right">
                            {formatDate(item.lastModified)}
                          </span>

                          <div className="flex items-center gap-1 shrink-0 opacity-75 group-hover:opacity-100">
                            {item.kind === 'file' && selectedPeer && selectedShare && (
                              <a
                                href={buildNetworkHdFileUrl(
                                  selectedPeer.id,
                                  selectedShare.id,
                                  relPath,
                                  true
                                )}
                                download={item.name}
                                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                                title="Baixar arquivo"
                                aria-label={`Baixar ${item.name}`}
                              >
                                <Download className="w-4 h-4" />
                              </a>
                            )}
                            {selectedShare?.writable && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRenameTarget({
                                      item,
                                      relPath,
                                      value: item.name,
                                    })
                                  }
                                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                                  title="Renomear"
                                  aria-label={`Renomear ${item.name}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget({ item, relPath })}
                                  className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                                  title="Mover para a lixeira do outro PC"
                                  aria-label={`Excluir ${item.name}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* Grid view with lazy server-side thumbnails */
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                    {displayedItems.map(({ item, relPath }) => {
                      const ext = getExtension(item.name);
                      const { category } = classifyFile(item.name, item.kind);
                      const hasThumb =
                        item.kind === 'file' &&
                        selectedPeer &&
                        selectedShare &&
                        (isImageExtension(ext) ||
                          isVideoExtension(ext) ||
                          isAudioExtension(ext));
                      return (
                        <button
                          key={relPath}
                          type="button"
                          onClick={() => handleActivateItem(item, relPath)}
                          onContextMenu={(e) => openContextMenu(e, item, relPath)}
                          className="group text-left rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] hover:border-blue-400/60 dark:hover:border-blue-500/40 overflow-hidden transition-colors flex flex-col"
                        >
                          <div className="aspect-[4/3] w-full bg-slate-100/80 dark:bg-slate-900/60 flex items-center justify-center overflow-hidden relative">
                            {hasThumb ? (
                              <img
                                src={buildNetworkHdThumbUrl(
                                  selectedPeer.id,
                                  selectedShare.id,
                                  relPath
                                )}
                                alt={item.name}
                                loading="lazy"
                                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                                onError={(ev) => {
                                  (ev.currentTarget as HTMLImageElement).style.display =
                                    'none';
                                }}
                              />
                            ) : item.kind === 'directory' ? (
                              <Folder className="w-10 h-10 text-blue-600 dark:text-blue-400" />
                            ) : (
                              <FileTypeIcon
                                category={category}
                                extension={ext}
                                className="w-9 h-9"
                              />
                            )}
                            {item.kind === 'file' && isVideoExtension(ext) && (
                              <span className="absolute bottom-2 right-2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center">
                                <Play className="w-3.5 h-3.5 ml-0.5" />
                              </span>
                            )}
                          </div>
                          <div className="p-2.5 min-w-0">
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {item.kind === 'directory'
                                ? 'Pasta'
                                : `${formatBytes(item.size)} · ${formatDate(item.lastModified)}`}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Right-click context menu */}
      {contextMenu && selectedPeer && selectedShare && (
        <div
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-60 rounded-xl border ld-glass-popover py-1.5 shadow-xl text-xs"
        >
          <button
            type="button"
            onClick={() => {
              const { item, relPath } = contextMenu;
              setContextMenu(null);
              handleActivateItem(item, relPath);
            }}
            className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
          >
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
            <span>
              {contextMenu.item.kind === 'directory' ? 'Abrir pasta' : 'Abrir'}
            </span>
          </button>

          {contextMenu.item.kind === 'file' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const { item, relPath } = contextMenu;
                  setContextMenu(null);
                  handleActivateItem(item, relPath, true);
                }}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
                <span>Abrir no editor do Studio</span>
              </button>

              {onOpenEntrySideBySide && (
                <button
                  type="button"
                  onClick={() => {
                    const { item, relPath } = contextMenu;
                    setContextMenu(null);
                    onOpenEntrySideBySide(
                      materializeNetworkFileAsLocalEntry({
                        peer: selectedPeer,
                        share: selectedShare,
                        item,
                        relPath,
                      })
                    );
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                >
                  <Laptop className="w-3.5 h-3.5 text-slate-400" />
                  <span>Abrir lado a lado</span>
                </button>
              )}

              <a
                href={buildNetworkHdFileUrl(
                  selectedPeer.id,
                  selectedShare.id,
                  contextMenu.relPath,
                  true
                )}
                download={contextMenu.item.name}
                onClick={() => setContextMenu(null)}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <Download className="w-3.5 h-3.5 text-slate-400" />
                <span>Baixar para este PC</span>
              </a>

              {canSaveToLocalHd && onSaveBlobToLocalHd && (
                <button
                  type="button"
                  onClick={() => {
                    const { item, relPath } = contextMenu;
                    setContextMenu(null);
                    void handleSaveCopyToLocalHd(item, relPath);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                >
                  <HardDriveDownload className="w-3.5 h-3.5 text-slate-400" />
                  <span>Salvar cópia no meu HD local</span>
                </button>
              )}
            </>
          )}

          {selectedShare.writable && (
            <>
              <div className="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />
              <button
                type="button"
                onClick={() => {
                  const { item, relPath } = contextMenu;
                  setContextMenu(null);
                  setRenameTarget({ item, relPath, value: item.name });
                }}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-400" />
                <span>Renomear</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const { item, relPath } = contextMenu;
                  setContextMenu(null);
                  setDeleteTarget({ item, relPath });
                }}
                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Mover para a lixeira</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Connect New PC Modal */}
      {connectModalOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-950/45"
            onClick={() => !pairingBusy && setConnectModalOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Conectar HD de outro computador
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  No outro PC, abra “Compartilhar HD na rede” e copie o código de conexão.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConnectModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePairSubmit} className="p-5 space-y-4">
              {/* Auto-discovery section */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    Computadores encontrados na rede local
                  </span>
                  <button
                    type="button"
                    disabled={discovering}
                    onClick={() => void handleDiscover()}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                  >
                    <Radar className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
                    <span>{discovering ? 'Procurando...' : 'Procurar novamente'}</span>
                  </button>
                </div>

                {discoveredHosts.length > 0 ? (
                  <div className="space-y-1.5">
                    {discoveredHosts.map((host) => (
                      <button
                        key={`${host.address}:${host.port}`}
                        type="button"
                        onClick={() => {
                          setManualHost(host.address);
                          setManualPort(String(host.port));
                          setCustomPeerName(host.computer);
                          setPairingInput('');
                        }}
                        className="w-full flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-left hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Laptop className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {host.computer}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {host.address}:{host.port} · {host.sharesCount}{' '}
                              {host.sharesCount === 1 ? 'pasta' : 'pastas'}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0">
                          Usar
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {discovering
                      ? 'Escaneando computadores na mesma rede Wi-Fi/cabo...'
                      : 'Nenhum PC detectado automaticamente — cole o código abaixo ou digite o IP.'}
                  </p>
                )}
              </div>

              {/* Smart 1-field paste */}
              <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Colar link ou código completo de conexão (mais rápido)
                </label>
                <input
                  type="text"
                  value={pairingInput}
                  onChange={(e) => setPairingInput(e.target.value)}
                  placeholder="Ex.: http://192.168.1.50:47821/remoto/parear/..."
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              {/* Or manual host + port + code */}
              {!pairingInput.trim() && (
                <div className="grid grid-cols-12 gap-2.5">
                  <div className="col-span-8">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                      IP do outro PC
                    </label>
                    <input
                      type="text"
                      value={manualHost}
                      onChange={(e) => setManualHost(e.target.value)}
                      placeholder="192.168.1.50"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Porta
                    </label>
                    <input
                      type="number"
                      value={manualPort}
                      onChange={(e) => setManualPort(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="col-span-12">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Código de pareamento
                    </label>
                    <input
                      type="text"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="Código de 32 caracteres gerado no outro PC"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Nome para identificar este PC (opcional)
                </label>
                <input
                  type="text"
                  value={customPeerName}
                  onChange={(e) => setCustomPeerName(e.target.value)}
                  placeholder="Ex.: PC do Escritório"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              {pairingError && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
                >
                  {pairingError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConnectModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    pairingBusy ||
                    (!pairingInput.trim() && (!manualHost.trim() || !manualCode.trim()))
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
                >
                  {pairingBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Conectar HD</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Folder Modal */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => !actionBusy && setNewFolderOpen(false)}
          />
          <form
            onSubmit={handleCreateFolder}
            className="relative w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Nova pasta no HD da rede
            </h3>
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nome da pasta"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={actionBusy || !newFolderName.trim()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
              >
                Criar pasta
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => !actionBusy && setRenameTarget(null)}
          />
          <form
            onSubmit={handleRenameSubmit}
            className="relative w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Renomear no HD da rede
            </h3>
            <input
              type="text"
              autoFocus
              value={renameTarget.value}
              onChange={(e) =>
                setRenameTarget((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={actionBusy || !renameTarget.value.trim()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
              >
                Salvar nome
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => !actionBusy && setDeleteTarget(null)}
          />
          <div className="relative w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Mover para a lixeira do outro PC?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              “{deleteTarget.item.name}” será movido para a Lixeira de {selectedPeer?.name}.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleDeleteConfirm()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
              >
                Mover para a lixeira
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Saved Peer Modal */}
      {removePeerTarget && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => !actionBusy && setRemovePeerTarget(null)}
          />
          <div className="relative w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Desconectar “{removePeerTarget.name}”?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Nenhum arquivo será apagado. Você poderá parear novamente quando quiser.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemovePeerTarget(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleConfirmRemovePeer()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
              >
                Desconectar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Streaming Video / Audio Modal (zero-download direct LAN streaming + ffmpeg fallback) */}
      {mediaPreview && selectedPeer && selectedShare && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-xs">
          <div className="relative w-full max-w-4xl rounded-2xl border border-white/10 bg-slate-950 text-slate-100 shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                {mediaPreview.kind === 'video' ? (
                  <Film className="w-4 h-4 text-blue-400 shrink-0" />
                ) : (
                  <Music2 className="w-4 h-4 text-blue-400 shrink-0" />
                )}
                <span className="text-sm font-medium truncate">
                  {mediaPreview.name}
                </span>
                <span className="text-xs text-slate-400 tabular-nums shrink-0">
                  · {formatBytes(mediaPreview.size)}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {mediaPreview.kind === 'video' && (
                  <button
                    type="button"
                    onClick={() =>
                      setMediaPreview((prev) =>
                        prev ? { ...prev, useTranscode: !prev.useTranscode } : null
                      )
                    }
                    className="px-2.5 py-1 text-xs rounded-md border border-white/15 text-slate-200 hover:bg-white/10 whitespace-nowrap"
                    title="Alternar entre streaming direto (original) e conversão em tempo real no outro PC"
                  >
                    {mediaPreview.useTranscode
                      ? 'Modo compatibilidade (MP4)'
                      : 'Streaming direto'}
                  </button>
                )}
                <a
                  href={buildNetworkHdFileUrl(
                    selectedPeer.id,
                    selectedShare.id,
                    mediaPreview.relPath,
                    true
                  )}
                  download={mediaPreview.name}
                  className="p-1.5 rounded-md text-slate-300 hover:bg-white/10"
                  title="Baixar arquivo"
                >
                  <Download className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setMediaPreview(null)}
                  className="p-1.5 rounded-md text-slate-300 hover:bg-white/10"
                  aria-label="Fechar player"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="bg-black flex items-center justify-center p-4 min-h-[260px]">
              {mediaPreview.kind === 'video' ? (
                <video
                  key={`${mediaPreview.relPath}-${mediaPreview.useTranscode ? 'tr' : 'raw'}`}
                  controls
                  autoPlay
                  className="max-h-[72vh] w-full rounded-lg bg-black"
                  src={
                    mediaPreview.useTranscode
                      ? buildNetworkHdStreamUrl(
                          selectedPeer.id,
                          selectedShare.id,
                          mediaPreview.relPath
                        )
                      : buildNetworkHdFileUrl(
                          selectedPeer.id,
                          selectedShare.id,
                          mediaPreview.relPath
                        )
                  }
                />
              ) : (
                <div className="w-full max-w-md py-8 flex flex-col items-center gap-5">
                  <div className="w-20 h-20 rounded-2xl bg-blue-600/20 text-blue-400 flex items-center justify-center">
                    <Music2 className="w-9 h-9" />
                  </div>
                  <audio
                    controls
                    autoPlay
                    className="w-full"
                    src={buildNetworkHdFileUrl(
                      selectedPeer.id,
                      selectedShare.id,
                      mediaPreview.relPath
                    )}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
