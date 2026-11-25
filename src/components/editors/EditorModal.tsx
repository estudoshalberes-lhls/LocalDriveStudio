import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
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
import { DocxEditor } from './DocxEditor';
import { MediaViewer } from './MediaViewer';
import { PdfEditor } from './PdfEditor';
import { SheetEditor } from './SheetEditor';
import { TextCodeEditor } from './TextCodeEditor';
import type { EditorHandle } from './types';

interface EditorModalProps {
  entry: LocalEntry;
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

const EDITABLE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export function EditorModal({
  entry,
  workspaceKey,
  permissionMode,
  onClose,
  onSaved,
  onSaveCompanionFile,
  onNotify,
}: EditorModalProps) {
  const editorRef = useRef<EditorHandle>(null);
  const lastKnownDiskModifiedRef = useRef<number>(entry.lastModified);

  const [editorMountKey, setEditorMountKey] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [writeErrorBanner, setWriteErrorBanner] = useState<string | null>(null);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);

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

  const requestClose = useCallback(() => {
    if (isDirty) {
      setShowUnsavedConfirm(true);
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isEditable) {
          void handleSaveToDisk();
        }
      } else if (e.key === 'Escape') {
        if (externalConflict) {
          setExternalConflict(null);
        } else if (showUnsavedConfirm) {
          setShowUnsavedConfirm(false);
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
    isEditable,
    requestClose,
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
          ) : entry.editorKind === 'docx' ? (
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
                onClick={() => setShowUnsavedConfirm(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Continuar editando
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
              >
                Descartar e fechar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowUnsavedConfirm(false);
                  await handleSaveToDisk();
                  onClose();
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Salvar e fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
