import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  FileSystemWriteError,
  getLiveFileLastModified,
  readEntryAsArrayBuffer,
  readEntryFile,
  writeEntryToDisk,
} from '../../services/fileSystem';
import {
  deleteFileSnapshot,
  loadFileSnapshots,
  saveFileSnapshot,
} from '../../services/storage';
import type { FileSnapshot, LocalEntry, PermissionMode } from '../../types/files';
import { formatBytes, formatDate } from '../../utils/fileHelpers';
import type { EditorHandle } from './types';

const DocxEditor = lazy(() =>
  import('./DocxEditor').then((m) => ({ default: m.DocxEditor }))
);
const MediaViewer = lazy(() =>
  import('./MediaViewer').then((m) => ({ default: m.MediaViewer }))
);
const PdfEditor = lazy(() =>
  import('./PdfEditor').then((m) => ({ default: m.PdfEditor }))
);
const SheetEditor = lazy(() =>
  import('./SheetEditor').then((m) => ({ default: m.SheetEditor }))
);
const TextCodeEditor = lazy(() =>
  import('./TextCodeEditor').then((m) => ({ default: m.TextCodeEditor }))
);

interface EditorModalProps {
  entry: LocalEntry;
  siblings?: LocalEntry[];
  onNavigateEntry?: (entry: LocalEntry) => void;
  workspaceKey: string;
  permissionMode: PermissionMode;
  onClose: () => void;
  onSaved: (
    entry: LocalEntry,
    meta: { size: number; lastModified: number }
  ) => void;
  onSaveCompanionFile?: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
    action?: { label: string; onClick: () => void };
  }) => void;
}

interface ServerCapabilities {
  nodeConverters: boolean;
  libreoffice: boolean;
  pandoc: boolean;
  ffmpeg: boolean;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const EDITABLE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export function EditorModal({
  entry,
  siblings,
  onNavigateEntry,
  workspaceKey,
  permissionMode,
  onClose,
  onSaved,
  onSaveCompanionFile,
  onNotify,
}: EditorModalProps) {
  const editorRef = useRef<EditorHandle>(null);
  const lastKnownDiskModifiedRef = useRef<number>(entry.lastModified);
  const pendingNavEntryRef = useRef<LocalEntry | null>(null);
  const convertMenuRef = useRef<HTMLDivElement>(null);

  const [editorMountKey, setEditorMountKey] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [writeErrorBanner, setWriteErrorBanner] = useState<string | null>(null);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);

  // Server converter state
  const [serverCaps, setServerCaps] = useState<ServerCapabilities | null>(null);
  const [showConvertMenu, setShowConvertMenu] = useState(false);
  const [convertingFormat, setConvertingFormat] = useState<string | null>(null);

  // External conflict protection + optional auto-save
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(false);
  const [externalConflict, setExternalConflict] = useState<{
    diskLastModified: number;
    pendingPayload: Blob | Uint8Array | string;
  } | null>(null);

  // Local version snapshots
  const [snapshots, setSnapshots] = useState<FileSnapshot[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Reset per-file transient UI states when switching entries via carousel
  useEffect(() => {
    setIsDirty(false);
    setEditorError(null);
    setWriteErrorBanner(null);
    setExternalConflict(null);
    setShowUnsavedConfirm(false);
    setShowConvertMenu(false);
    pendingNavEntryRef.current = null;
  }, [entry.path]);

  // Query backend converter capabilities once
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerCapabilities | null) => {
        if (!cancelled && data) setServerCaps(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Close convert dropdown on outside click
  useEffect(() => {
    if (!showConvertMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        convertMenuRef.current &&
        !convertMenuRef.current.contains(e.target as Node)
      ) {
        setShowConvertMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showConvertMenu]);

  const currentSiblingIndex = useMemo(
    () => (siblings ? siblings.findIndex((s) => s.path === entry.path) : -1),
    [siblings, entry.path]
  );
  const hasCarousel = Boolean(
    siblings && siblings.length > 1 && currentSiblingIndex >= 0 && onNavigateEntry
  );

  const availableConversions = useMemo(() => {
    const ext = entry.extension.toLowerCase();
    const list: { ext: string; label: string }[] = [];

    if (ext === 'md' || ext === 'markdown') {
      list.push({ ext: 'html', label: 'HTML (.html)' });
    } else if (ext === 'html' || ext === 'htm') {
      list.push({ ext: 'md', label: 'Markdown (.md)' });
    } else if (ext === 'csv') {
      list.push({ ext: 'json', label: 'JSON (.json)' });
    } else if (ext === 'json') {
      list.push({ ext: 'csv', label: 'CSV (.csv)' });
    }

    if (
      serverCaps &&
      (serverCaps.libreoffice || serverCaps.pandoc) &&
      ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'ppt', 'odp', 'txt', 'html'].includes(ext)
    ) {
      if (serverCaps.libreoffice && ext !== 'pdf') {
        list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
      }
      if ((serverCaps.libreoffice || serverCaps.pandoc) && ext !== 'docx' && ['doc', 'odt', 'rtf', 'html', 'txt'].includes(ext)) {
        list.push({ ext: 'docx', label: 'Word (.docx)' });
      }
      if ((serverCaps.libreoffice || serverCaps.pandoc) && ext !== 'html') {
        list.push({ ext: 'html', label: 'HTML (.html)' });
      }
      if ((serverCaps.libreoffice || serverCaps.pandoc) && ext !== 'txt') {
        list.push({ ext: 'txt', label: 'Texto (.txt)' });
      }
    }

    if (
      serverCaps?.ffmpeg &&
      ['mp4', 'webm', 'mov', 'avi', 'mkv', 'mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext)
    ) {
      const mediaTargets = ['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(ext)
        ? ['mp4', 'webm', 'mp3', 'wav']
        : ['mp3', 'wav'];
      for (const t of mediaTargets) {
        if (t !== ext) {
          list.push({ ext: t, label: `${t.toUpperCase()} (.${t})` });
        }
      }
    }

    const seen = new Set<string>();
    return list.filter((item) => {
      if (seen.has(item.ext)) return false;
      seen.add(item.ext);
      return true;
    });
  }, [entry.extension, serverCaps]);

  const isRasterImageEditable =
    entry.editorKind === 'media' &&
    EDITABLE_IMAGE_EXTS.has(entry.extension.toLowerCase());

  const isEditable =
    entry.editorKind === 'docx' ||
    entry.editorKind === 'spreadsheet' ||
    entry.editorKind === 'pdf' ||
    entry.editorKind === 'text' ||
    isRasterImageEditable;

  const canWriteDirect =
    isEditable &&
    permissionMode !== 'fallback' &&
    Boolean(entry.handle && entry.handle.kind === 'file');

  // Capture live disk timestamp when opening or reloading
  useEffect(() => {
    let cancelled = false;
    void getLiveFileLastModified(entry).then((ts) => {
      if (!cancelled && ts !== null) {
        lastKnownDiskModifiedRef.current = ts;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [entry, editorMountKey]);

  const refreshSnapshots = useCallback(async () => {
    const list = await loadFileSnapshots(workspaceKey, entry.path);
    setSnapshots(list);
  }, [entry.path, workspaceKey]);

  useEffect(() => {
    void refreshSnapshots();
  }, [refreshSnapshots]);

  const handleDownloadCopy = useCallback(async () => {
    try {
      if (isEditable && editorRef.current) {
        const payload = await editorRef.current.getPayload();
        downloadBlobAsFile(payload, entry.name, entry.mimeType);
      } else {
        const file = await readEntryFile(entry);
        downloadBlobAsFile(file, entry.name, file.type);
      }
      onNotify({
        type: 'info',
        title: 'Cópia baixada com sucesso',
        description: `Arquivo "${entry.name}" exportado para sua pasta de downloads.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao exportar cópia',
        description: err instanceof Error ? err.message : 'Erro inesperado.',
      });
    }
  }, [entry, isEditable, onNotify]);

  const commitWriteToDisk = useCallback(
    async (payload: Blob | Uint8Array | string, silentToast = false) => {
      try {
        const previousBytes = await readEntryAsArrayBuffer(entry);
        await saveFileSnapshot(
          workspaceKey,
          entry.path,
          entry.name,
          entry.mimeType,
          previousBytes
        );
      } catch {
        // Do not block saving if snapshot fails
      }

      try {
        const updatedMeta = await writeEntryToDisk(entry, payload);
        lastKnownDiskModifiedRef.current = updatedMeta.lastModified;
        setExternalConflict(null);
        setIsDirty(false);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2000);
        onSaved(entry, updatedMeta);
        void refreshSnapshots();
        if (!silentToast) {
          onNotify({
            type: 'success',
            title: 'Salvo diretamente no HD local',
            description: `${entry.name} atualizado (${formatBytes(updatedMeta.size)}) · Versão anterior salva no histórico.`,
          });
        }
      } catch (err) {
        const message =
          err instanceof FileSystemWriteError || err instanceof Error
            ? err.message
            : 'Erro de permissão ou bloqueio ao gravar no disco.';
        setWriteErrorBanner(message);
        onNotify({
          type: 'error',
          title: 'Não foi possível gravar no HD local',
          description: message,
          action: {
            label: 'Baixar cópia de segurança',
            onClick: () =>
              downloadBlobAsFile(payload, entry.name, entry.mimeType),
          },
        });
      } finally {
        setIsSaving(false);
      }
    },
    [entry, onNotify, onSaved, refreshSnapshots, workspaceKey]
  );

  const handleSaveToDisk = useCallback(
    async (opts?: { forceOverwrite?: boolean; silentToast?: boolean }) => {
      if (!isEditable || !editorRef.current || isSaving) return;
      setIsSaving(true);
      setWriteErrorBanner(null);

      let payload: Blob | Uint8Array | string;
      try {
        payload = await editorRef.current.getPayload();
      } catch (err) {
        setIsSaving(false);
        onNotify({
          type: 'error',
          title: 'Erro ao preparar o arquivo para gravação',
          description:
            err instanceof Error ? err.message : 'Falha de serialização.',
        });
        return;
      }

      if (!canWriteDirect) {
        downloadBlobAsFile(payload, entry.name, entry.mimeType);
        setIsSaving(false);
        setIsDirty(false);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2000);
        onNotify({
          type: 'info',
          title: 'Cópia atualizada baixada',
          description:
            'No modo fallback, as alterações são exportadas via download do navegador.',
        });
        return;
      }

      // Check for external modifications on disk before overwriting
      if (!opts?.forceOverwrite) {
        const liveDiskMod = await getLiveFileLastModified(entry);
        if (
          liveDiskMod !== null &&
          lastKnownDiskModifiedRef.current > 0 &&
          liveDiskMod > lastKnownDiskModifiedRef.current + 500
        ) {
          setIsSaving(false);
          setExternalConflict({
            diskLastModified: liveDiskMod,
            pendingPayload: payload,
          });
          return;
        }
      }

      await commitWriteToDisk(payload, Boolean(opts?.silentToast));
    },
    [canWriteDirect, commitWriteToDisk, entry, isEditable, isSaving, onNotify]
  );

  // Optional debounced auto-save (4 seconds after last change)
  useEffect(() => {
    if (
      !autoSaveEnabled ||
      !canWriteDirect ||
      !isDirty ||
      isSaving ||
      externalConflict ||
      editorError
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSaveToDisk({ silentToast: true });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [
    autoSaveEnabled,
    canWriteDirect,
    editorError,
    externalConflict,
    handleSaveToDisk,
    isDirty,
    isSaving,
  ]);

  const handleRestoreSnapshot = async (snap: FileSnapshot) => {
    if (!canWriteDirect) {
      downloadBlobAsFile(snap.data, snap.fileName, snap.mimeType);
      return;
    }
    setRestoringId(snap.id);
    try {
      const currentBytes = await readEntryAsArrayBuffer(entry);
      await saveFileSnapshot(
        workspaceKey,
        entry.path,
        entry.name,
        entry.mimeType,
        currentBytes
      );

      const updatedMeta = await writeEntryToDisk(
        entry,
        new Uint8Array(snap.data)
      );
      lastKnownDiskModifiedRef.current = updatedMeta.lastModified;
      onSaved(entry, updatedMeta);
      setIsDirty(false);
      setEditorMountKey((k) => k + 1);
      await refreshSnapshots();
      onNotify({
        type: 'success',
        title: 'Versão anterior restaurada no HD',
        description: `Conteúdo de ${formatDate(snap.savedAt)} gravado em "${entry.name}".`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao restaurar versão',
        description: err instanceof Error ? err.message : 'Erro de gravação.',
      });
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteSnapshot = async (snapId: string) => {
    await deleteFileSnapshot(snapId);
    await refreshSnapshots();
  };

  const handleServerConvert = useCallback(
    async (targetFormat: string) => {
      setShowConvertMenu(false);
      setConvertingFormat(targetFormat);
      try {
        let rawBytes: Uint8Array;
        if (isEditable && isDirty && editorRef.current) {
          const payload = await editorRef.current.getPayload();
          if (typeof payload === 'string') {
            rawBytes = new TextEncoder().encode(payload);
          } else if (payload instanceof Blob) {
            rawBytes = new Uint8Array(await payload.arrayBuffer());
          } else {
            rawBytes = payload;
          }
        } else {
          const ab = await readEntryAsArrayBuffer(entry);
          rawBytes = new Uint8Array(ab);
        }

        if (rawBytes.byteLength > 50 * 1024 * 1024) {
          throw new Error('Arquivo excede o limite de 50 MB para conversão no servidor.');
        }

        const response = await fetch('/api/convert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: entry.name,
            contentBase64: bytesToBase64(rawBytes),
            targetFormat,
          }),
        });
        const data = (await response.json()) as {
          fileName?: string;
          mimeType?: string;
          contentBase64?: string;
          error?: string;
        };
        if (!response.ok || !data.contentBase64 || !data.fileName) {
          throw new Error(data.error || `Erro HTTP ${response.status} na conversão.`);
        }

        const outBytes = base64ToUint8Array(data.contentBase64);
        const outMime = data.mimeType || 'application/octet-stream';

        if (onSaveCompanionFile) {
          await onSaveCompanionFile(data.fileName, outBytes, outMime);
          onNotify({
            type: 'success',
            title: 'Conversão concluída',
            description: `Arquivo "${data.fileName}" salvo na pasta atual.`,
          });
        } else {
          downloadBlobAsFile(outBytes, data.fileName, outMime);
          onNotify({
            type: 'info',
            title: 'Conversão concluída',
            description: `Arquivo "${data.fileName}" baixado no navegador.`,
          });
        }
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Falha ao converter arquivo',
          description: err instanceof Error ? err.message : 'Erro na conversão.',
        });
      } finally {
        setConvertingFormat(null);
      }
    },
    [entry, isDirty, isEditable, onNotify, onSaveCompanionFile]
  );

  const requestClose = useCallback(() => {
    pendingNavEntryRef.current = null;
    if (isDirty) {
      setShowUnsavedConfirm(true);
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  const requestNavigateSibling = useCallback(
    (direction: -1 | 1) => {
      if (!siblings || currentSiblingIndex < 0 || !onNavigateEntry) return;
      const nextIdx =
        (currentSiblingIndex + direction + siblings.length) % siblings.length;
      const target = siblings[nextIdx];
      if (!target || target.path === entry.path) return;
      if (isDirty) {
        pendingNavEntryRef.current = target;
        setShowUnsavedConfirm(true);
        return;
      }
      onNavigateEntry(target);
    },
    [currentSiblingIndex, entry.path, isDirty, onNavigateEntry, siblings]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isEditable) {
          void handleSaveToDisk();
        }
      } else if (e.altKey && e.key === 'ArrowLeft' && hasCarousel) {
        e.preventDefault();
        requestNavigateSibling(-1);
      } else if (e.altKey && e.key === 'ArrowRight' && hasCarousel) {
        e.preventDefault();
        requestNavigateSibling(1);
      } else if (e.key === 'Escape') {
        if (externalConflict) {
          setExternalConflict(null);
        } else if (showUnsavedConfirm) {
          pendingNavEntryRef.current = null;
          setShowUnsavedConfirm(false);
        } else if (showConvertMenu) {
          setShowConvertMenu(false);
        } else if (showHistory) {
          setShowHistory(false);
        } else {
          requestClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    externalConflict,
    handleSaveToDisk,
    hasCarousel,
    isEditable,
    requestClose,
    requestNavigateSibling,
    showConvertMenu,
    showHistory,
    showUnsavedConfirm,
  ]);

  const renderIcon = () => {
    switch (entry.editorKind) {
      case 'docx':
        return (
          <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
      case 'spreadsheet':
        return (
          <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        );
      case 'pdf':
        return (
          <FileText className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" />
        );
      case 'media':
        return (
          <ImageIcon className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
        );
      default:
        return (
          <FileCode2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
        );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label={`Editor de ${entry.name}`}
    >
      {/* Top editor header */}
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {renderIcon()}
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {entry.name}
              </h2>
              {isDirty && (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                  · Alterações não salvas
                </span>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="truncate max-w-[340px]">{entry.path}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(entry.size)}</span>
              {entry.lastModified > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatDate(entry.lastModified)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasCarousel && siblings && (
            <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-0.5">
              <button
                type="button"
                onClick={() => requestNavigateSibling(-1)}
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                title="Arquivo anterior (Alt+Seta Esquerda)"
                aria-label="Arquivo anterior"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {currentSiblingIndex + 1}/{siblings.length}
              </span>
              <button
                type="button"
                onClick={() => requestNavigateSibling(1)}
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                title="Próximo arquivo (Alt+Seta Direita)"
                aria-label="Próximo arquivo"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {availableConversions.length > 0 && (
            <div ref={convertMenuRef} className="relative">
              <button
                type="button"
                disabled={convertingFormat !== null}
                onClick={() => setShowConvertMenu((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  showConvertMenu
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
                title="Converter formato no servidor local"
              >
                {convertingFormat ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline">
                  {convertingFormat
                    ? `Convertendo .${convertingFormat}...`
                    : 'Converter'}
                </span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
              {showConvertMenu && (
                <div className="absolute right-0 mt-1.5 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    Converter no servidor para
                  </div>
                  {availableConversions.map((conv) => (
                    <button
                      key={conv.ext}
                      type="button"
                      onClick={() => void handleServerConvert(conv.ext)}
                      className="w-full text-left px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>{conv.label}</span>
                      <span className="font-mono text-[10px] uppercase text-slate-400">
                        .{conv.ext}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {canWriteDirect && (
            <label
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Salva automaticamente no HD após 4 segundos sem digitar"
            >
              <input
                type="checkbox"
                checked={autoSaveEnabled}
                onChange={(e) => setAutoSaveEnabled(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-blue-600"
              />
              <span>Auto-salvar</span>
            </label>
          )}

          {isEditable && (
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showHistory
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title="Histórico local de versões (snapshots salvos antes de cada gravação)"
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Histórico</span>
              {snapshots.length > 0 && (
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  ({snapshots.length})
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            title="Baixar cópia local"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Salvar cópia</span>
          </button>

          {isEditable && (
            <button
              type="button"
              onClick={() => void handleSaveToDisk()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
              title="Salvar alterações (Ctrl+S)"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : justSaved ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {isSaving
                  ? 'Salvando...'
                  : justSaved
                    ? 'Salvo'
                    : canWriteDirect
                      ? 'Salvar no HD'
                      : 'Exportar alterado'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={requestClose}
            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Fechar (Esc)"
            aria-label="Fechar editor"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Write error recovery banner */}
      {writeErrorBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{writeErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={handleDownloadCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-medium whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar cópia de segurança
          </button>
        </div>
      )}

      {/* Editor content area + optional Version History drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
          {editorError ? (
            <div className="flex flex-col items-center justify-center h-full p-8 text-center">
              <AlertTriangle className="w-10 h-10 text-red-500 mb-3" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Não foi possível abrir este arquivo
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mt-1">
                {editorError}
              </p>
              <button
                type="button"
                onClick={handleDownloadCopy}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <Download className="w-4 h-4" />
                Baixar arquivo original
              </button>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                  <span className="text-xs font-medium">
                    Carregando editor de {entry.name}...
                  </span>
                </div>
              }
            >
              {entry.editorKind === 'docx' ? (
                <DocxEditor
                  key={`docx-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                />
              ) : entry.editorKind === 'spreadsheet' ? (
                <SheetEditor
                  key={`sheet-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'pdf' ? (
                <PdfEditor
                  key={`pdf-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                />
              ) : entry.editorKind === 'text' ? (
                <TextCodeEditor
                  key={`text-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'media' ? (
                <MediaViewer
                  key={`media-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                />
              ) : (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center">
                  <FileCode2 className="w-10 h-10 text-slate-400 mb-3" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Visualização direta indisponível para .{entry.extension || 'bin'}
                  </h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mt-1">
                    Este formato binário não possui editor integrado. Você pode
                    baixar uma cópia ou abri-lo no programa padrão do seu sistema
                    operacional.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadCopy}
                    className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <Download className="w-4 h-4" />
                    Baixar cópia
                  </button>
                </div>
              )}
            </Suspense>
          )}
        </div>

        {/* Version History (Snapshots) Drawer */}
        {showHistory && (
          <aside className="w-80 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col shrink-0">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Histórico local
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Snapshots salvos automaticamente antes de sobrescrever no HD
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Fechar histórico"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {snapshots.length === 0 ? (
                <div className="py-12 text-center px-4">
                  <History className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nenhuma versão anterior ainda
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Ao salvar alterações neste arquivo, a versão anterior será
                    guardada aqui automaticamente.
                  </p>
                </div>
              ) : (
                snapshots.map((snap, idx) => (
                  <div
                    key={snap.id}
                    className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatDate(snap.savedAt)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                          Versão #{snapshots.length - idx} ·{' '}
                          {formatBytes(snap.size)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSnapshot(snap.id)}
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Remover snapshot"
                        aria-label="Remover snapshot"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={restoringId === snap.id}
                        onClick={() => void handleRestoreSnapshot(snap)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
                      >
                        {restoringId === snap.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        <span>
                          {canWriteDirect ? 'Restaurar no HD' : 'Baixar'}
                        </span>
                      </button>
                      {canWriteDirect && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadBlobAsFile(
                              snap.data,
                              snap.fileName,
                              snap.mimeType
                            )
                          }
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Baixar esta versão"
                          aria-label="Baixar esta versão"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* External Disk Conflict Protection Dialog */}
      {externalConflict && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Arquivo alterado externamente no HD
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                  Outro programa modificou{' '}
                  <strong className="font-medium text-slate-900 dark:text-slate-100">
                    {entry.name}
                  </strong>{' '}
                  em{' '}
                  <span className="font-mono text-xs tabular-nums">
                    {formatDate(externalConflict.diskLastModified)}
                  </span>{' '}
                  enquanto ele estava aberto aqui. Como deseja prosseguir?
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadBlobAsFile(
                    externalConflict.pendingPayload,
                    entry.name,
                    entry.mimeType
                  );
                  setExternalConflict(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar minhas edições</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExternalConflict(null);
                  setIsDirty(false);
                  setEditorMountKey((k) => k + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recarregar versão do HD</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const payload = externalConflict.pendingPayload;
                  setExternalConflict(null);
                  setIsSaving(true);
                  void commitWriteToDisk(payload, false);
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
              >
                Sobrescrever no HD
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved changes confirmation dialog */}
      {showUnsavedConfirm && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Descartar alterações não salvas?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
              Você fez modificações em{' '}
              <strong className="font-medium text-slate-900 dark:text-slate-200">
                {entry.name}
              </strong>{' '}
              que ainda não foram gravadas no HD local.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Continuar editando
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = pendingNavEntryRef.current;
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                  if (next && onNavigateEntry) {
                    onNavigateEntry(next);
                  } else {
                    onClose();
                  }
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
              >
                {pendingNavEntryRef.current ? 'Descartar e avançar' : 'Descartar e fechar'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const next = pendingNavEntryRef.current;
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                  await handleSaveToDisk();
                  if (next && onNavigateEntry) {
                    onNavigateEntry(next);
                  } else {
                    onClose();
                  }
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                {pendingNavEntryRef.current ? 'Salvar e avançar' : 'Salvar e fechar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
