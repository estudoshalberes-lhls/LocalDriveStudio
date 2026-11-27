import { useState } from 'react';
import { AlertTriangle, Copy, FileWarning, Replace, SkipForward } from 'lucide-react';
import { formatBytes } from '../utils/fileHelpers';

export type ConflictResolutionAction = 'replace' | 'keep-both' | 'skip';

export interface FileConflictPrompt {
  fileName: string;
  targetFolderLabel: string;
  sourceSize?: number;
  existingSize?: number;
  remainingCount: number;
  resolve: (choice: { action: ConflictResolutionAction; applyToAll: boolean }) => void;
}

interface FileConflictModalProps {
  conflict: FileConflictPrompt;
}

export function FileConflictModal({ conflict }: FileConflictModalProps) {
  const [applyToAll, setApplyToAll] = useState(false);

  const choose = (action: ConflictResolutionAction) => {
    conflict.resolve({ action, applyToAll });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Conflito de arquivo no destino"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start gap-3 bg-amber-50/70 dark:bg-amber-950/30">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Arquivo já existe no destino
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
              <span className="font-semibold font-mono">{conflict.fileName}</span> já existe em{' '}
              <span className="font-medium">{conflict.targetFolderLabel}</span>.
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {(typeof conflict.sourceSize === 'number' || typeof conflict.existingSize === 'number') && (
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                <div className="text-[10px] uppercase font-semibold text-slate-400">Origem</div>
                <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                  {typeof conflict.sourceSize === 'number' ? formatBytes(conflict.sourceSize) : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                <div className="text-[10px] uppercase font-semibold text-slate-400">Existente</div>
                <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                  {typeof conflict.existingSize === 'number' ? formatBytes(conflict.existingSize) : '—'}
                </div>
              </div>
            </div>
          )}

          {conflict.remainingCount > 1 && (
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Aplicar esta decisão aos próximos {conflict.remainingCount - 1} conflito(s)</span>
            </label>
          )}

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => choose('keep-both')}
              className="w-full h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Copy className="w-4 h-4" />
              <span>Manter ambos (renomear automaticamente)</span>
            </button>
            <button
              type="button"
              onClick={() => choose('replace')}
              className="w-full h-10 px-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Replace className="w-4 h-4" />
              <span>Substituir arquivo existente</span>
            </button>
            <button
              type="button"
              onClick={() => choose('skip')}
              className="w-full h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <SkipForward className="w-4 h-4" />
              <span>Pular este arquivo</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <FileWarning className="w-3.5 h-3.5 shrink-0" />
            <span>Nenhuma alteração é feita antes da sua confirmação.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
