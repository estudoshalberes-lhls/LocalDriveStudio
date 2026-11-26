import { useEffect, useState } from 'react';
import { Folder, HardDrive } from 'lucide-react';
import { validateEntryName } from '../utils/fileHelpers';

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl"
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
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
          >
            {submitting ? 'Salvando...' : confirmLabel}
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
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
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
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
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
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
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
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
            >
              {deletingMode === 'trash' ? 'Movendo...' : `Mover ${count} para Lixeira`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface FolderPickerDialogProps {
  rootName: string;
  folderPaths: string[];
  selectedCount: number;
  onConfirm: (targetDirPath: string, operation: 'move' | 'copy') => Promise<void> | void;
  onCancel: () => void;
}

export function FolderPickerDialog({
  rootName,
  folderPaths,
  selectedCount,
  onConfirm,
  onCancel,
}: FolderPickerDialogProps) {
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [operation, setOperation] = useState<'move' | 'copy'>('move');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Organizar {selectedCount} {selectedCount === 1 ? 'item' : 'itens'}
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Escolha a pasta de destino dentro de &ldquo;{rootName}&rdquo;.
        </p>

        {/* Move vs Copy switch */}
        <div className="mt-4 flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setOperation('move')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              operation === 'move'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Mover para pasta
          </button>
          <button
            type="button"
            onClick={() => setOperation('copy')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              operation === 'copy'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Copiar para pasta
          </button>
        </div>

        {/* Folder list */}
        <div className="mt-3 max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          <button
            type="button"
            onClick={() => setSelectedPath('')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left transition-colors ${
              selectedPath === ''
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <HardDrive className="w-4 h-4 shrink-0" />
            <span className="truncate">{rootName} (Raiz)</span>
          </button>
          {folderPaths.map((fp) => (
            <button
              key={fp}
              type="button"
              onClick={() => setSelectedPath(fp)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left transition-colors ${
                selectedPath === fp
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <Folder className="w-4 h-4 shrink-0 text-slate-400" />
              <span className="truncate font-mono text-[11px]">/{fp}</span>
            </button>
          ))}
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
            type="button"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              try {
                await onConfirm(selectedPath, operation);
              } finally {
                setSubmitting(false);
              }
            }}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
          >
            {submitting
              ? 'Processando...'
              : operation === 'move'
                ? 'Mover aqui'
                : 'Copiar aqui'}
          </button>
        </div>
      </div>
    </div>
  );
}
