import { useCallback, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  FolderOpen,
  FolderSync,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  pickLocalDirectory,
  requestHandlePermission,
  resolveDirectoryByPath,
  TRASH_DIR_NAME,
} from '../services/fileSystem';
import type { ExtendedFileSystemDirectoryHandle, ExtendedFileSystemFileHandle } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

export type SyncActionKind = 'new' | 'modified' | 'extra';

export interface SyncDiffEntry {
  relativePath: string;
  kind: SyncActionKind;
  sourceFile?: ExtendedFileSystemFileHandle;
  sourceSize: number;
  sourceLastModified: number;
  destSize?: number;
  destLastModified?: number;
}

export interface SyncScanSummary {
  items: SyncDiffEntry[];
  identicalCount: number;
  totalSourceFiles: number;
}

const IGNORED_SYNC_NAMES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  TRASH_DIR_NAME,
  '.git',
  'node_modules',
]);

async function collectHandleFilesMap(
  rootDir: ExtendedFileSystemDirectoryHandle,
  prefix = '',
  out = new Map<string, { handle: ExtendedFileSystemFileHandle; size: number; lastModified: number }>()
): Promise<Map<string, { handle: ExtendedFileSystemFileHandle; size: number; lastModified: number }>> {
  for await (const raw of rootDir.values()) {
    const lower = raw.name.toLowerCase();
    if (IGNORED_SYNC_NAMES.has(lower)) continue;
    const rel = prefix ? `${prefix}/${raw.name}` : raw.name;
    if (raw.kind === 'file') {
      try {
        const fh = raw as ExtendedFileSystemFileHandle;
        const file = await fh.getFile();
        out.set(rel, {
          handle: fh,
          size: file.size,
          lastModified: file.lastModified,
        });
      } catch {
        // Ignore unreadable entries
      }
    } else {
      await collectHandleFilesMap(
        raw as ExtendedFileSystemDirectoryHandle,
        rel,
        out
      );
    }
  }
  return out;
}

interface FolderSyncModalProps {
  rootHandle: ExtendedFileSystemDirectoryHandle;
  rootName: string;
  currentPath: string;
  onClose: () => void;
  onExecuteSync: (params: {
    destHandle: ExtendedFileSystemDirectoryHandle;
    destName: string;
    selectedItems: SyncDiffEntry[];
    deleteExtras: boolean;
  }) => Promise<void>;
}

export function FolderSyncModal({
  rootHandle,
  rootName,
  currentPath,
  onClose,
  onExecuteSync,
}: FolderSyncModalProps) {
  const [sourceScope, setSourceScope] = useState<'current' | 'root'>(
    currentPath ? 'current' : 'root'
  );
  const [destHandle, setDestHandle] =
    useState<ExtendedFileSystemDirectoryHandle | null>(null);
  const [destName, setDestName] = useState<string>('');
  const [scanning, setScanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<SyncScanSummary | null>(null);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [deleteExtras, setDeleteExtras] = useState(false);

  const runCompare = useCallback(
    async (
      targetDest: ExtendedFileSystemDirectoryHandle,
      scope: 'current' | 'root'
    ) => {
      setScanning(true);
      setError(null);
      try {
        const sourceDir =
          scope === 'current' && currentPath
            ? await resolveDirectoryByPath(rootHandle, currentPath)
            : rootHandle;

        if (await sourceDir.isSameEntry(targetDest)) {
          setError(
            'A pasta de destino não pode ser a mesma pasta de origem.'
          );
          setSummary(null);
          return;
        }

        const [srcMap, dstMap] = await Promise.all([
          collectHandleFilesMap(sourceDir),
          collectHandleFilesMap(targetDest),
        ]);

        const items: SyncDiffEntry[] = [];
        let identicalCount = 0;

        for (const [rel, src] of srcMap.entries()) {
          const dst = dstMap.get(rel);
          if (!dst) {
            items.push({
              relativePath: rel,
              kind: 'new',
              sourceFile: src.handle,
              sourceSize: src.size,
              sourceLastModified: src.lastModified,
            });
          } else if (
            src.size !== dst.size ||
            Math.abs(src.lastModified - dst.lastModified) > 2000
          ) {
            items.push({
              relativePath: rel,
              kind: 'modified',
              sourceFile: src.handle,
              sourceSize: src.size,
              sourceLastModified: src.lastModified,
              destSize: dst.size,
              destLastModified: dst.lastModified,
            });
          } else {
            identicalCount += 1;
          }
        }

        for (const [rel, dst] of dstMap.entries()) {
          if (!srcMap.has(rel)) {
            items.push({
              relativePath: rel,
              kind: 'extra',
              sourceSize: 0,
              sourceLastModified: 0,
              destSize: dst.size,
              destLastModified: dst.lastModified,
            });
          }
        }

        items.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
        setSummary({
          items,
          identicalCount,
          totalSourceFiles: srcMap.size,
        });
        setCheckedPaths(
          new Set(
            items
              .filter((i) => i.kind === 'new' || i.kind === 'modified')
              .map((i) => i.relativePath)
          )
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Falha ao comparar pastas locais.'
        );
      } finally {
        setScanning(false);
      }
    },
    [currentPath, rootHandle]
  );

  const handlePickDestination = async () => {
    setError(null);
    try {
      const picked = await pickLocalDirectory();
      const perm = await requestHandlePermission(picked.handle, 'readwrite');
      if (perm !== 'granted') {
        setError(
          'Permissão de leitura e gravação necessária na pasta de destino.'
        );
        return;
      }
      setDestHandle(picked.handle);
      setDestName(picked.handle.name);
      await runCompare(picked.handle, sourceScope);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível selecionar a pasta de destino.'
      );
    }
  };

  const counts = useMemo(() => {
    if (!summary) return { newCount: 0, modCount: 0, extraCount: 0 };
    let newCount = 0;
    let modCount = 0;
    let extraCount = 0;
    for (const i of summary.items) {
      if (i.kind === 'new') newCount++;
      else if (i.kind === 'modified') modCount++;
      else extraCount++;
    }
    return { newCount, modCount, extraCount };
  }, [summary]);

  const actionableItems = useMemo(() => {
    if (!summary) return [];
    return summary.items.filter((item) => {
      if (item.kind === 'extra') {
        return deleteExtras && checkedPaths.has(item.relativePath);
      }
      return checkedPaths.has(item.relativePath);
    });
  }, [checkedPaths, deleteExtras, summary]);

  const totalTransferBytes = useMemo(
    () =>
      actionableItems
        .filter((i) => i.kind !== 'extra')
        .reduce((s, i) => s + i.sourceSize, 0),
    [actionableItems]
  );

  const toggleItem = (rel: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) next.delete(rel);
      else next.add(rel);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (!destHandle || running || actionableItems.length === 0) return;
    setRunning(true);
    try {
      await onExecuteSync({
        destHandle,
        destName,
        selectedItems: actionableItems,
        deleteExtras,
      });
      onClose();
    } finally {
      setRunning(false);
    }
  };

  const sourceLabel =
    sourceScope === 'current' && currentPath
      ? `${rootName}/${currentPath}`
      : rootName;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Backup e Espelhamento Incremental"
      onClick={running ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <FolderSync className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Backup e Espelhamento Incremental (Sync Local)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Copia apenas arquivos novos ou modificados para outra pasta no seu HD ou pen drive.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Source & Destination Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-stretch gap-3">
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Origem
              </span>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {sourceLabel}
              </div>
              {currentPath && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={scanning || running}
                    onClick={() => {
                      setSourceScope('current');
                      if (destHandle) void runCompare(destHandle, 'current');
                    }}
                    className={`px-2 py-0.5 text-[11px] rounded border ${
                      sourceScope === 'current'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Pasta atual
                  </button>
                  <button
                    type="button"
                    disabled={scanning || running}
                    onClick={() => {
                      setSourceScope('root');
                      if (destHandle) void runCompare(destHandle, 'root');
                    }}
                    className={`px-2 py-0.5 text-[11px] rounded border ${
                      sourceScope === 'root'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Raiz completa
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-center text-slate-400">
              <ArrowRight className="w-4 h-4 rotate-90 sm:rotate-0" />
            </div>

            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Destino (HD / Pen Drive)
              </span>
              {destHandle ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {destName}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={scanning || running}
                      onClick={() => void runCompare(destHandle, sourceScope)}
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Reanalisar diferenças"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={scanning || running}
                      onClick={() => void handlePickDestination()}
                      className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      Trocar
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={scanning || running}
                  onClick={() => void handlePickDestination()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Escolher pasta de destino...</span>
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {scanning ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span>Comparando árvores de arquivos entre origem e destino...</span>
            </div>
          ) : summary ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    +{counts.newCount} novos
                  </span>
                  <span>·</span>
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    ~{counts.modCount} modificados
                  </span>
                  <span>·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {summary.identicalCount} idênticos ignorados
                  </span>
                  {counts.extraCount > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-red-600 dark:text-red-400">
                        {counts.extraCount} extras só no destino
                      </span>
                    </>
                  )}
                </div>

                {counts.extraCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deleteExtras}
                      onChange={(e) => setDeleteExtras(e.target.checked)}
                      className="rounded accent-red-600"
                    />
                    <span>Excluir extras no destino (espelho exato)</span>
                  </label>
                )}
              </div>

              {summary.items.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 py-8 text-center text-xs text-emerald-700 dark:text-emerald-300">
                  Destino totalmente atualizado! Todos os {summary.identicalCount} arquivo(s) já estão idênticos.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 max-h-72 overflow-y-auto">
                  {summary.items
                    .filter((i) => i.kind !== 'extra' || deleteExtras)
                    .map((item) => {
                      const checked = checkedPaths.has(item.relativePath);
                      return (
                        <label
                          key={`${item.kind}-${item.relativePath}`}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 cursor-pointer hover:bg-white dark:hover:bg-slate-900/70"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={running}
                              onChange={() => toggleItem(item.relativePath)}
                              className="w-4 h-4 rounded accent-blue-600 shrink-0"
                            />
                            <span
                              className={`text-[10px] font-semibold uppercase tracking-wide shrink-0 w-16 ${
                                item.kind === 'new'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : item.kind === 'modified'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {item.kind === 'new'
                                ? 'Novo'
                                : item.kind === 'modified'
                                  ? 'Atualizar'
                                  : 'Remover'}
                            </span>
                            <span className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
                              {item.relativePath}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {item.kind === 'extra' ? (
                              <Trash2 className="w-3.5 h-3.5 text-red-500 inline" />
                            ) : (
                              formatBytes(item.sourceSize)
                            )}
                          </span>
                        </label>
                      );
                    })}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Selecione uma pasta de destino acima para comparar diferenças antes de sincronizar.
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {actionableItems.length > 0
              ? `${actionableItems.length} operação(ões) · ${formatBytes(totalTransferBytes)} a gravar`
              : 'Nenhuma alteração pendente'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={
                running || scanning || !destHandle || actionableItems.length === 0
              }
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {running
                  ? 'Sincronizando...'
                  : `Sincronizar (${actionableItems.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
