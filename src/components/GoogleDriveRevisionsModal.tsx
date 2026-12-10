import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Download,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  downloadDriveRevisionBlob,
  DriveApiError,
  DriveAuthError,
  isGoogleWorkspaceDoc,
  listDriveFileRevisions,
  sanitizeDownloadFilename,
  updateDriveFileContent,
  type DriveFile,
  type DriveRevision,
} from '../services/googleDriveApi';
import { downloadBlobAsFile } from '../services/fileSystem';
import { formatBytes } from '../utils/fileHelpers';
import type { ToastItem } from '../types/files';

interface GoogleDriveRevisionsModalProps {
  file: DriveFile;
  accessToken: string;
  onAuthExpired: (message?: string) => void;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  onRestored: () => void;
  onClose: () => void;
}

export function GoogleDriveRevisionsModal({
  file,
  accessToken,
  onAuthExpired,
  onNotify,
  onRestored,
  onClose,
}: GoogleDriveRevisionsModalProps) {
  const [revisions, setRevisions] = useState<DriveRevision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyRevisionId, setBusyRevisionId] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<{
    revision: DriveRevision;
    versionNumber: number;
  } | null>(null);

  const isWorkspaceNative = isGoogleWorkspaceDoc(file.mimeType);

  const loadRevisions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listDriveFileRevisions(accessToken, file.id);
      setRevisions(list);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired(err.message);
        setError('Sessão do Google Drive expirada. Renove o acesso para continuar.');
      } else {
        setError(
          err instanceof DriveApiError || err instanceof Error
            ? err.message
            : 'Não foi possível carregar o histórico de versões.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [accessToken, file.id, onAuthExpired]);

  useEffect(() => {
    void loadRevisions();
  }, [loadRevisions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmRestore) setConfirmRestore(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmRestore, onClose]);

  const handleDownloadRevision = async (
    rev: DriveRevision,
    versionNumber: number
  ) => {
    if (isWorkspaceNative) return;
    setBusyRevisionId(rev.id);
    try {
      const blob = await downloadDriveRevisionBlob(
        accessToken,
        file.id,
        rev.id,
        rev.mimeType || file.mimeType
      );
      const baseName = rev.originalFilename || file.name;
      const dotIdx = baseName.lastIndexOf('.');
      const versionedName =
        dotIdx > 0
          ? `${baseName.slice(0, dotIdx)}_v${versionNumber}${baseName.slice(dotIdx)}`
          : `${baseName}_v${versionNumber}`;
      downloadBlobAsFile(blob, sanitizeDownloadFilename(versionedName));
      onNotify({
        type: 'success',
        title: `Versão v${versionNumber} baixada`,
        description: versionedName,
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired(err.message);
      } else {
        onNotify({
          type: 'error',
          title: 'Não foi possível baixar esta versão',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setBusyRevisionId(null);
    }
  };

  const handleExecuteRestore = async () => {
    if (!confirmRestore) return;
    const { revision, versionNumber } = confirmRestore;
    setBusyRevisionId(revision.id);
    try {
      const blob = await downloadDriveRevisionBlob(
        accessToken,
        file.id,
        revision.id,
        revision.mimeType || file.mimeType
      );
      await updateDriveFileContent(
        accessToken,
        file.id,
        blob,
        revision.mimeType || file.mimeType
      );
      setConfirmRestore(null);
      onRestored();
      onNotify({
        type: 'success',
        title: `Versão v${versionNumber} restaurada`,
        description: `"${file.name}" foi restaurado no Google Drive.`,
      });
      await loadRevisions();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        onAuthExpired(err.message);
      } else {
        onNotify({
          type: 'error',
          title: 'Erro ao restaurar versão',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setBusyRevisionId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Histórico de versões do Google Drive"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[85vh] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800/70 flex items-center justify-center shrink-0">
              <History className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Histórico de versões
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {file.name}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void loadRevisions()}
              disabled={loading}
              className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              title="Atualizar revisões"
              aria-label="Atualizar revisões"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Fechar histórico de versões"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {isWorkspaceNative && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/70 text-xs text-blue-800 dark:text-blue-200">
              Este é um documento nativo do Google Workspace. Você pode consultar o histórico de revisões aqui e restaurar diretamente no editor do Google quando necessário.
            </div>
          )}

          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Consultando versões salvas no Google Drive...</span>
            </div>
          ) : error ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => void loadRevisions()}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Tentar novamente
              </button>
            </div>
          ) : revisions.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhuma versão anterior registrada para este arquivo.
            </div>
          ) : (
            <div className="space-y-2.5">
              {revisions.map((rev, idx) => {
                const versionNumber = revisions.length - idx;
                const isLatest = idx === 0;
                const busy = busyRevisionId === rev.id;
                const dateLabel = rev.modifiedTime
                  ? new Date(rev.modifiedTime).toLocaleString('pt-BR', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })
                  : 'Data indisponível';
                const author =
                  rev.lastModifyingUser?.displayName ||
                  rev.lastModifyingUser?.emailAddress ||
                  'Autor desconhecido';

                return (
                  <div
                    key={rev.id}
                    className={`p-3.5 rounded-xl border transition-colors ${
                      isLatest
                        ? 'border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            Versão {versionNumber}
                          </span>
                          {isLatest && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-600 text-white">
                              Atual
                            </span>
                          )}
                          {rev.size && Number(rev.size) > 0 && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatBytes(Number(rev.size))}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            {dateLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 truncate max-w-[240px]">
                            <UserIcon className="w-3 h-3 shrink-0" />
                            <span className="truncate">{author}</span>
                          </span>
                        </div>
                      </div>

                      {!isWorkspaceNative && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDownloadRevision(rev, versionNumber)}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
                            title={`Baixar versão ${versionNumber}`}
                          >
                            {busy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>Baixar</span>
                          </button>
                          {!isLatest && file.capabilities?.canEdit !== false && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setConfirmRestore({ revision: rev, versionNumber })
                              }
                              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-[11px] font-medium text-white disabled:opacity-50"
                              title={`Restaurar conteúdo da versão ${versionNumber}`}
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restaurar</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Explicit confirmation step before overwriting file content on Drive */}
        {confirmRestore && (
          <div className="px-5 py-4 border-t border-amber-200 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/50 space-y-3 shrink-0">
            <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-100">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p>
                Confirmar restauração da <strong>Versão {confirmRestore.versionNumber}</strong> em{' '}
                <strong>"{file.name}"</strong>? Isso criará uma nova revisão atual no Google Drive com o conteúdo daquela data.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyRevisionId)}
                onClick={() => setConfirmRestore(null)}
                className="h-8 px-3 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(busyRevisionId)}
                onClick={() => void handleExecuteRestore()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {busyRevisionId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>Confirmar restauração</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
