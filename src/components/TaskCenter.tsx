import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import type { BackgroundTask } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface TaskCenterProps {
  tasks: BackgroundTask[];
  onCancelTask: (taskId: string) => void;
  onTogglePauseTask?: (taskId: string) => void;
  onPrioritizeTask?: (taskId: string) => void;
  onDismissTask: (taskId: string) => void;
  onClearFinished: () => void;
  onAutoArchiveFinished?: () => void;
  verifyIntegrityEnabled?: boolean;
  onToggleVerifyIntegrity?: () => void;
  oneFileAtATime?: boolean;
  onToggleOneFileAtATime?: () => void;
  autoCloseDelayMs?: number;
  bottomOffsetClass?: string;
}

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return '<1s';
  if (seconds < 60) return `~${Math.ceil(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins < 60) return `~${mins}m ${String(secs).padStart(2, '0')}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `~${hours}h ${String(remMins).padStart(2, '0')}m`;
}

export function TaskCenter({
  tasks,
  onCancelTask,
  onTogglePauseTask,
  onPrioritizeTask,
  onDismissTask,
  onClearFinished,
  onAutoArchiveFinished,
  verifyIntegrityEnabled = false,
  onToggleVerifyIntegrity,
  oneFileAtATime = false,
  onToggleOneFileAtATime,
  autoCloseDelayMs = 1800,
  bottomOffsetClass = 'bottom-4',
}: TaskCenterProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);

  const activeCount = tasks.filter(
    (t) =>
      t.status === 'running' ||
      t.status === 'queued' ||
      t.status === 'paused'
  ).length;
  const pausedCount = tasks.filter((t) => t.status === 'paused').length;
  const hasErrorTask = tasks.some((t) => t.status === 'error');
  const prevActiveCountRef = useRef(activeCount);

  useEffect(() => {
    if (activeCount > prevActiveCountRef.current) {
      setCollapsed(false);
    }
    prevActiveCountRef.current = activeCount;
  }, [activeCount]);

  // Auto-close popup after all operations finish (paused while user hovers)
  useEffect(() => {
    if (tasks.length === 0 || activeCount > 0 || hovered) return;
    const delay = hasErrorTask
      ? Math.max(autoCloseDelayMs, 3200)
      : autoCloseDelayMs;
    const timer = window.setTimeout(() => {
      if (onAutoArchiveFinished) {
        onAutoArchiveFinished();
      } else {
        onClearFinished();
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    tasks.length,
    activeCount,
    hovered,
    hasErrorTask,
    autoCloseDelayMs,
    onAutoArchiveFinished,
    onClearFinished,
  ]);

  if (tasks.length === 0) return null;

  const finishedCount = tasks.length - activeCount;

  return (
    <section
      aria-label="Central de progresso e tarefas em tempo real"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`${bottomOffsetClass === 'inline' ? 'relative w-full pointer-events-auto' : `fixed ${bottomOffsetClass} right-4 z-40 w-[360px] max-w-[calc(100vw-2rem)]`} rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden`}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-2 min-w-0 text-left flex-1"
        >
          {activeCount > 0 ? (
            pausedCount === activeCount ? (
              <Pause className="w-4 h-4 text-amber-500 shrink-0" />
            ) : (
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
            )
          ) : hasErrorTask ? (
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate tabular-nums">
              {activeCount > 0
                ? pausedCount === activeCount
                  ? `${pausedCount} ${pausedCount === 1 ? 'transferência pausada' : 'transferências pausadas'}`
                  : `${activeCount} ${activeCount === 1 ? 'operação em andamento' : 'operações em andamento'}`
                : 'Operações concluídas'}
            </span>
            {activeCount === 0 && (
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {hovered
                  ? 'Salvo no histórico · tire o mouse para fechar'
                  : 'Salvo no histórico · fechando automaticamente...'}
              </span>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {onToggleOneFileAtATime && (
            <button
              type="button"
              onClick={onToggleOneFileAtATime}
              className={`px-1.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                oneFileAtATime
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700'
              }`}
              title="Copiar um arquivo por vez: mais rápido em HD externo e pen drive (vale para as próximas cópias)"
              aria-pressed={oneFileAtATime}
            >
              1 por vez
            </button>
          )}
          {onToggleVerifyIntegrity && (
            <button
              type="button"
              onClick={onToggleVerifyIntegrity}
              className={`p-1 rounded-md transition-colors ${
                verifyIntegrityEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700'
              }`}
              title={
                verifyIntegrityEnabled
                  ? 'Verificação SHA-256 pós-cópia ativa (clique para desativar)'
                  : 'Ativar verificação SHA-256 pós-cópia em novas transferências'
              }
              aria-label="Alternar verificação de integridade SHA-256"
              aria-pressed={verifyIntegrityEnabled}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
            </button>
          )}
          {finishedCount > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              className="px-2 py-1 text-[11px] font-medium rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors"
            >
              Fechar
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700"
            aria-label={collapsed ? 'Expandir progresso' : 'Recolher progresso'}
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
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {tasks.map((task, idx) => {
            const isPaused = task.status === 'paused';
            const isQueued = task.status === 'queued';
            const isRunning =
              task.status === 'running' || isQueued || isPaused;
            const clampedPct = Math.max(0, Math.min(100, Math.round(task.progress)));
            const hasByteTelemetry =
              typeof task.totalBytes === 'number' && task.totalBytes > 0;
            const hasItemTelemetry =
              typeof task.totalItems === 'number' && task.totalItems > 1;
            const transferred = Math.min(
              task.totalBytes ?? 0,
              task.bytesTransferred ?? 0
            );
            const resolvedEtaSeconds =
              typeof task.etaSeconds === 'number'
                ? task.etaSeconds
                : hasByteTelemetry &&
                    typeof task.speedBps === 'number' &&
                    task.speedBps > 0 &&
                    task.totalBytes! > transferred
                  ? (task.totalBytes! - transferred) / task.speedBps
                  : null;
            const etaLabel =
              !isPaused && resolvedEtaSeconds !== null && resolvedEtaSeconds > 0
                ? formatEta(resolvedEtaSeconds)
                : '';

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
                    ) : isPaused ? (
                      <Pause className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    ) : (
                      <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {task.title}
                        </p>
                        {task.verified && (
                          <span
                            title="Integridade SHA-256 verificada após a cópia"
                            className="inline-flex items-center text-emerald-600 dark:text-emerald-400 shrink-0"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                      {(task.currentItemName || task.detail) && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {isPaused
                            ? `Pausado · ${task.currentItemName || task.detail}`
                            : isRunning && task.currentItemName
                              ? task.currentItemName
                              : task.detail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        task.status === 'done'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : isPaused
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {clampedPct}%
                    </span>
                    {isQueued && idx > 0 && onPrioritizeTask && (
                      <button
                        type="button"
                        onClick={() => onPrioritizeTask(task.id)}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 transition-colors"
                        title="Mover para o topo da fila"
                        aria-label="Priorizar tarefa na fila"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                    )}
                    {isRunning && task.pausable && onTogglePauseTask && (
                      <button
                        type="button"
                        onClick={() => onTogglePauseTask(task.id)}
                        className={`p-1 rounded border transition-colors ${
                          isPaused
                            ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title={isPaused ? 'Retomar transferência' : 'Pausar transferência'}
                        aria-label={isPaused ? 'Retomar transferência' : 'Pausar transferência'}
                      >
                        {isPaused ? (
                          <Play className="w-3 h-3 fill-current" />
                        ) : (
                          <Pause className="w-3 h-3" />
                        )}
                      </button>
                    )}
                    {isRunning && task.cancellable ? (
                      <button
                        type="button"
                        onClick={() => onCancelTask(task.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-700 hover:border-red-200 dark:hover:bg-red-950/50 dark:hover:text-red-400 transition-colors"
                        title="Cancelar operação"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>Parar</span>
                      </button>
                    ) : !isRunning ? (
                      <button
                        type="button"
                        onClick={() => onDismissTask(task.id)}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Dispensar operação"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Real-time Progress Bar */}
                {(isRunning || task.status === 'done') && (
                  <div
                    role="progressbar"
                    aria-valuenow={clampedPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={task.title}
                    className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-150 ${
                        task.status === 'done'
                          ? 'bg-emerald-500 dark:bg-emerald-500'
                          : isPaused
                            ? 'bg-amber-500 dark:bg-amber-400'
                            : 'bg-blue-600 dark:bg-blue-500'
                      }`}
                      style={{
                        width: `${isRunning ? Math.max(3, clampedPct) : clampedPct}%`,
                      }}
                    />
                  </div>
                )}

                {/* Real-time transfer bytes / speed / ETA / items row */}
                {isRunning && (hasByteTelemetry || hasItemTelemetry) && (
                  <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    <span className="truncate">
                      {hasByteTelemetry
                        ? `${formatBytes(transferred)} / ${formatBytes(task.totalBytes!)}`
                        : `${task.completedItems ?? 0} / ${task.totalItems} itens`}
                      {hasByteTelemetry && hasItemTelemetry
                        ? ` · ${task.completedItems ?? 0}/${task.totalItems}`
                        : ''}
                    </span>
                    {isPaused ? (
                      <span className="shrink-0 text-amber-600 dark:text-amber-400 font-medium">
                        Pausado
                      </span>
                    ) : (
                      typeof task.speedBps === 'number' &&
                      task.speedBps > 0 && (
                        <span className="shrink-0 text-blue-600 dark:text-blue-400">
                          {formatBytes(task.speedBps)}/s
                          {etaLabel ? ` · ${etaLabel}` : ''}
                        </span>
                      )
                    )}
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
