import { createPortal } from 'react-dom';
import { Archive, Files, FolderInput, Share2, Star, Trash2, X, XCircle } from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface SelectionDetailsPanelProps {
  entries: LocalEntry[];
  headerSlot?: HTMLElement | null;
  overlayOnMobile?: boolean;
  canMutate: boolean;
  zipping: boolean;
  onClose: () => void;
  onShare: () => void;
  onDownloadZip: () => void;
  onMoveCopy: () => void;
  onFavorite: () => void;
  onDelete: () => void;
  onClear: () => void;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Details panel when more than one item is selected: every action applies to all. */
export function SelectionDetailsPanel({
  entries,
  headerSlot,
  overlayOnMobile,
  canMutate,
  zipping,
  onClose,
  onShare,
  onDownloadZip,
  onMoveCopy,
  onFavorite,
  onDelete,
  onClear,
}: SelectionDetailsPanelProps) {
  const files = entries.filter((e) => e.kind === 'file');
  const folders = entries.length - files.length;
  const fileBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  const counts = [files.length && plural(files.length, 'arquivo', 'arquivos'), folders && plural(folders, 'pasta', 'pastas')]
    .filter(Boolean)
    .join(' · ');

  const header = (
    <div className="flex items-center justify-between gap-1.5 px-3.5 h-12 border-b border-slate-200/75 dark:border-white/[0.07] shrink-0">
      <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 truncate">Detalhes</h2>
      <button
        type="button"
        onClick={onClose}
        className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
        aria-label="Fechar painel de detalhes"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  const action = (label: string, Icon: typeof Archive, onClick: () => void, extra = '', disabled = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40 ${extra || 'text-slate-700 dark:text-slate-200'}`}
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <aside
      className={`ld-details-mockup w-[420px] ld-details-panel ${overlayOnMobile ? 'ld-details-overlay' : ''} shrink-0 border-l ld-glass-panel-right flex flex-col min-h-0`}
      aria-label="Detalhes, pré-visualização e atividade"
    >
      {headerSlot ? createPortal(header, headerSlot) : header}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="flex flex-col items-center text-center gap-1 py-4">
          <Files className="w-10 h-10 text-blue-500" aria-hidden="true" />
          <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            {entries.length} itens selecionados
          </p>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">{counts}</p>
          {files.length > 0 && (
            <p className="text-[13px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatBytes(fileBytes)}{folders > 0 ? ' em arquivos, sem contar as pastas' : ''}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onShare}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
        >
          <Share2 className="w-4 h-4" aria-hidden="true" />
          Compartilhar
        </button>

        <ul className="space-y-0.5">
          <li>{action(zipping ? 'Compactando…' : 'Baixar .ZIP', Archive, onDownloadZip, '', zipping)}</li>
          {canMutate && <li>{action('Mover / copiar', FolderInput, onMoveCopy)}</li>}
          <li>{action('Favoritar', Star, onFavorite)}</li>
          {canMutate && <li>{action('Excluir', Trash2, onDelete, 'text-red-600 dark:text-red-400')}</li>}
          <li>{action('Limpar seleção', XCircle, onClear)}</li>
        </ul>
      </div>
    </aside>
  );
}
