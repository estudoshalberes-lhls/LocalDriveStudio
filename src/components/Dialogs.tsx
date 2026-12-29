import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Lock,
  Scissors,
  Search,
} from 'lucide-react';
import { pickLocalDirectory } from '../services/fileSystem';
import type {
  ExtendedFileSystemDirectoryHandle,
  WorkspaceRecord,
} from '../types/files';
import { validateEntryName } from '../utils/fileHelpers';
import {
  BATCH_FOLDER_PRESETS,
  generateNumberedFolders,
  parseBatchFolderInput,
} from '../utils/batchFolders';
import { compareNames } from '../utils/compareNames';

interface NamePromptDialogProps {
  title: string;
  description: string;
  placeholder: string;
  initialValue?: string;
  suffix?: string;
  confirmLabel: string;
  onConfirm: (value: string) => Promise<void> | void;
  onCancel: () => void;
}

export function NamePromptDialog({
  title,
  description,
  placeholder,
  initialValue = '',
  suffix,
  confirmLabel,
  onConfirm,
  onCancel,
}: NamePromptDialogProps) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateEntryName(value);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm(value.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar operação.');
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border ld-glass-popover ld-animate-modal p-6"
      >
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {title}
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          {description}
        </p>

        <div className="mt-4">
          <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus-within:ring-2 focus-within:ring-blue-500 overflow-hidden">
            <input
              type="text"
              autoFocus
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              placeholder={placeholder}
              className="flex-1 px-3 py-2 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
            {suffix && (
              <span className="px-3 py-2 text-xs font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-900 border-l border-slate-200 dark:border-slate-700">
                {suffix}
              </span>
            )}
          </div>
          {error && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
          )}
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
          >
            {submitting ? 'Salvando...' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

export function PasswordPromptDialog({
  fileName,
  wrong,
  onConfirm,
  onCancel,
}: {
  fileName: string;
  wrong: boolean;
  onConfirm: (password: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState('');
  const [show, setShow] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Senha do arquivo compactado"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onConfirm(value);
        }}
        className="w-full max-w-md rounded-2xl border ld-glass-popover ld-animate-modal p-6"
      >
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Arquivo protegido por senha
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 break-all">{fileName}</p>
        <input
          type={show ? 'text' : 'password'}
          autoFocus
          autoComplete="off"
          aria-label="Senha"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="mt-4 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Mostrar a senha
        </label>
        {wrong && (
          <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
            Senha incorreta. Nada foi extraído.
          </p>
        )}
        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!value}
            className="px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
          >
            Extrair
          </button>
        </div>
      </form>
    </div>
  );
}

interface ConfirmDeleteDialogProps {
  entryName: string;
  isFolder: boolean;
  canMoveToTrash?: boolean;
  onConfirm: (mode: 'trash' | 'permanent') => Promise<void> | void;
  onCancel: () => void;
}

export function ConfirmDeleteDialog({
  entryName,
  isFolder,
  canMoveToTrash = true,
  onConfirm,
  onCancel,
}: ConfirmDeleteDialogProps) {
  const [deletingMode, setDeletingMode] = useState<'trash' | 'permanent' | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border ld-glass-popover ld-animate-modal p-6">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Remover {isFolder ? 'pasta' : 'arquivo'} do HD local?
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          <strong className="font-medium text-slate-900 dark:text-slate-200">
            {entryName}
          </strong>{' '}
          {canMoveToTrash
            ? 'pode ser movido para a Lixeira local (restaurável depois) ou excluído permanentemente do disco.'
            : isFolder
              ? 'e todo o seu conteúdo serão removidos permanentemente do seu disco local.'
              : 'será removido permanentemente do seu disco local. Esta ação não pode ser desfeita.'}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={deletingMode !== null}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={deletingMode !== null}
            onClick={async () => {
              setDeletingMode('permanent');
              try {
                await onConfirm('permanent');
              } finally {
                setDeletingMode(null);
              }
            }}
            className={`px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-60 ${
              canMoveToTrash
                ? 'border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {deletingMode === 'permanent' ? 'Excluindo...' : 'Excluir permanentemente'}
          </button>
          {canMoveToTrash && (
            <button
              type="button"
              disabled={deletingMode !== null}
              onClick={async () => {
                setDeletingMode('trash');
                try {
                  await onConfirm('trash');
                } finally {
                  setDeletingMode(null);
                }
              }}
              className="px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
            >
              {deletingMode === 'trash' ? 'Movendo...' : 'Mover para Lixeira'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface ConfirmBatchDeleteDialogProps {
  count: number;
  canMoveToTrash?: boolean;
  onConfirm: (mode: 'trash' | 'permanent') => Promise<void> | void;
  onCancel: () => void;
}

export function ConfirmBatchDeleteDialog({
  count,
  canMoveToTrash = true,
  onConfirm,
  onCancel,
}: ConfirmBatchDeleteDialogProps) {
  const [deletingMode, setDeletingMode] = useState<'trash' | 'permanent' | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-2xl border ld-glass-popover ld-animate-modal p-6">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Remover {count} {count === 1 ? 'item' : 'itens'} do HD local?
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          {canMoveToTrash
            ? 'Você pode mover os itens selecionados para a Lixeira local ou excluí-los permanentemente do disco.'
            : 'Todos os arquivos e pastas selecionados serão removidos permanentemente do seu disco local. Esta ação não pode ser desfeita.'}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={deletingMode !== null}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={deletingMode !== null}
            onClick={async () => {
              setDeletingMode('permanent');
              try {
                await onConfirm('permanent');
              } finally {
                setDeletingMode(null);
              }
            }}
            className={`px-4 py-2 text-xs font-medium rounded-lg disabled:opacity-60 ${
              canMoveToTrash
                ? 'border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {deletingMode === 'permanent' ? 'Excluindo...' : 'Excluir permanentemente'}
          </button>
          {canMoveToTrash && (
            <button
              type="button"
              disabled={deletingMode !== null}
              onClick={async () => {
                setDeletingMode('trash');
                try {
                  await onConfirm('trash');
                } finally {
                  setDeletingMode(null);
                }
              }}
              className="px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60"
            >
              {deletingMode === 'trash' ? 'Movendo...' : `Mover ${count} para Lixeira`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface FolderPickerExternalTarget {
  handle: ExtendedFileSystemDirectoryHandle;
  label: string;
  workspaceId?: string | null;
}

interface FolderPickerDialogProps {
  rootName: string;
  folderPaths: string[];
  selectedCount: number;
  workspaces?: WorkspaceRecord[];
  activeWorkspaceId?: string | null;
  lockedFolderPaths?: Set<string>;
  canPickExternalFolder?: boolean;
  onCutToClipboard?: () => void;
  onCreateSubfolder?: (
    parentPath: string,
    folderName: string
  ) => Promise<string | null>;
  onConfirm: (
    targetDirPath: string,
    operation: 'move' | 'copy',
    targetRootOverride?: FolderPickerExternalTarget
  ) => Promise<void> | void;
  onCancel: () => void;
}

export function FolderPickerDialog({
  rootName,
  folderPaths,
  selectedCount,
  workspaces = [],
  activeWorkspaceId = null,
  lockedFolderPaths,
  canPickExternalFolder = true,
  onCutToClipboard,
  onCreateSubfolder,
  onConfirm,
  onCancel,
}: FolderPickerDialogProps) {
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [externalTarget, setExternalTarget] =
    useState<FolderPickerExternalTarget | null>(null);
  const [operation, setOperation] = useState<'move' | 'copy'>('move');
  const [filterText, setFilterText] = useState('');
  const [creatingSubfolder, setCreatingSubfolder] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');
  const [subfolderError, setSubfolderError] = useState<string | null>(null);
  const [localExtraPaths, setLocalExtraPaths] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const otherWorkspaces = useMemo(
    () => workspaces.filter((w) => w.id !== activeWorkspaceId),
    [workspaces, activeWorkspaceId]
  );

  const mergedFolderPaths = useMemo(() => {
    if (localExtraPaths.length === 0) return folderPaths;
    const set = new Set([...folderPaths, ...localExtraPaths]);
    return Array.from(set).sort((a, b) =>
      compareNames(a, b)
    );
  }, [folderPaths, localExtraPaths]);

  const filteredFolderPaths = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return mergedFolderPaths;
    return mergedFolderPaths.filter((fp) => fp.toLowerCase().includes(q));
  }, [filterText, mergedFolderPaths]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, submitting]);

  const handlePickExternalHdFolder = async () => {
    try {
      const { handle } = await pickLocalDirectory();
      if (!handle) return;
      setExternalTarget({
        handle,
        label: handle.name,
        workspaceId: null,
      });
    } catch {
      // User cancelled or picker blocked
    }
  };

  const handleCreateSubfolderSubmit = async () => {
    if (!onCreateSubfolder) return;
    const err = validateEntryName(newSubfolderName);
    if (err) {
      setSubfolderError(err);
      return;
    }
    setSubfolderError(null);
    const createdPath = await onCreateSubfolder(
      selectedPath,
      newSubfolderName.trim()
    );
    if (createdPath) {
      setLocalExtraPaths((prev) => [...prev, createdPath]);
      setExternalTarget(null);
      setSelectedPath(createdPath);
      setNewSubfolderName('');
      setCreatingSubfolder(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!submitting) onCancel();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border ld-glass-popover ld-animate-modal p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Mover, recortar ou copiar {selectedCount}{' '}
          {selectedCount === 1 ? 'item' : 'itens'}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Escolha uma pasta de destino em &ldquo;{rootName}&rdquo; ou selecione
          qualquer outra pasta diretamente no seu HD.
        </p>

        {/* Move/Cut vs Copy switch */}
        <div className="mt-3.5 flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setOperation('move')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg transition-colors ${
              operation === 'move'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Mover / recortar</span>
          </button>
          <button
            type="button"
            onClick={() => setOperation('copy')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-lg transition-colors ${
              operation === 'copy'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copiar para pasta</span>
          </button>
        </div>

        {/* Search + Inline New Folder */}
        <div className="mt-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filtrar pastas..."
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {onCreateSubfolder && !externalTarget && (
            <button
              type="button"
              onClick={() => {
                setCreatingSubfolder((v) => !v);
                setSubfolderError(null);
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 shrink-0"
              title="Criar nova subpasta dentro da pasta selecionada"
            >
              <FolderPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Nova pasta</span>
            </button>
          )}
        </div>

        {creatingSubfolder && onCreateSubfolder && !externalTarget && (
          <div className="mt-2 p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newSubfolderName}
                onChange={(e) => {
                  setNewSubfolderName(e.target.value);
                  setSubfolderError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateSubfolderSubmit();
                  }
                }}
                placeholder={`Nova subpasta em /${selectedPath || rootName}`}
                className="flex-1 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => void handleCreateSubfolderSubmit()}
                className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
              >
                Criar
              </button>
            </div>
            {subfolderError && (
              <p className="text-[11px] text-red-600 dark:text-red-400">
                {subfolderError}
              </p>
            )}
          </div>
        )}

        {/* Selected External Folder Banner */}
        {externalTarget && (
          <div className="mt-3 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-emerald-800 dark:text-emerald-200">
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span className="truncate font-medium">
                Destino externo: <strong>{externalTarget.label}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setExternalTarget(null)}
              className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline shrink-0"
            >
              Trocar
            </button>
          </div>
        )}

        {/* Folder list */}
        <div className="mt-3 max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          {!filterText.trim() && (
            <button
              type="button"
              onClick={() => {
                setExternalTarget(null);
                setSelectedPath('');
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left transition-colors ${
                !externalTarget && selectedPath === ''
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <HardDrive className="w-4 h-4 shrink-0" />
              <span className="truncate">{rootName} (Raiz)</span>
            </button>
          )}
          {filteredFolderPaths.map((fp) => {
            const isLocked = lockedFolderPaths?.has(fp);
            return (
              <button
                key={fp}
                type="button"
                onClick={() => {
                  setExternalTarget(null);
                  setSelectedPath(fp);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition-colors ${
                  !externalTarget && selectedPath === fp
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Folder className="w-4 h-4 shrink-0 text-slate-400" />
                  <span className="truncate font-mono text-[11px]">/{fp}</span>
                </span>
                {isLocked && (
                  <Lock
                    className="w-3.5 h-3.5 text-amber-500 shrink-0"
                    aria-label="Pasta protegida por senha"
                  />
                )}
              </button>
            );
          })}
          {filteredFolderPaths.length === 0 && filterText.trim() && (
            <div className="px-3 py-6 text-center text-xs text-slate-400">
              Nenhuma pasta encontrada com &ldquo;{filterText}&rdquo;.
            </div>
          )}
        </div>

        {/* Other connected workspaces + native HD folder picker */}
        {(otherWorkspaces.length > 0 || canPickExternalFolder) && (
          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {otherWorkspaces.map((ws) => {
                const isSelectedWs = externalTarget?.workspaceId === ws.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() =>
                      setExternalTarget({
                        handle: ws.handle,
                        label: ws.name,
                        workspaceId: ws.id,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      isSelectedWs
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <HardDrive className="w-3.5 h-3.5 text-blue-500" />
                    <span className="max-w-[140px] truncate">{ws.name}</span>
                  </button>
                );
              })}

              {canPickExternalFolder && (
                <button
                  type="button"
                  onClick={() => void handlePickExternalHdFolder()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-dashed border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/30 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/60 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Escolher outra pasta no HD...</span>
                </button>
              )}
            </div>
            {canPickExternalFolder && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Dica: por segurança, o navegador bloqueia pastas raiz do sistema (C:\, Área de Trabalho, Downloads, Documentos). Escolha uma subpasta dentro delas.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            {onCutToClipboard && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  onCutToClipboard();
                  onCancel();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 transition-colors"
                title="Recorta para a área de transferência para colar (Ctrl+V) na pasta desejada"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Recortar p/ colar</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onConfirm(
                    externalTarget ? '' : selectedPath,
                    operation,
                    externalTarget ?? undefined
                  );
                } finally {
                  setSubmitting(false);
                }
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg ld-btn-primary disabled:opacity-60"
            >
              {submitting
                ? 'Processando...'
                : operation === 'move'
                  ? 'Mover / Recortar aqui'
                  : 'Copiar aqui'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface CreateFoldersDialogProps {
  title: string;
  destinationLabel: string;
  initialMode?: 'single' | 'batch';
  onCreateSingle: (folderName: string) => Promise<void> | void;
  onCreateBatch: (folderPaths: string[]) => Promise<void> | void;
  onCancel: () => void;
}

export function CreateFoldersDialog({
  title,
  destinationLabel,
  initialMode = 'single',
  onCreateSingle,
  onCreateBatch,
  onCancel,
}: CreateFoldersDialogProps) {
  const [mode, setMode] = useState<'single' | 'batch'>(initialMode);
  const [singleName, setSingleName] = useState('');
  const [batchText, setBatchText] = useState('');
  const [seqPrefix, setSeqPrefix] = useState('Aula');
  const [seqStart, setSeqStart] = useState(1);
  const [seqCount, setSeqCount] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, submitting]);

  const parsedBatch = useMemo(() => parseBatchFolderInput(batchText), [batchText]);

  const appendBatchLines = (lines: string[]) => {
    setBatchText((prev) => {
      const base = prev.trim();
      const joined = lines.join('\n');
      return base ? `${base}\n${joined}` : joined;
    });
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'single') {
      const validationErr = validateEntryName(singleName);
      if (validationErr) {
        setError(validationErr);
        return;
      }
      setError(null);
      setSubmitting(true);
      try {
        await onCreateSingle(singleName.trim());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao criar pasta.');
        setSubmitting(false);
      }
      return;
    }

    if (parsedBatch.errors.length > 0) {
      setError(parsedBatch.errors[0]);
      return;
    }
    if (parsedBatch.paths.length === 0) {
      setError('Digite pelo menos um nome de pasta (uma por linha).');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onCreateBatch(parsedBatch.paths);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar pastas.');
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs ld-animate-backdrop p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <form
        onSubmit={handleSubmit}
        className={`w-full ${mode === 'batch' ? 'max-w-lg' : 'max-w-md'} rounded-2xl border ld-glass-popover ld-animate-modal p-6 transition-all`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>{title}</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Destino:{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {destinationLabel}
              </span>
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Modo de criação de pastas"
            className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              onClick={() => {
                setMode('single');
                setError(null);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                mode === 'single'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Uma pasta
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'batch'}
              onClick={() => {
                setMode('batch');
                setError(null);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                mode === 'batch'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Várias pastas
            </button>
          </div>
        </div>

        {mode === 'single' ? (
          <div className="mt-4">
            <input
              type="text"
              autoFocus
              value={singleName}
              onChange={(e) => {
                setSingleName(e.target.value);
                setError(null);
              }}
              placeholder="Nome da pasta"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Precisa criar várias pastas de uma vez? Alterne para{' '}
              <button
                type="button"
                onClick={() => {
                  if (singleName.trim()) setBatchText(singleName.trim());
                  setMode('batch');
                  setError(null);
                }}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
              >
                Várias pastas
              </button>
              .
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="ld-batch-folders-input"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Uma pasta por linha (aceita subpastas com <code className="font-mono">/</code>)
                </label>
                <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 tabular-nums">
                  {parsedBatch.paths.length}{' '}
                  {parsedBatch.paths.length === 1 ? 'pasta' : 'pastas'}
                </span>
              </div>
              <textarea
                id="ld-batch-folders-input"
                autoFocus
                rows={6}
                value={batchText}
                onChange={(e) => {
                  setBatchText(e.target.value);
                  setError(null);
                }}
                placeholder={'Matemática\nFísica\nQuímica\nBiologia/Genética\nBiologia/Ecologia'}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
              />
            </div>

            {/* Quick numbered sequence generator */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/40 p-2.5 space-y-2">
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Gerar sequência numerada
              </div>
              <div className="grid grid-cols-[1fr_72px_72px_auto] gap-1.5 items-end">
                <label className="block">
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                    Prefixo
                  </span>
                  <input
                    type="text"
                    value={seqPrefix}
                    onChange={(e) => setSeqPrefix(e.target.value)}
                    placeholder="Ex.: Aula"
                    className="w-full h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                    Início
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={seqStart}
                    onChange={(e) => setSeqStart(Number(e.target.value) || 0)}
                    className="w-full h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                    Qtd.
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={seqCount}
                    onChange={(e) => setSeqCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                    className="w-full h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    appendBatchLines(
                      generateNumberedFolders(seqPrefix, seqStart, seqCount, 2)
                    )
                  }
                  className="h-8 px-2.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 whitespace-nowrap"
                >
                  + Inserir
                </button>
              </div>
            </div>

            {/* One-click presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Modelos prontos
                </span>
                {batchText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setBatchText('');
                      setError(null);
                    }}
                    className="text-[11px] text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                  >
                    Limpar lista
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BATCH_FOLDER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => appendBatchLines(preset.lines)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="mt-3 text-xs text-red-600 dark:text-red-400">{error}</p>
        )}
        {mode === 'batch' && !error && parsedBatch.errors.length > 0 && (
          <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
            {parsedBatch.errors[0]}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={
              submitting ||
              (mode === 'batch' &&
                (parsedBatch.paths.length === 0 || parsedBatch.errors.length > 0))
            }
            className="px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-50"
          >
            {submitting
              ? 'Criando...'
              : mode === 'single'
                ? 'Criar pasta'
                : `Criar ${parsedBatch.paths.length || ''} ${parsedBatch.paths.length === 1 ? 'pasta' : 'pastas'}`}
          </button>
        </div>
      </form>
    </div>
  );
}
