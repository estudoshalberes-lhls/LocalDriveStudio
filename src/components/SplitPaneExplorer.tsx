import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Check,
  ChevronRight,
  Copy,
  CornerLeftUp,
  FolderOpen,
  HardDrive,
  Loader2,
  X,
} from 'lucide-react';
import {
  listDirectoryEntries,
  resolveDirectoryByPath,
} from '../services/fileSystem';
import type {
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  LocalEntry,
  PermissionMode,
} from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface SplitPaneExplorerProps {
  rootName: string | null;
  rootHandle: ExtendedFileSystemDirectoryHandle | null;
  fallbackTree: FallbackTree | null;
  permissionMode: PermissionMode;
  panePath: string;
  mainPath: string;
  refreshSignal: number;
  onChangePanePath: (nextPath: string) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onTransferEntries: (
    entries: LocalEntry[],
    targetDirPath: string,
    operation: 'copy' | 'move'
  ) => Promise<void>;
  onClose: () => void;
}

export function SplitPaneExplorer({
  rootName,
  rootHandle,
  fallbackTree,
  permissionMode,
  panePath,
  mainPath,
  refreshSignal,
  onChangePanePath,
  onOpenEntry,
  onTransferEntries,
  onClose,
}: SplitPaneExplorerProps) {
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [dropActive, setDropActive] = useState(false);
  const [busy, setBusy] = useState(false);

  const canMutate = permissionMode === 'granted';

  useEffect(() => {
    let cancelled = false;
    setSelectedPaths(new Set());

    if (fallbackTree) {
      setEntries(fallbackTree.directories.get(panePath) ?? []);
      setLoading(false);
      return;
    }
    if (!rootHandle || permissionMode !== 'granted') {
      setEntries([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    void (async () => {
      try {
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
  }, [fallbackTree, panePath, permissionMode, refreshSignal, rootHandle]);

  const breadcrumbs = useMemo(
    () => (panePath ? panePath.split('/').filter(Boolean) : []),
    [panePath]
  );

  const selectedEntries = useMemo(
    () => entries.filter((e) => selectedPaths.has(e.path)),
    [entries, selectedPaths]
  );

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

  const handleSendToMain = async (op: 'copy' | 'move') => {
    if (selectedEntries.length === 0 || !canMutate) return;
    setBusy(true);
    try {
      await onTransferEntries(selectedEntries, mainPath, op);
      setSelectedPaths(new Set());
    } finally {
      setBusy(false);
    }
  };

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
          // Dispatch custom event caught by App or pass paths via synthetic LocalEntry?
          // Better: we read entry metadata via window custom event handled in App
          window.dispatchEvent(
            new CustomEvent('localdrive:pane-drop', {
              detail: {
                paths,
                targetDirPath: panePath,
                operation: e.ctrlKey || e.altKey ? 'copy' : 'move',
              },
            })
          );
        } catch {
          // ignore
        }
      }}
      className={`w-full xl:w-[44%] 2xl:w-[46%] border-l border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/60 flex flex-col min-w-0 min-h-0 shrink-0 transition-colors ${
        dropActive ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/40 dark:bg-blue-950/30' : ''
      }`}
    >
      {/* Pane header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            disabled={!panePath}
            onClick={goUp}
            className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center justify-center shrink-0"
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
              <HardDrive className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <span className="max-w-[110px] truncate">{rootName || 'Raiz'}</span>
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

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          title="Fechar painel duplo"
          aria-label="Fechar painel duplo"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Transfer bar when items selected */}
      {canMutate && selectedEntries.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-blue-50/80 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900/70 text-xs shrink-0">
          <span className="font-medium text-blue-900 dark:text-blue-200 tabular-nums">
            {selectedEntries.length}{' '}
            {selectedEntries.length === 1 ? 'selecionado' : 'selecionados'}
          </span>
          <div className="flex items-center gap-1.5">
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
              disabled={busy || panePath === mainPath}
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

      {/* Hint bar */}
      {dropActive && (
        <div className="px-3.5 py-1.5 bg-blue-600 text-white text-[11px] font-medium flex items-center gap-1.5 shrink-0">
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>Solte aqui para transferir para &ldquo;{panePath || rootName}&rdquo;</span>
        </div>
      )}

      {/* Entries list */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
        {loading ? (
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
              Arraste arquivos do painel esquerdo para soltar aqui.
            </p>
          </div>
        ) : (
          entries.map((item) => {
            const isSelected = selectedPaths.has(item.path);
            return (
              <div
                key={item.path}
                draggable={canMutate}
                onDragStart={(e) => {
                  const paths = isSelected
                    ? Array.from(selectedPaths)
                    : [item.path];
                  e.dataTransfer.setData(
                    'application/x-localdrive-paths',
                    JSON.stringify(paths)
                  );
                  e.dataTransfer.effectAllowed = 'copyMove';
                }}
                onClick={() => toggleSelect(item.path)}
                onDoubleClick={() => {
                  if (item.kind === 'directory') {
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
