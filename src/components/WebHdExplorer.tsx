import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowUp,
  ChevronRight,
  Columns2,
  Download,
  Edit3,
  ExternalLink,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Laptop,
  LayoutGrid,
  List,
  Loader2,
  MoreVertical,
  Network,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import {
  extractWebPairCode,
  materializeWebHdFileAsLocalEntry,
  useWebHdPeers,
  webHdClient,
  type WebHdPeerState,
  type WebHdRawEntry,
} from '../services/webHdClient';
import { useWebHdHost } from '../services/webHdHost';
import type { LocalEntry, ToastItem } from '../types/files';
import {
  formatBytes,
  formatDate,
  getExtension,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

export interface WebHdExplorerProps {
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  onOpenEntryInStudio: (entry: LocalEntry) => void;
  onOpenEntrySideBySide?: (entry: LocalEntry) => void;
  onOpenPhotoGallery?: (images: LocalEntry[], initialPath: string) => void;
  onOpenShareThisPc?: () => void;
  canSaveToLocalHd?: boolean;
  localRootName?: string | null;
  onSaveBlobToLocalHd?: (blob: Blob, fileName: string) => Promise<void>;
  onPeersCountChange?: (count: number) => void;
  initialPairCode?: string | null;
  onConsumedInitialPairCode?: () => void;
  /** Optional mode switcher rendered in header when Desktop LAN mode is also available */
  modeSwitcher?: React.ReactNode;
}

interface ContextMenuState {
  x: number;
  y: number;
  item: WebHdRawEntry;
  relPath: string;
}

interface MediaPlayerState {
  kind: 'video' | 'audio' | 'image';
  name: string;
  size: number;
  url: string | null;
  loading: boolean;
  progress: number;
  error: string | null;
}

function clampMenu(x: number, y: number, w = 236, h = 290) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    left: Math.max(8, Math.min(x, vw - w - 8)),
    top: Math.max(8, Math.min(y, vh - h - 8)),
  };
}

function WebThumbImage({
  hostId,
  shareId,
  relPath,
  alt,
  className,
}: {
  hostId: string;
  shareId: string;
  relPath: string;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    webHdClient
      .readThumbnail(hostId, shareId, relPath, 280)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hostId, shareId, relPath]);

  if (src) {
    return <img src={src} alt={alt} loading="lazy" className={className} />;
  }
  if (failed) {
    return <ImageIcon className="w-8 h-8 text-slate-400" />;
  }
  return <Loader2 className="w-5 h-5 animate-spin text-slate-400" />;
}

export const WebHdExplorer = memo(function WebHdExplorer({
  onNotify,
  onOpenEntryInStudio,
  onOpenEntrySideBySide,
  onOpenPhotoGallery,
  onOpenShareThisPc,
  canSaveToLocalHd = false,
  localRootName = null,
  onSaveBlobToLocalHd,
  onPeersCountChange,
  initialPairCode,
  onConsumedInitialPairCode,
  modeSwitcher,
}: WebHdExplorerProps) {
  const peers = useWebHdPeers();
  const host = useWebHdHost();

  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [selectedShareId, setSelectedShareId] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<WebHdRawEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [entriesError, setEntriesError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [filterText, setFilterText] = useState('');
  const [deepSearchMode, setDeepSearchMode] = useState(false);
  const [searchTruncated, setSearchTruncated] = useState(false);

  // Connect modal
  const [connectOpen, setConnectOpen] = useState(false);
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  // Action modals
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ item: WebHdRawEntry; relPath: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ item: WebHdRawEntry; relPath: string } | null>(null);
  const [mutating, setMutating] = useState(false);

  // Uploads & transfers
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    index: number;
    totalFiles: number;
    percent: number;
  } | null>(null);
  const [busyDownloadName, setBusyDownloadName] = useState<string | null>(null);

  // Context menu & media player
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [mediaPlayer, setMediaPlayer] = useState<MediaPlayerState | null>(null);
  const mediaBlobUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPeer: WebHdPeerState | null = useMemo(
    () => peers.find((p) => p.hostId === selectedHostId) ?? peers[0] ?? null,
    [peers, selectedHostId]
  );

  const selectedShare = useMemo(
    () =>
      selectedPeer?.shares.find((s) => s.id === selectedShareId) ??
      selectedPeer?.shares[0] ??
      null,
    [selectedPeer, selectedShareId]
  );

  useEffect(() => {
    onPeersCountChange?.(peers.length + (host.enabled ? 1 : 0));
  }, [peers.length, host.enabled, onPeersCountChange]);

  // Keep selectedHostId & selectedShareId valid
  useEffect(() => {
    if (peers.length === 0) {
      setSelectedHostId(null);
      setSelectedShareId(null);
      setCurrentPath('');
      setEntries([]);
      return;
    }
    if (!selectedHostId || !peers.some((p) => p.hostId === selectedHostId)) {
      const first = peers[0];
      setSelectedHostId(first.hostId);
      setSelectedShareId(first.shares[0]?.id ?? null);
      setCurrentPath('');
    }
  }, [peers, selectedHostId]);

  useEffect(() => {
    if (!selectedPeer) return;
    if (selectedPeer.shares.length === 0) {
      setSelectedShareId(null);
      setEntries([]);
      return;
    }
    if (!selectedShareId || !selectedPeer.shares.some((s) => s.id === selectedShareId)) {
      setSelectedShareId(selectedPeer.shares[0].id);
      setCurrentPath('');
    }
  }, [selectedPeer, selectedShareId]);

  // Auto-pair from ?webhd=CODE link
  useEffect(() => {
    if (!initialPairCode) return;
    const clean = extractWebPairCode(initialPairCode);
    onConsumedInitialPairCode?.();
    if (!clean) return;
    setPairCodeInput(clean);
    setConnectOpen(true);
    setPairing(true);
    setPairError(null);
    webHdClient
      .pair(clean)
      .then((peer) => {
        setSelectedHostId(peer.hostId);
        setSelectedShareId(peer.shares[0]?.id ?? null);
        setCurrentPath('');
        setConnectOpen(false);
        setPairCodeInput('');
        onNotify({
          type: 'success',
          title: `Conectado a ${peer.computerName}`,
          description: `${peer.shares.length} pasta(s) disponível(is) na rede.`,
        });
      })
      .catch((err) => {
        setPairError(err instanceof Error ? err.message : 'Não foi possível conectar.');
      })
      .finally(() => {
        setPairing(false);
      });
  }, [initialPairCode, onConsumedInitialPairCode, onNotify]);

  // Close context menu on outside click / Escape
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

  // Clean up media player object URL on unmount
  useEffect(() => {
    return () => {
      if (mediaBlobUrlRef.current) {
        URL.revokeObjectURL(mediaBlobUrlRef.current);
        mediaBlobUrlRef.current = null;
      }
    };
  }, []);

  const loadDirectory = useCallback(async () => {
    if (!selectedPeer || !selectedShare || !selectedPeer.online) return;
    setLoadingEntries(true);
    setEntriesError(null);
    setSearchTruncated(false);
    try {
      const res = await webHdClient.listDirectory(
        selectedPeer.hostId,
        selectedShare.id,
        currentPath
      );
      setEntries(res.entries);
    } catch (err) {
      setEntriesError(err instanceof Error ? err.message : 'Falha ao listar pasta.');
    } finally {
      setLoadingEntries(false);
    }
  }, [selectedPeer, selectedShare, currentPath]);

  useEffect(() => {
    if (deepSearchMode) return;
    void loadDirectory();
  }, [loadDirectory, deepSearchMode]);

  const handleDeepSearch = async (query: string) => {
    if (!selectedPeer || !selectedShare) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setDeepSearchMode(false);
      return;
    }
    setDeepSearchMode(true);
    setLoadingEntries(true);
    setEntriesError(null);
    try {
      const res = await webHdClient.searchShare(selectedPeer.hostId, selectedShare.id, trimmed);
      setEntries(res.entries);
      setSearchTruncated(res.truncated);
    } catch (err) {
      setEntriesError(err instanceof Error ? err.message : 'Falha na busca remota.');
    } finally {
      setLoadingEntries(false);
    }
  };

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairing(true);
    setPairError(null);
    try {
      const peer = await webHdClient.pair(pairCodeInput);
      setSelectedHostId(peer.hostId);
      setSelectedShareId(peer.shares[0]?.id ?? null);
      setCurrentPath('');
      setDeepSearchMode(false);
      setFilterText('');
      setConnectOpen(false);
      setPairCodeInput('');
      onNotify({
        type: 'success',
        title: `Conectado a ${peer.computerName}`,
        description: `${peer.shares.length} pasta(s) pronta(s) para acesso.`,
      });
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Não foi possível conectar.');
    } finally {
      setPairing(false);
    }
  };

  const getRelPath = (item: WebHdRawEntry): string => {
    if (item.path) return item.path;
    return currentPath ? `${currentPath}/${item.name}` : item.name;
  };

  const buildLocalEntry = (item: WebHdRawEntry, relPath: string): LocalEntry => {
    if (!selectedPeer || !selectedShare) {
      throw new Error('Nenhum computador selecionado.');
    }
    return materializeWebHdFileAsLocalEntry({
      hostId: selectedPeer.hostId,
      shareId: selectedShare.id,
      relPath,
      name: item.name,
      size: item.size,
      lastModified: item.lastModified,
      writable: selectedShare.writable,
    });
  };

  const closeMediaPlayer = () => {
    if (mediaBlobUrlRef.current) {
      URL.revokeObjectURL(mediaBlobUrlRef.current);
      mediaBlobUrlRef.current = null;
    }
    setMediaPlayer(null);
  };

  const handleOpenMediaModal = async (item: WebHdRawEntry, relPath: string) => {
    if (!selectedPeer || !selectedShare) return;
    const ext = getExtension(item.name);
    const kind: 'video' | 'audio' | 'image' = isVideoExtension(ext)
      ? 'video'
      : isAudioExtension(ext)
        ? 'audio'
        : 'image';
    if (mediaBlobUrlRef.current) {
      URL.revokeObjectURL(mediaBlobUrlRef.current);
      mediaBlobUrlRef.current = null;
    }
    setMediaPlayer({
      kind,
      name: item.name,
      size: item.size,
      url: null,
      loading: true,
      progress: 0,
      error: null,
    });
    try {
      const blob = await webHdClient.readFile(
        selectedPeer.hostId,
        selectedShare.id,
        relPath,
        (loaded, total) => {
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
          setMediaPlayer((prev) => (prev ? { ...prev, progress: pct } : null));
        }
      );
      const url = URL.createObjectURL(blob);
      mediaBlobUrlRef.current = url;
      setMediaPlayer((prev) => (prev ? { ...prev, url, loading: false, progress: 100 } : null));
    } catch (err) {
      setMediaPlayer((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : 'Falha ao carregar mídia.',
            }
          : null
      );
    }
  };

  const handleOpenItem = (item: WebHdRawEntry) => {
    const relPath = getRelPath(item);
    if (item.kind === 'directory') {
      setDeepSearchMode(false);
      setFilterText('');
      setCurrentPath(relPath);
      return;
    }
    const ext = getExtension(item.name);
    if (isImageExtension(ext) && onOpenPhotoGallery && selectedPeer && selectedShare) {
      const imgEntries = visibleEntries
        .filter((e) => e.kind === 'file' && isImageExtension(getExtension(e.name)))
        .map((e) => buildLocalEntry(e, getRelPath(e)));
      const target = buildLocalEntry(item, relPath);
      onOpenPhotoGallery(imgEntries.length > 0 ? imgEntries : [target], target.path);
      return;
    }
    if (isVideoExtension(ext) || isAudioExtension(ext)) {
      void handleOpenMediaModal(item, relPath);
      return;
    }
    onOpenEntryInStudio(buildLocalEntry(item, relPath));
  };

  const handleDownloadFile = async (item: WebHdRawEntry, relPath: string) => {
    if (!selectedPeer || !selectedShare) return;
    setBusyDownloadName(item.name);
    try {
      const blob = await webHdClient.readFile(selectedPeer.hostId, selectedShare.id, relPath);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao baixar arquivo',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setBusyDownloadName(null);
    }
  };

  const handleSaveToLocal = async (item: WebHdRawEntry, relPath: string) => {
    if (!selectedPeer || !selectedShare || !onSaveBlobToLocalHd) return;
    setBusyDownloadName(item.name);
    try {
      const blob = await webHdClient.readFile(selectedPeer.hostId, selectedShare.id, relPath);
      await onSaveBlobToLocalHd(blob, item.name);
      onNotify({
        type: 'success',
        title: `"${item.name}" salvo no HD local`,
        description: localRootName ? `Copiado para ${localRootName}.` : undefined,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Não foi possível salvar no HD local',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setBusyDownloadName(null);
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (!selectedPeer || !selectedShare || !selectedShare.writable) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    try {
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        const destPath = currentPath ? `${currentPath}/${f.name}` : f.name;
        setUploadProgress({
          fileName: f.name,
          index: i + 1,
          totalFiles: files.length,
          percent: 0,
        });
        await webHdClient.uploadFile(
          selectedPeer.hostId,
          selectedShare.id,
          destPath,
          f,
          (loaded, total) => {
            const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 100;
            setUploadProgress({
              fileName: f.name,
              index: i + 1,
              totalFiles: files.length,
              percent: pct,
            });
          }
        );
      }
      onNotify({
        type: 'success',
        title:
          files.length === 1
            ? `"${files[0].name}" enviado para ${selectedPeer.computerName}`
            : `${files.length} arquivos enviados para ${selectedPeer.computerName}`,
      });
      await loadDirectory();
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha no envio',
        description: err instanceof Error ? err.message : 'Erro ao enviar arquivo.',
      });
    } finally {
      setUploadProgress(null);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeer || !selectedShare || !newFolderName.trim()) return;
    setMutating(true);
    try {
      const rel = currentPath
        ? `${currentPath}/${newFolderName.trim()}`
        : newFolderName.trim();
      await webHdClient.createFolder(selectedPeer.hostId, selectedShare.id, rel);
      setNewFolderOpen(false);
      setNewFolderName('');
      onNotify({ type: 'success', title: 'Pasta criada no HD remoto' });
      await loadDirectory();
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Não foi possível criar a pasta',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setMutating(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeer || !selectedShare || !renameTarget || !renameValue.trim()) return;
    setMutating(true);
    try {
      await webHdClient.renameItem(
        selectedPeer.hostId,
        selectedShare.id,
        renameTarget.relPath,
        renameValue.trim()
      );
      setRenameTarget(null);
      setRenameValue('');
      onNotify({ type: 'success', title: 'Renomeado no HD remoto' });
      await loadDirectory();
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao renomear',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedPeer || !selectedShare || !deleteTarget) return;
    setMutating(true);
    try {
      await webHdClient.deleteItem(selectedPeer.hostId, selectedShare.id, deleteTarget.relPath);
      setDeleteTarget(null);
      onNotify({ type: 'success', title: 'Excluído do HD remoto' });
      await loadDirectory();
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao excluir',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setMutating(false);
    }
  };

  const visibleEntries = useMemo(() => {
    if (deepSearchMode || !filterText.trim()) return entries;
    const q = filterText.trim().toLowerCase();
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, filterText, deepSearchMode]);

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const handleDragOver = (e: DragEvent) => {
    if (!selectedShare?.writable) return;
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsDraggingFiles(true);
    }
  };

  const handleDrop = (e: DragEvent) => {
    setIsDraggingFiles(false);
    if (!selectedShare?.writable) return;
    if (e.dataTransfer.files?.length) {
      e.preventDefault();
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const openContextMenu = (e: ReactMouseEvent, item: WebHdRawEntry, relPath: string) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = clampMenu(e.clientX, e.clientY);
    setContextMenu({ x: pos.left, y: pos.top, item, relPath });
  };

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
            Solte para enviar para {selectedPeer?.computerName} / {selectedShare.name}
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
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
            <span>HD na Rede (Web)</span>
            {host.enabled && host.pairCode && (
              <button
                type="button"
                onClick={onOpenShareThisPc}
                className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium hover:underline"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>
                  Compartilhando · Código {host.pairCode}
                  {host.clients.length > 0 ? ` (${host.clients.length})` : ''}
                </span>
              </button>
            )}
          </div>
          <h1 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            HD na Rede
          </h1>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {modeSwitcher}
          {onOpenShareThisPc && (
            <button
              type="button"
              onClick={onOpenShareThisPc}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                host.enabled
                  ? 'border-emerald-500/40 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1]'
              }`}
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span>{host.enabled ? 'Gerenciar compartilhamento' : 'Compartilhar HD deste PC'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setPairError(null);
              setConnectOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ld-btn-primary whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Conectar PC</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {peers.length === 0 ? (
        <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-10">
          <div className="max-w-2xl mx-auto rounded-2xl border ld-card-surface p-7 sm:p-8 space-y-6">
            <div className="w-11 h-11 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                Compartilhe e acesse HDs entre computadores direto pelo site
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Conecte dois computadores usando apenas o navegador: escolha pastas do HD em um PC para gerar um código de 8 caracteres e digite o código no outro PC para navegar, buscar, ver fotos, enviar arquivos e editar documentos salvando direto no HD remoto.
              </p>
            </div>

            {host.enabled && host.pairCode && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    Este PC está compartilhando {host.shares.length} pasta(s) agora
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold tracking-widest text-slate-900 dark:text-white">
                    {host.pairCode}
                  </p>
                </div>
                {onOpenShareThisPc && (
                  <button
                    type="button"
                    onClick={onOpenShareThisPc}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 shrink-0"
                  >
                    Ver QR / gerenciar
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setPairError(null);
                  setConnectOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl ld-btn-primary whitespace-nowrap"
              >
                <Laptop className="w-4 h-4 shrink-0" />
                <span>Conectar a outro PC (código)</span>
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

            <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.08] text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Como usar em 2 passos:</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>No PC que tem o HD, clique em <strong>Compartilhar HD deste PC</strong>, selecione a pasta e ative a chave para gerar o código.</li>
                <li>No outro PC (ou outra aba), clique em <strong>Conectar a outro PC</strong> e informe o código de 8 caracteres.</li>
              </ol>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Connected PCs bar */}
          <div className="px-5 sm:px-7 py-2.5 border-b border-slate-200/60 dark:border-white/[0.06] flex items-center gap-2 overflow-x-auto shrink-0">
            {peers.map((peer) => {
              const active = peer.hostId === selectedPeer?.hostId;
              return (
                <div
                  key={peer.hostId}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors shrink-0 ${
                    active
                      ? 'border-blue-500/40 bg-blue-50/80 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                      : 'border-slate-200/80 dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.07]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedHostId(peer.hostId);
                      setSelectedShareId(peer.shares[0]?.id ?? null);
                      setCurrentPath('');
                      setDeepSearchMode(false);
                      setFilterText('');
                    }}
                    className="inline-flex items-center gap-2 font-medium"
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        peer.online
                          ? 'bg-emerald-500'
                          : peer.reconnecting
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-slate-400'
                      }`}
                    />
                    <Laptop className="w-3.5 h-3.5 shrink-0" />
                    <span className="max-w-[180px] truncate">{peer.computerName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => webHdClient.removePeer(peer.hostId)}
                    title="Desconectar este PC"
                    aria-label={`Desconectar ${peer.computerName}`}
                    className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Share tabs + toolbar */}
          {selectedPeer && (
            <div className="px-5 sm:px-7 py-3 border-b border-slate-200/60 dark:border-white/[0.06] flex flex-col gap-2.5 shrink-0">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
                  {selectedPeer.shares.length === 0 ? (
                    <span className="text-xs text-slate-500">Nenhuma pasta liberada neste PC.</span>
                  ) : (
                    selectedPeer.shares.map((share) => {
                      const active = share.id === selectedShare?.id;
                      return (
                        <button
                          key={share.id}
                          type="button"
                          onClick={() => {
                            setSelectedShareId(share.id);
                            setCurrentPath('');
                            setDeepSearchMode(false);
                            setFilterText('');
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'bg-slate-100/80 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/[0.1]'
                          }`}
                        >
                          <HardDrive className="w-3.5 h-3.5 shrink-0" />
                          <span>{share.name}</span>
                          {!share.writable && (
                            <span className="text-[10px] opacity-70">(só leitura)</span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {selectedShare?.writable && selectedPeer.online && (
                    <>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Enviar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewFolderName('');
                          setNewFolderOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1]"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Nova pasta</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadDirectory()}
                    title="Atualizar pasta"
                    className="p-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/[0.1]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingEntries ? 'animate-spin' : ''}`} />
                  </button>
                  <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-white/[0.1] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="Visualização em lista"
                      className={`p-1.5 ${
                        viewMode === 'list'
                          ? 'bg-blue-600 text-white'
                          : 'bg-white/75 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Visualização em grade"
                      className={`p-1.5 ${
                        viewMode === 'grid'
                          ? 'bg-blue-600 text-white'
                          : 'bg-white/75 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Breadcrumbs + Search */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 overflow-x-auto min-w-0">
                  {currentPath && !deepSearchMode && (
                    <button
                      type="button"
                      onClick={() => {
                        const parts = currentPath.split('/').filter(Boolean);
                        parts.pop();
                        setCurrentPath(parts.join('/'));
                      }}
                      className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-white/[0.08] shrink-0"
                      title="Voltar pasta acima"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDeepSearchMode(false);
                      setFilterText('');
                      setCurrentPath('');
                    }}
                    className="font-medium hover:text-blue-600 dark:hover:text-blue-400 shrink-0"
                  >
                    {selectedShare?.name || 'Raiz'}
                  </button>
                  {!deepSearchMode &&
                    breadcrumbs.map((bc) => (
                      <span key={bc.path} className="inline-flex items-center gap-1 shrink-0">
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        <button
                          type="button"
                          onClick={() => setCurrentPath(bc.path)}
                          className="hover:text-blue-600 dark:hover:text-blue-400 truncate max-w-[160px]"
                        >
                          {bc.label}
                        </button>
                      </span>
                    ))}
                  {deepSearchMode && (
                    <span className="inline-flex items-center gap-1.5 ml-2 text-blue-600 dark:text-blue-400 font-medium">
                      <span>Busca em todo o HD: “{filterText}”</span>
                      <button
                        type="button"
                        onClick={() => {
                          setDeepSearchMode(false);
                          setFilterText('');
                        }}
                        className="p-0.5 rounded hover:bg-blue-100 dark:hover:bg-blue-950/60"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleDeepSearch(filterText);
                  }}
                  className="flex items-center gap-1.5 shrink-0"
                >
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={filterText}
                      onChange={(e) => {
                        setFilterText(e.target.value);
                        if (!e.target.value.trim() && deepSearchMode) {
                          setDeepSearchMode(false);
                        }
                      }}
                      placeholder="Filtrar ou Enter p/ buscar no HD..."
                      className="pl-8 pr-3 py-1.5 w-56 sm:w-64 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.04] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                  {filterText.trim() && (
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white/75 dark:bg-white/[0.05] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-white/[0.1]"
                    >
                      Buscar no HD
                    </button>
                  )}
                </form>
              </div>
            </div>
          )}

          {/* Upload / Download Progress Banner */}
          {(uploadProgress || busyDownloadName) && (
            <div className="px-5 sm:px-7 py-2 bg-blue-50/90 dark:bg-blue-950/40 border-b border-blue-200/60 dark:border-blue-800/40 flex items-center gap-3 text-xs text-blue-800 dark:text-blue-200 shrink-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              {uploadProgress ? (
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      Enviando ({uploadProgress.index}/{uploadProgress.totalFiles}): {uploadProgress.fileName}
                    </span>
                    <span className="tabular-nums shrink-0">{uploadProgress.percent}%</span>
                  </div>
                  <div className="mt-1 h-1 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all"
                      style={{ width: `${uploadProgress.percent}%` }}
                    />
                  </div>
                </div>
              ) : (
                <span className="truncate">Transferindo “{busyDownloadName}”...</span>
              )}
            </div>
          )}

          {/* Offline / Error Banner */}
          {selectedPeer && (!selectedPeer.online || entriesError) && (
            <div className="mx-5 sm:mx-7 mt-4 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
              <span>{entriesError || selectedPeer.error || 'O outro computador está offline.'}</span>
              <button
                type="button"
                onClick={() => void loadDirectory()}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-medium shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {/* File Listing */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-4">
            {loadingEntries && entries.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span>Carregando arquivos de {selectedPeer?.computerName}...</span>
              </div>
            ) : visibleEntries.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
                {deepSearchMode
                  ? 'Nenhum arquivo encontrado com esse termo.'
                  : 'Esta pasta está vazia.'}
              </div>
            ) : viewMode === 'list' ? (
              <div className="rounded-xl border border-slate-200/75 dark:border-white/[0.08] overflow-hidden bg-white/70 dark:bg-white/[0.02]">
                {searchTruncated && (
                  <div className="px-4 py-2 text-[11px] bg-slate-50 dark:bg-white/[0.03] text-slate-500 border-b border-slate-200/60 dark:border-white/[0.06]">
                    Mostrando os primeiros resultados encontrados. Refine a busca para mais precisão.
                  </div>
                )}
                <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                  {visibleEntries.map((item) => {
                    const relPath = getRelPath(item);
                    const ext = item.kind === 'file' ? getExtension(item.name) : '';
                    return (
                      <div
                        key={relPath}
                        onDoubleClick={() => handleOpenItem(item)}
                        onContextMenu={(e) => openContextMenu(e, item, relPath)}
                        className="group flex items-center gap-3 px-4 py-2.5 hover:bg-blue-50/50 dark:hover:bg-white/[0.04] cursor-pointer transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenItem(item)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          {item.kind === 'directory' ? (
                            <Folder className="w-5 h-5 text-blue-500 shrink-0" />
                          ) : (
                            <FileTypeIcon
                              category={
                                isImageExtension(ext) || isVideoExtension(ext) || isAudioExtension(ext)
                                  ? 'media'
                                  : 'other'
                              }
                              extension={ext}
                              className="w-5 h-5 shrink-0"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </p>
                            {deepSearchMode && item.path && (
                              <p className="text-[11px] text-slate-400 truncate">{item.path}</p>
                            )}
                          </div>
                        </button>
                        <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0 w-24 text-right">
                          {item.kind === 'file' ? formatBytes(item.size) : 'Pasta'}
                        </span>
                        <span className="hidden md:inline text-xs text-slate-400 tabular-nums shrink-0 w-32 text-right">
                          {item.lastModified ? formatDate(item.lastModified) : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => openContextMenu(e, item, relPath)}
                          aria-label={`Mais ações para ${item.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-white/[0.08]"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                {visibleEntries.map((item) => {
                  const relPath = getRelPath(item);
                  const ext = item.kind === 'file' ? getExtension(item.name) : '';
                  const isImg = item.kind === 'file' && isImageExtension(ext);
                  return (
                    <div
                      key={relPath}
                      onClick={() => handleOpenItem(item)}
                      onContextMenu={(e) => openContextMenu(e, item, relPath)}
                      className="group relative rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/75 dark:bg-white/[0.03] hover:border-blue-400/60 hover:shadow-sm overflow-hidden cursor-pointer transition-all flex flex-col"
                    >
                      <div className="aspect-[4/3] bg-slate-100/70 dark:bg-slate-800/60 flex items-center justify-center overflow-hidden">
                        {item.kind === 'directory' ? (
                          <Folder className="w-10 h-10 text-blue-500" />
                        ) : isImg && selectedPeer && selectedShare ? (
                          <WebThumbImage
                            hostId={selectedPeer.hostId}
                            shareId={selectedShare.id}
                            relPath={relPath}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <FileTypeIcon
                            category={isVideoExtension(ext) || isAudioExtension(ext) ? 'media' : 'other'}
                            extension={ext}
                            className="w-9 h-9"
                          />
                        )}
                      </div>
                      <div className="px-2.5 py-2 flex items-center justify-between gap-1">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            {item.kind === 'file' ? formatBytes(item.size) : 'Pasta'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => openContextMenu(e, item, relPath)}
                          aria-label={`Mais ações para ${item.name}`}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-[80] w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl py-1.5 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const target = contextMenu;
              setContextMenu(null);
              handleOpenItem(target.item);
            }}
            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {contextMenu.item.kind === 'directory' ? (
              <Folder className="w-3.5 h-3.5 text-blue-500" />
            ) : (
              <ExternalLink className="w-3.5 h-3.5 text-blue-500" />
            )}
            <span>
              {contextMenu.item.kind === 'directory'
                ? 'Abrir pasta'
                : 'Abrir / editar no Studio'}
            </span>
          </button>

          {contextMenu.item.kind === 'file' && onOpenEntrySideBySide && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu;
                setContextMenu(null);
                onOpenEntrySideBySide(buildLocalEntry(target.item, target.relPath));
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Abrir lado a lado</span>
            </button>
          )}

          {contextMenu.item.kind === 'file' &&
            (isVideoExtension(getExtension(contextMenu.item.name)) ||
              isAudioExtension(getExtension(contextMenu.item.name))) && (
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu;
                  setContextMenu(null);
                  void handleOpenMediaModal(target.item, target.relPath);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Reproduzir mídia</span>
              </button>
            )}

          {contextMenu.item.kind === 'file' && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu;
                setContextMenu(null);
                void handleDownloadFile(target.item, target.relPath);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar arquivo</span>
            </button>
          )}

          {contextMenu.item.kind === 'file' && canSaveToLocalHd && onSaveBlobToLocalHd && (
            <button
              type="button"
              onClick={() => {
                const target = contextMenu;
                setContextMenu(null);
                void handleSaveToLocal(target.item, target.relPath);
              }}
              className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Salvar cópia no meu HD</span>
            </button>
          )}

          {selectedShare?.writable && (
            <>
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu;
                  setContextMenu(null);
                  setRenameTarget({ item: target.item, relPath: target.relPath });
                  setRenameValue(target.item.name);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Renomear</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu;
                  setContextMenu(null);
                  setDeleteTarget({ item: target.item, relPath: target.relPath });
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Connect PC Modal */}
      {connectOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/40" onClick={() => setConnectOpen(false)} />
          <form
            onSubmit={handlePairSubmit}
            className="relative w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Conectar a outro PC (Web)
              </h2>
              <button
                type="button"
                onClick={() => setConnectOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              No outro computador, abra <strong>Compartilhar HD deste PC</strong>, ligue o compartilhamento e copie o código de 8 caracteres (ou o link direto).
            </p>
            {pairError && (
              <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {pairError}
              </p>
            )}
            <div>
              <label htmlFor="ld-web-pair-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Código ou link de conexão
              </label>
              <input
                id="ld-web-pair-code"
                type="text"
                autoFocus
                required
                value={pairCodeInput}
                onChange={(e) => setPairCodeInput(e.target.value)}
                placeholder="Ex.: AB34-CD56"
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-wider rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConnectOpen(false)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={pairing || !pairCodeInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium ld-btn-primary disabled:opacity-50"
              >
                {pairing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Conectar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Folder Modal */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/40" onClick={() => setNewFolderOpen(false)} />
          <form
            onSubmit={handleCreateFolder}
            className="relative w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Nova pasta no HD remoto
            </h3>
            <input
              type="text"
              autoFocus
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nome da pasta"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={mutating || !newFolderName.trim()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-50"
              >
                Criar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/40" onClick={() => setRenameTarget(null)} />
          <form
            onSubmit={handleRenameSubmit}
            className="relative w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Renomear no HD remoto
            </h3>
            <input
              type="text"
              autoFocus
              required
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={mutating || !renameValue.trim()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-50"
              >
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/40" onClick={() => setDeleteTarget(null)} />
          <div className="relative w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Excluir do HD remoto?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Tem certeza que deseja excluir permanentemente <strong>{deleteTarget.item.name}</strong> do computador remoto?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Media Player Modal */}
      {mediaPlayer && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/75" onClick={closeMediaPlayer} />
          <div className="relative w-full max-w-3xl rounded-2xl bg-slate-950 border border-white/10 shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 text-white">
              <p className="text-sm font-medium truncate">{mediaPlayer.name}</p>
              <button
                type="button"
                onClick={closeMediaPlayer}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[260px]">
              {mediaPlayer.loading ? (
                <div className="flex flex-col items-center gap-3 text-slate-300 text-xs">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-400" />
                  <span>
                    Carregando do HD remoto... {mediaPlayer.progress > 0 ? `${mediaPlayer.progress}%` : ''}
                  </span>
                </div>
              ) : mediaPlayer.error ? (
                <p className="text-sm text-red-400">{mediaPlayer.error}</p>
              ) : mediaPlayer.url && mediaPlayer.kind === 'video' ? (
                <video
                  src={mediaPlayer.url}
                  controls
                  autoPlay
                  className="max-h-[70vh] w-full rounded-lg bg-black"
                />
              ) : mediaPlayer.url && mediaPlayer.kind === 'audio' ? (
                <audio src={mediaPlayer.url} controls autoPlay className="w-full max-w-md" />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
