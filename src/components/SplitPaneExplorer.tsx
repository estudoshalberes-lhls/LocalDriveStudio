import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Check,
  ChevronRight,
  Copy,
  CornerLeftUp,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Lock,
  LockOpen,
  Minus,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  checkHandlePermission,
  listDirectoryEntries,
  requestHandlePermission,
  resolveDirectoryByPath,
} from '../services/fileSystem';
import {
  doesEventTouchDirectory,
  isMatchingWorkspace,
  isPathAffectedByDeletes,
  remapPathForMoves,
  remapPathForRenames,
  subscribeFsSync,
} from '../services/fsSyncBus';
import type {
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  LocalEntry,
  PermissionMode,
  WorkspaceRecord,
} from '../types/files';
import {
  classifyFile,
  formatBytes,
  getExtension,
  guessMimeType,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface SplitPaneExplorerProps {
  workspaceId?: string | null;
  mainWorkspaceId?: string | null;
  workspaces?: WorkspaceRecord[];
  rootName: string | null;
  rootHandle: ExtendedFileSystemDirectoryHandle | null;
  fallbackTree: FallbackTree | null;
  permissionMode: PermissionMode;
  panePath: string;
  mainPath: string;
  refreshSignal: number;
  onChangePanePath: (nextPath: string) => void;
  onChangePaneWorkspace?: (workspaceId: string) => void;
  onConnectNewPaneWorkspace?: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onTransferEntries: (
    entries: LocalEntry[],
    targetDirPath: string,
    operation: 'copy' | 'move',
    sourceHandleOverride?: ExtendedFileSystemDirectoryHandle | null
  ) => Promise<void>;
  onOpenMoveCopyModal?: (
    entries: LocalEntry[],
    sourceHandle: ExtendedFileSystemDirectoryHandle | null,
    sourceWorkspaceId: string | null,
    sourceRootName: string | null
  ) => void;
  lockedFolderPaths?: Set<string>;
  unlockedFolderPaths?: Set<string>;
  onRequestUnlockFolder?: (folderPath: string, onUnlocked: () => void) => void;
  onClose: () => void;
}

export function SplitPaneExplorer({
  workspaceId = null,
  mainWorkspaceId = null,
  workspaces = [],
  rootName,
  rootHandle,
  fallbackTree,
  permissionMode,
  panePath,
  mainPath,
  refreshSignal,
  onChangePanePath,
  onChangePaneWorkspace,
  onConnectNewPaneWorkspace,
  onOpenEntry,
  onTransferEntries,
  onOpenMoveCopyModal,
  lockedFolderPaths,
  unlockedFolderPaths,
  onRequestUnlockFolder,
  onClose,
}: SplitPaneExplorerProps) {
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [dropActive, setDropActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncTick, setSyncTick] = useState(0);
  const [panePermState, setPanePermState] = useState<
    'granted' | 'prompt' | 'denied'
  >('granted');

  const isDifferentWorkspace = Boolean(
    workspaceId && mainWorkspaceId && workspaceId !== mainWorkspaceId
  );
  const canMutate = permissionMode === 'granted' && panePermState === 'granted';

  // Instant reflection of rename/delete/mutation events via BroadcastChannel + in-app Event Bus
  useEffect(() => {
    return subscribeFsSync((event) => {
      if (event.type === 'workspace-connected') return;
      if (
        !isMatchingWorkspace(event, {
          workspaceId,
          workspaceName: rootName,
        })
      ) {
        return;
      }

      if (event.type === 'renamed') {
        const nextPanePath = remapPathForRenames(panePath, event.items);
        if (nextPanePath !== panePath) {
          onChangePanePath(nextPanePath);
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setEntries((prev) =>
            prev
              .map((entry) => {
                const match = event.items.find((i) => i.oldPath === entry.path);
                if (!match) return entry;
                const ext =
                  entry.kind === 'directory' ? '' : getExtension(match.newName);
                const { category, editorKind } = classifyFile(
                  match.newName,
                  entry.kind
                );
                return {
                  ...entry,
                  name: match.newName,
                  path: match.newPath,
                  extension: ext,
                  category,
                  editorKind,
                  mimeType:
                    entry.kind === 'directory'
                      ? ''
                      : guessMimeType(match.newName) || entry.mimeType,
                };
              })
              .sort((a, b) => {
                if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
                return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
              })
          );
          setSelectedPaths((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const p of prev) {
              next.add(remapPathForRenames(p, event.items));
            }
            return next;
          });
          setSyncTick((n) => n + 1);
        }
        return;
      }

      if (event.type === 'deleted') {
        const affected = isPathAffectedByDeletes(panePath, event.items);
        if (affected.affected) {
          onChangePanePath(affected.fallbackParentPath);
          return;
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setEntries((prev) =>
            prev.filter(
              (entry) =>
                !isPathAffectedByDeletes(entry.path, event.items).affected
            )
          );
          setSelectedPaths((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const p of prev) {
              if (!isPathAffectedByDeletes(p, event.items).affected) {
                next.add(p);
              }
            }
            return next;
          });
          setSyncTick((n) => n + 1);
        }
        return;
      }

      if (event.type === 'mutated') {
        if (event.movedItems && event.movedItems.length > 0) {
          const remapped = remapPathForMoves(panePath, event.movedItems);
          if (remapped !== panePath) {
            onChangePanePath(remapped);
            return;
          }
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setSyncTick((n) => n + 1);
        }
      }
    });
  }, [onChangePanePath, panePath, rootName, workspaceId]);

  useEffect(() => {
    let cancelled = false;
    setSelectedPaths(new Set());

    if (fallbackTree && !rootHandle) {
      setPanePermState('granted');
      setEntries(fallbackTree.directories.get(panePath) ?? []);
      setLoading(false);
      return;
    }
    if (!rootHandle) {
      setEntries([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    void (async () => {
      try {
        const perm = await checkHandlePermission(rootHandle, 'readwrite');
        if (cancelled) return;
        if (perm !== 'granted') {
          setPanePermState(perm === 'denied' ? 'denied' : 'prompt');
          setEntries([]);
          setLoading(false);
          return;
        }
        setPanePermState('granted');
        const dir = await resolveDirectoryByPath(rootHandle, panePath);
        const list = await listDirectoryEntries(dir, panePath);
        if (!cancelled) {
          list.sort((a, b) => {
            if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
            return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
          });
          setEntries(list);
        }
      } catch {
        if (!cancelled) setEntries([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fallbackTree, panePath, permissionMode, refreshSignal, rootHandle, syncTick]);

  const handleAuthorizePane = async () => {
    if (!rootHandle) return;
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm === 'granted') {
      setPanePermState('granted');
      setSyncTick((n) => n + 1);
    } else {
      setPanePermState(perm === 'denied' ? 'denied' : 'prompt');
    }
  };

  const breadcrumbs = useMemo(
    () => (panePath ? panePath.split('/').filter(Boolean) : []),
    [panePath]
  );

  const selectedEntries = useMemo(
    () => entries.filter((e) => selectedPaths.has(e.path)),
    [entries, selectedPaths]
  );

  const fileOnlyEntries = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );

  const hasFoldersAndFiles =
    fileOnlyEntries.length > 0 && fileOnlyEntries.length < entries.length;

  const allSelected =
    entries.length > 0 && entries.every((e) => selectedPaths.has(e.path));
  const someSelected = selectedPaths.size > 0 && !allSelected;

  const goUp = () => {
    if (!panePath) return;
    const parts = panePath.split('/').filter(Boolean);
    parts.pop();
    onChangePanePath(parts.join('/'));
  };

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(entries.map((e) => e.path)));
    }
  };

  const selectFilesOnly = () => {
    setSelectedPaths(new Set(fileOnlyEntries.map((e) => e.path)));
  };

  const handleOpenMoveCopy = (itemsToMove: LocalEntry[]) => {
    if (!onOpenMoveCopyModal || itemsToMove.length === 0) return;
    onOpenMoveCopyModal(itemsToMove, rootHandle, workspaceId, rootName);
  };

  const handleSendToMain = async (op: 'copy' | 'move') => {
    if (selectedEntries.length === 0 || !canMutate) return;
    setBusy(true);
    try {
      await onTransferEntries(selectedEntries, mainPath, op, rootHandle);
      setSelectedPaths(new Set());
      setSyncTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const isSameTargetAsMain = !isDifferentWorkspace && panePath === mainPath;

  return (
    <section
      aria-label="Painel secundário (Modo Dividido)"
      onDragOver={(e) => {
        if (!canMutate) return;
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDropActive(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        if (!canMutate) return;
        const raw = e.dataTransfer.getData('application/x-localdrive-paths');
        if (!raw) return;
        try {
          const paths = JSON.parse(raw) as string[];
          if (!Array.isArray(paths) || paths.length === 0) return;
          window.dispatchEvent(
            new CustomEvent('localdrive:pane-drop', {
              detail: {
                paths,
                targetDirPath: panePath,
                targetWorkspaceId: workspaceId,
                operation: e.ctrlKey || e.altKey ? 'copy' : 'move',
              },
            })
          );
        } catch {
          // ignore
        }
      }}
      className={`w-full xl:w-[44%] 2xl:w-[46%] border-l border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/60 flex flex-col min-w-0 min-h-0 shrink-0 transition-colors ${
        dropActive
          ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
          : ''
      }`}
    >
      {/* Cross-Workspace Selector Strip */}
      {(workspaces.length > 0 || onConnectNewPaneWorkspace) && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <HardDrive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <select
              value={workspaceId || ''}
              onChange={(e) => {
                if (e.target.value && onChangePaneWorkspace) {
                  onChangePaneWorkspace(e.target.value);
                }
              }}
              aria-label="Workspace do painel secundário"
              className="h-7 min-w-0 flex-1 max-w-[210px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                  {ws.id === mainWorkspaceId ? ' (atual)' : ''}
                </option>
              ))}
            </select>
            {isDifferentWorkspace && (
              <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950/80 text-[10px] font-semibold text-blue-700 dark:text-blue-300 whitespace-nowrap shrink-0">
                Entre pastas
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onConnectNewPaneWorkspace && (
              <button
                type="button"
                onClick={onConnectNewPaneWorkspace}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 border border-slate-200 dark:border-slate-700 transition-colors"
                title="Conectar outra pasta local diretamente neste painel direito"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Outra pasta</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
              title="Fechar painel duplo"
              aria-label="Fechar painel duplo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Pane Breadcrumb Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            disabled={!panePath}
            onClick={goUp}
            className="h-7 w-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center justify-center shrink-0"
            title="Subir um nível no painel secundário"
            aria-label="Subir um nível"
          >
            <CornerLeftUp className="w-3.5 h-3.5" />
          </button>

          <nav className="flex items-center gap-0.5 text-xs min-w-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => onChangePanePath('')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md shrink-0 ${
                panePath === ''
                  ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <FolderOpen className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <span className="max-w-[120px] truncate">{rootName || 'Raiz'}</span>
            </button>
            {breadcrumbs.map((seg, idx) => {
              const full = breadcrumbs.slice(0, idx + 1).join('/');
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <div key={full} className="flex items-center gap-0.5 shrink-0">
                  <ChevronRight className="w-3 h-3 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => onChangePanePath(full)}
                    className={`px-1.5 py-1 rounded-md max-w-[110px] truncate ${
                      isLast
                        ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {seg}
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        {workspaces.length === 0 && !onConnectNewPaneWorkspace && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            title="Fechar painel duplo"
            aria-label="Fechar painel duplo"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Transfer bar when items selected */}
      {canMutate && selectedEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-blue-50/80 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900/70 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-medium text-blue-900 dark:text-blue-200 tabular-nums">
              {selectedEntries.length}{' '}
              {selectedEntries.length === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button
              type="button"
              onClick={() => setSelectedPaths(new Set())}
              className="text-[11px] text-blue-700 dark:text-blue-300 hover:underline"
            >
              Limpar
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenMoveCopyModal && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleOpenMoveCopy(selectedEntries)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
                title="Mover, recortar ou copiar selecionados diretamente para outra pasta"
              >
                <FolderInput className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span>Mover / Copiar</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSendToMain('copy')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100/60 dark:hover:bg-blue-900/50 font-medium"
              title="Copiar selecionados para a pasta do painel principal"
            >
              <Copy className="w-3 h-3" />
              <span>Copiar p/ esquerda</span>
            </button>
            <button
              type="button"
              disabled={busy || isSameTargetAsMain}
              onClick={() => void handleSendToMain('move')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
              title="Mover selecionados para a pasta do painel principal"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Mover p/ esquerda</span>
            </button>
          </div>
        </div>
      )}

      {/* Select-All Master Checkbox Row for Right Pane */}
      {panePermState === 'granted' && !loading && entries.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-slate-100/70 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800 text-[11px] shrink-0 select-none">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={toggleSelectAll}
              className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 font-medium"
              title={
                allSelected
                  ? 'Desmarcar todos os itens deste painel'
                  : 'Selecionar todos os itens deste painel de uma vez'
              }
            >
              <span
                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                  allSelected || someSelected
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600'
                }`}
              >
                {allSelected ? (
                  <Check className="w-3 h-3" />
                ) : someSelected ? (
                  <Minus className="w-3 h-3" />
                ) : null}
              </span>
              <span>
                {allSelected ? 'Desmarcar todos' : 'Selecionar todos'} (
                {entries.length})
              </span>
            </button>
            {hasFoldersAndFiles && (
              <button
                type="button"
                onClick={selectFilesOnly}
                className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                title="Selecionar apenas os arquivos desta pasta (ignora subpastas)"
              >
                Só arquivos ({fileOnlyEntries.length})
              </button>
            )}
          </div>

          {canMutate && onOpenMoveCopyModal && (
            <button
              type="button"
              onClick={() => {
                const targetItems =
                  selectedEntries.length > 0 ? selectedEntries : entries;
                if (selectedEntries.length === 0) {
                  setSelectedPaths(new Set(entries.map((e) => e.path)));
                }
                handleOpenMoveCopy(targetItems);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/60 font-medium transition-colors shrink-0"
              title="Mover, recortar ou copiar todos os itens diretamente para outra pasta"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Mover todos</span>
            </button>
          )}
        </div>
      )}

      {/* Drop Hint Bar */}
      {dropActive && (
        <div className="px-3.5 py-1.5 bg-blue-600 text-white text-[11px] font-medium flex items-center gap-1.5 shrink-0">
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>
            Solte aqui para transferir para &ldquo;
            {panePath ? `${rootName}/${panePath}` : rootName}&rdquo;
          </span>
        </div>
      )}

      {/* Entries list or Permission prompt */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
        {panePermState !== 'granted' ? (
          <div className="py-16 flex flex-col items-center text-center px-5 gap-3">
            <HardDrive className="w-8 h-8 text-amber-500" />
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Autorizar acesso a &ldquo;{rootName}&rdquo;
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Confirme a permissão do navegador para visualizar e transferir
                arquivos com esta pasta.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleAuthorizePane()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Autorizar pasta</span>
            </button>
          </div>
        ) : loading ? (
          <div className="py-16 flex flex-col items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Carregando pasta...</span>
          </div>
        ) : entries.length === 0 ? (
          <div className="py-16 flex flex-col items-center text-center px-4">
            <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Pasta vazia
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
              Arraste arquivos do painel esquerdo para transferir para cá.
            </p>
          </div>
        ) : (
          entries.map((item) => {
            const isSelected = selectedPaths.has(item.path);
            const isProtectedFolder =
              item.kind === 'directory' &&
              !isDifferentWorkspace &&
              Boolean(lockedFolderPaths?.has(item.path));
            const isLockedFolder =
              isProtectedFolder && !unlockedFolderPaths?.has(item.path);
            return (
              <div
                key={item.path}
                draggable={canMutate && !isLockedFolder}
                onDragStart={(e) => {
                  const paths = isSelected
                    ? Array.from(selectedPaths)
                    : [item.path];
                  e.dataTransfer.setData(
                    'application/x-localdrive-paths',
                    JSON.stringify(paths)
                  );
                  if (workspaceId) {
                    e.dataTransfer.setData(
                      'application/x-localdrive-source-workspace',
                      workspaceId
                    );
                  }
                  e.dataTransfer.effectAllowed = 'copyMove';
                }}
                onClick={() => toggleSelect(item.path)}
                onDoubleClick={() => {
                  if (item.kind === 'directory') {
                    if (isLockedFolder && onRequestUnlockFolder) {
                      onRequestUnlockFolder(item.path, () =>
                        onChangePanePath(item.path)
                      );
                      return;
                    }
                    onChangePanePath(item.path);
                  } else {
                    onOpenEntry(item);
                  }
                }}
                className={`flex items-center justify-between gap-2.5 px-3.5 py-2 text-xs cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                    : 'hover:bg-white dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelect(item.path);
                    }}
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                    aria-label={`Selecionar ${item.name}`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </button>
                  <FileTypeIcon
                    category={item.category}
                    extension={item.extension}
                    className="w-4 h-4 shrink-0"
                  />
                  <span className="truncate font-medium">{item.name}</span>
                  {isLockedFolder ? (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 text-[10px] font-medium shrink-0"
                      title="Pasta protegida por senha"
                    >
                      <Lock className="w-2.5 h-2.5" />
                    </span>
                  ) : isProtectedFolder ? (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium shrink-0"
                      title="Pasta protegida (desbloqueada nesta sessão)"
                    >
                      <LockOpen className="w-2.5 h-2.5" />
                    </span>
                  ) : null}
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                  {item.kind === 'directory' ? 'Pasta' : formatBytes(item.size)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
