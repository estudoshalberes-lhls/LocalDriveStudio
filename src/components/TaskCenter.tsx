import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import type { BackgroundTask } from '../types/files';

interface TaskCenterProps {
  tasks: BackgroundTask[];
  onCancelTask: (taskId: string) => void;
  onDismissTask: (taskId: string) => void;
  onClearFinished: () => void;
}

export function TaskCenter({
  tasks,
  onCancelTask,
  onDismissTask,
  onClearFinished,
}: TaskCenterProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) => t.status === 'running' || t.status === 'queued'
  ).length;
  const finishedCount = tasks.length - activeCount;

  return (
    <section
      aria-label="Central de tarefas em segundo plano"
      className="fixed bottom-4 right-4 z-40 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-2 min-w-0 text-left flex-1"
        >
          {activeCount > 0 ? (
            <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          )}
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {activeCount > 0
              ? `${activeCount} ${activeCount === 1 ? 'tarefa em andamento' : 'tarefas em andamento'}`
              : 'Tarefas concluídas'}
          </span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {finishedCount > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="px-2 py-1 text-[11px] font-medium rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors"
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700"
            aria-label={collapsed ? 'Expandir tarefas' : 'Recolher tarefas'}
          >
            {collapsed ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {tasks.map((task) => {
            const isRunning =
              task.status === 'running' || task.status === 'queued';
            return (
              <div key={task.id} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {task.status === 'done' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : task.status === 'error' ? (
                      <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    ) : task.status === 'cancelled' ? (
                      <XCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    ) : (
                      <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </p>
                      {task.detail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {task.detail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isRunning && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {Math.round(task.progress)}%
                      </span>
                    )}
                    {isRunning && task.cancellable ? (
                      <button
                        type="button"
                        onClick={() => onCancelTask(task.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-700 hover:border-red-200 dark:hover:bg-red-950/50 dark:hover:text-red-400 transition-colors"
                        title="Cancelar tarefa"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>Parar</span>
                      </button>
                    ) : !isRunning ? (
                      <button
                        type="button"
                        onClick={() => onDismissTask(task.id)}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Dispensar tarefa"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {isRunning && (
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600 dark:bg-blue-500 transition-[width] duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, task.progress))}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
