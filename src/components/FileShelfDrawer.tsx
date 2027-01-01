import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronUp,
  Copy,
  FileStack,
  FolderInput,
  Inbox,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface FileShelfDrawerProps {
  /** Top-bar toggle: off hides the tray (items are kept). */
  enabled?: boolean;
  items: LocalEntry[];
  currentFolderLabel: string;
  canMutate: boolean;
  /** Increment to open the drawer (from Mais ferramentas / menus). */
  openSignal?: number;
  bottomOffsetClass?: string;
  /** Horizontal offset so the tray clears the desktop sidebar. */
  leftOffsetClass?: string;
  onAddPaths: (paths: string[]) => void;
  onRemovePath: (path: string) => void;
  onClear: () => void;
  onMoveAllHere: () => void;
  onCopyAllHere: () => void;
  onZipAll: () => void;
  onBuildPdfDossier: () => void;
  onSanitizeAll: () => void;
}

export function FileShelfDrawer({
  enabled = true,
  items,
  currentFolderLabel,
  canMutate,
  openSignal = 0,
  bottomOffsetClass = 'bottom-5',
  leftOffsetClass = 'left-4',
  onAddPaths,
  onRemovePath,
  onClear,
  onMoveAllHere,
  onCopyAllHere,
  onZipAll,
  onBuildPdfDossier,
  onSanitizeAll,
}: FileShelfDrawerProps) {
  const [expanded, setExpanded] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Only an explicit open action expands the tray. A remount (leaving a
  // viewer, switching section/Drive) must keep the state the user left:
  // the signal value from before must not reopen it on its own.
  const seenOpenSignalRef = useRef(openSignal);
  useEffect(() => {
    if (openSignal !== seenOpenSignalRef.current) {
      seenOpenSignalRef.current = openSignal;
      if (openSignal > 0) setExpanded(true);
    }
  }, [openSignal]);

  if (!enabled) return null;

  const totalBytes = items.reduce(
    (acc, item) => acc + (item.kind === 'file' ? item.size : 0),
    0
  );

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('application/x-localdrive-paths')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = () => {
    setDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const raw = e.dataTransfer.getData('application/x-localdrive-paths');
    if (!raw) return;
    e.preventDefault();
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const paths = parsed.filter((x): x is string => typeof x === 'string');
        if (paths.length > 0) {
          onAddPaths(paths);
          setExpanded(true);
        }
      }
    } catch {
      // Ignore invalid payload
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`fixed ${leftOffsetClass} ${bottomOffsetClass} z-30 transition-all`}
    >
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl border shadow-lg text-xs font-medium transition-all ${
            dragOver
              ? 'border-blue-500 bg-blue-600 text-white scale-105'
              : items.length > 0
                ? 'border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:border-blue-500'
                : 'border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
          title="Prateleira de arquivos: arraste arquivos de pastas diferentes para cá e mova/copie/compacte tudo junto"
        >
          <Inbox
            className={`w-4 h-4 shrink-0 ${
              dragOver
                ? 'text-white'
                : items.length > 0
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-400'
            }`}
          />
          <span className="whitespace-nowrap">
            {dragOver
              ? 'Solte na Prateleira'
              : items.length > 0
                ? `Prateleira · ${items.length} ${items.length === 1 ? 'item' : 'itens'}`
                : 'Prateleira'}
          </span>
          {items.length > 0 && !dragOver && (
            <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {formatBytes(totalBytes)}
            </span>
          )}
          <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
        </button>
      ) : (
        <div
          className={`w-[340px] sm:w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border shadow-2xl overflow-hidden flex flex-col bg-white dark:bg-slate-900 ${
            dragOver
              ? 'border-blue-500 ring-2 ring-blue-500/30'
              : 'border-slate-200 dark:border-slate-700'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <Inbox className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Prateleira de arquivos
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {items.length} {items.length === 1 ? 'item' : 'itens'} ·{' '}
                  {formatBytes(totalBytes)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={onClear}
                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors"
                  title="Limpar prateleira"
                  aria-label="Limpar prateleira"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors"
                title="Recolher prateleira"
                aria-label="Recolher prateleira"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Items list or Drop Zone */}
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Inbox className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {dragOver
                    ? 'Solte aqui para guardar na prateleira'
                    : 'Arraste arquivos para cá'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Colete arquivos de várias pastas enquanto navega e mova, copie
                  ou compacte tudo de uma vez.
                </p>
              </div>
            ) : (
              items.map((item) => (
                <div
                  key={item.path}
                  className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FileTypeIcon
                      category={item.category}
                      extension={item.extension}
                      className="w-4 h-4 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {item.parentPath || 'Raiz'} ·{' '}
                        {item.kind === 'directory'
                          ? 'Pasta'
                          : formatBytes(item.size)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemovePath(item.path)}
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                    aria-label={`Remover ${item.name} da prateleira`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Actions footer */}
          {items.length > 0 && (
            <div className="p-3 bg-slate-50/90 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Destino atual:{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {currentFolderLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!canMutate}
                  onClick={onMoveAllHere}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <FolderInput className="w-3.5 h-3.5 shrink-0" />
                  <span>Mover aqui</span>
                </button>
                <button
                  type="button"
                  disabled={!canMutate}
                  onClick={onCopyAllHere}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Copiar aqui</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onZipAll}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <Archive className="w-3 h-3 shrink-0" />
                  <span>ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={onBuildPdfDossier}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <FileStack className="w-3 h-3 shrink-0" />
                  <span>Dossiê PDF</span>
                </button>
                <button
                  type="button"
                  onClick={onSanitizeAll}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>Sanitizar</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
