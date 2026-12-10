import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  Cloud,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  createDriveFolder,
  DriveApiError,
  DriveAuthError,
  listDriveFolders,
  listSharedDrives,
  uploadDriveFileWithPath,
  type DriveFile,
  type SharedDriveInfo,
} from '../services/googleDriveApi';
import {
  useGoogleDriveSession,
  type DrivePendingUploadItem,
} from '../services/googleDriveSession';
import type { ToastItem } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface BreadcrumbNode {
  id: string;
  name: string;
}

export interface DriveBackgroundUploadJob {
  items: DrivePendingUploadItem[];
  targetFolderId: string;
  targetFolderName: string;
  targetPathLabel: string;
  onCompleted?: (uploaded: DriveFile[]) => void;
}

interface GoogleDriveUploadModalProps {
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  onStartBackgroundUpload?: (job: DriveBackgroundUploadJob) => void;
}

const RESUMABLE_HINT_BYTES = 4 * 1024 * 1024;

export function GoogleDriveUploadModal({
  onNotify,
  onStartBackgroundUpload,
}: GoogleDriveUploadModalProps) {
  const {
    accessToken,
    authBusy,
    authError,
    signIn,
    handleAuthExpired,
    pendingUploadRequest,
    clearPendingUploadRequest,
    triggerDriveRefresh,
  } = useGoogleDriveSession();

  const [destScope, setDestScope] = useState<'my-drive' | 'shared-drives'>('my-drive');
  const [activeDriveId, setActiveDriveId] = useState<string | null>(null);
  const [sharedDrives, setSharedDrives] = useState<SharedDriveInfo[]>([]);
  const [loadingSharedDrives, setLoadingSharedDrives] = useState(false);

  const [destPath, setDestPath] = useState<BreadcrumbNode[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [subfolders, setSubfolders] = useState<DriveFile[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{
    index: number;
    total: number;
    name: string;
    percent: number;
  } | null>(null);

  const targetFolder = destPath[destPath.length - 1] ?? {
    id: 'root',
    name: 'Meu Drive',
  };

  const loadFolders = useCallback(
    async (parentId: string, driveId?: string | null) => {
      if (!accessToken) return;
      setLoadingFolders(true);
      try {
        const list = await listDriveFolders(
          accessToken,
          parentId,
          driveId || undefined
        );
        setSubfolders(list);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleAuthExpired(err.message);
        }
      } finally {
        setLoadingFolders(false);
      }
    },
    [accessToken, handleAuthExpired]
  );

  const loadSharedDrivesList = useCallback(async () => {
    if (!accessToken) return;
    setLoadingSharedDrives(true);
    try {
      const list = await listSharedDrives(accessToken);
      setSharedDrives(list);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
      }
    } finally {
      setLoadingSharedDrives(false);
    }
  }, [accessToken, handleAuthExpired]);

  useEffect(() => {
    if (!pendingUploadRequest) return;
    const initial: BreadcrumbNode[] =
      pendingUploadRequest.defaultFolderId === 'root'
        ? [{ id: 'root', name: 'Meu Drive' }]
        : [
            { id: 'root', name: 'Meu Drive' },
            {
              id: pendingUploadRequest.defaultFolderId,
              name: pendingUploadRequest.defaultFolderName,
            },
          ];
    setDestScope('my-drive');
    setActiveDriveId(null);
    setDestPath(initial);
    setCreatingFolder(false);
    setNewFolderName('');
    setProgress(null);
  }, [pendingUploadRequest]);

  useEffect(() => {
    if (!pendingUploadRequest || !accessToken) return;
    if (destScope === 'shared-drives' && !activeDriveId) {
      void loadSharedDrivesList();
      return;
    }
    void loadFolders(targetFolder.id, activeDriveId);
  }, [
    accessToken,
    activeDriveId,
    destScope,
    loadFolders,
    loadSharedDrivesList,
    pendingUploadRequest,
    targetFolder.id,
  ]);

  if (!pendingUploadRequest) return null;

  const { items } = pendingUploadRequest;
  const totalBytes = items.reduce((acc, item) => acc + item.file.size, 0);
  const hasLargeFile = items.some((item) => item.file.size >= RESUMABLE_HINT_BYTES);
  const canConfirmHere = destScope === 'my-drive' || Boolean(activeDriveId);

  const handleCreateSubfolder = async () => {
    const trimmed = newFolderName.trim();
    if (!accessToken || !trimmed || !canConfirmHere) return;
    try {
      const created = await createDriveFolder(accessToken, trimmed, targetFolder.id);
      setNewFolderName('');
      setCreatingFolder(false);
      setDestPath((prev) => [...prev, { id: created.id, name: created.name }]);
      onNotify({
        type: 'success',
        title: 'Pasta criada no Google Drive',
        description: created.name,
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
      } else {
        onNotify({
          type: 'error',
          title: 'Não foi possível criar a pasta',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    }
  };

  const handleConfirmUpload = async () => {
    if (!accessToken || items.length === 0 || !canConfirmHere) return;

    const targetPathLabel = destPath.map((p) => p.name).join(' / ');
    const callback = pendingUploadRequest.onCompleted;

    // Preferred path: hand off to background TaskCenter runner so user can keep working & cancel anytime
    if (onStartBackgroundUpload) {
      const jobItems = [...items];
      const folderId = targetFolder.id;
      const folderName = targetFolder.name;
      clearPendingUploadRequest();
      onStartBackgroundUpload({
        items: jobItems,
        targetFolderId: folderId,
        targetFolderName: folderName,
        targetPathLabel,
        onCompleted: callback,
      });
      return;
    }

    // Fallback inline upload if no background runner is wired
    setUploading(true);
    const folderCache = new Map<string, string>();
    const uploaded: DriveFile[] = [];

    try {
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const displayName = item.relativePath || item.file.name;
        setProgress({
          index: i + 1,
          total: items.length,
          name: displayName,
          percent: 0,
        });

        const created = await uploadDriveFileWithPath(
          accessToken,
          item.file,
          targetFolder.id,
          item.relativePath,
          folderCache,
          (pct) => {
            setProgress({
              index: i + 1,
              total: items.length,
              name: displayName,
              percent: pct,
            });
          }
        );
        uploaded.push(created);
      }

      clearPendingUploadRequest();
      triggerDriveRefresh();
      callback?.(uploaded);

      onNotify({
        type: 'success',
        title:
          uploaded.length === 1
            ? 'Arquivo enviado ao Google Drive'
            : `${uploaded.length} arquivos enviados ao Google Drive`,
        description: `Destino: ${targetPathLabel}`,
      });
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleAuthExpired(err.message);
      } else {
        const msg =
          err instanceof DriveApiError || err instanceof Error
            ? err.message
            : 'Falha ao enviar arquivos para o Google Drive.';
        onNotify({
          type: 'error',
          title: 'Erro ao enviar ao Google Drive',
          description: msg,
        });
      }
    } finally {
      setUploading(false);
      setProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirmar envio ao Google Drive"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl flex flex-col max-h-[88vh]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800/70 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {pendingUploadRequest.title || 'Confirmar envio ao Google Drive'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {items.length} {items.length === 1 ? 'arquivo' : 'arquivos'} ·{' '}
                {formatBytes(totalBytes)}
              </p>
            </div>
          </div>
          {!uploading && (
            <button
              type="button"
              onClick={clearPendingUploadRequest}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* File list preview */}
        <div className="mt-3 max-h-36 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
          {items.slice(0, 60).map((item, idx) => (
            <div
              key={`${item.relativePath || item.file.name}-${idx}`}
              className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
            >
              <span className="truncate text-slate-700 dark:text-slate-200">
                {item.relativePath || item.file.name}
              </span>
              <span className="text-slate-400 tabular-nums shrink-0">
                {formatBytes(item.file.size)}
              </span>
            </div>
          ))}
          {items.length > 60 && (
            <div className="px-3 py-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              + {items.length - 60} outros arquivos...
            </div>
          )}
        </div>

        {onStartBackgroundUpload && (
          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
            {hasLargeFile
              ? 'Envio retomável em blocos de 8 MB com retentativa automática. Acompanhe ou cancele em segundo plano na Central de Tarefas.'
              : 'O envio rodará em segundo plano na Central de Tarefas para você continuar usando o programa.'}
          </p>
        )}

        {!accessToken ? (
          <div className="mt-4 p-4 rounded-xl border border-blue-200/80 dark:border-blue-800/70 bg-blue-50/60 dark:bg-blue-950/30 space-y-3">
            <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              O Google Drive é opcional e ainda não está conectado nesta sessão.
              Entre com sua conta Google para escolher a pasta de destino e
              confirmar o envio.
            </p>
            {authError && (
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">
                {authError}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={clearPendingUploadRequest}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signIn()}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-50"
              >
                {authBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Cloud className="w-3.5 h-3.5" />
                )}
                <span>Entrar com o Google</span>
              </button>
            </div>
          </div>
        ) : uploading && progress ? (
          <div className="mt-4 p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-blue-800 dark:text-blue-200">
              <span className="truncate">
                Enviando ({progress.index}/{progress.total}): {progress.name}
              </span>
              <span className="tabular-nums shrink-0">{progress.percent}%</span>
            </div>
            <div className="h-2 rounded-full bg-blue-200/80 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-400 transition-all"
                style={{ width: `${Math.max(4, progress.percent)}%` }}
              />
            </div>
          </div>
        ) : (
          <>
            {/* Destination folder picker */}
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDestScope('my-drive');
                      setActiveDriveId(null);
                      setDestPath([{ id: 'root', name: 'Meu Drive' }]);
                    }}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                      destScope === 'my-drive'
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <Cloud className="w-3 h-3" />
                    <span>Meu Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDestScope('shared-drives');
                      setActiveDriveId(null);
                      setDestPath([{ id: 'shared-drives', name: 'Drives de Equipe' }]);
                    }}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                      destScope === 'shared-drives'
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <HardDrive className="w-3 h-3" />
                    <span>Drives de Equipe</span>
                  </button>
                </div>

                {canConfirmHere && (
                  <button
                    type="button"
                    onClick={() => setCreatingFolder((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Nova pasta</span>
                  </button>
                )}
              </div>

              {creatingFolder && canConfirmHere && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateSubfolder();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nome da nova pasta..."
                    className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={!newFolderName.trim()}
                    className="h-8 px-3 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
                  >
                    Criar
                  </button>
                </form>
              )}

              <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700">
                {destPath.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = destPath.slice(0, -1);
                      setDestPath(next);
                      if (destScope === 'shared-drives' && next.length <= 1) {
                        setActiveDriveId(null);
                      }
                    }}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                    title="Voltar uma pasta"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="truncate font-medium">
                  {destPath.map((p) => p.name).join(' / ')}
                </span>
              </div>

              <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {destScope === 'shared-drives' && !activeDriveId ? (
                  loadingSharedDrives ? (
                    <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Carregando Drives de Equipe...</span>
                    </div>
                  ) : sharedDrives.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      Nenhum Drive Compartilhado disponível nesta conta.
                    </div>
                  ) : (
                    sharedDrives.map((drive) => (
                      <button
                        key={drive.id}
                        type="button"
                        onClick={() => {
                          setActiveDriveId(drive.id);
                          setDestPath([
                            { id: 'shared-drives', name: 'Drives de Equipe' },
                            { id: drive.id, name: drive.name },
                          ]);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <HardDrive className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span className="truncate font-medium">{drive.name}</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    ))
                  )
                ) : loadingFolders ? (
                  <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Carregando pastas...</span>
                  </div>
                ) : subfolders.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    Nenhuma subpasta aqui. Os arquivos serão enviados direto para{' '}
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      {targetFolder.name}
                    </span>
                    .
                  </div>
                ) : (
                  subfolders.map((folder) => {
                    const folderTargetId =
                      folder.shortcutDetails?.targetId || folder.id;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() =>
                          setDestPath((prev) => [
                            ...prev,
                            { id: folderTargetId, name: folder.name },
                          ])
                        }
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="truncate">{folder.name}</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={clearPendingUploadRequest}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canConfirmHere}
                onClick={() => void handleConfirmUpload()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {canConfirmHere
                    ? `Confirmar envio para "${targetFolder.name}"`
                    : 'Escolha um Drive de Equipe'}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
