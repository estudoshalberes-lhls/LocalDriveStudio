import { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Calendar,
  Check,
  FileCode2,
  Folder,
  FolderTree,
  Loader2,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import {
  loadFolderRoutines,
  saveFolderRoutines,
} from '../services/storage';
import type { FolderOrganizeRoutine, LocalEntry } from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';

export type OrganizeRuleMode = 'category' | 'extension' | 'date';

export interface OrganizeFolderPlanGroup {
  folderName: string;
  files: LocalEntry[];
}

interface FolderOrganizerModalProps {
  workspaceKey?: string;
  currentFolderLabel: string;
  entries: LocalEntry[];
  onClose: () => void;
  onOrganize: (
    groups: OrganizeFolderPlanGroup[],
    mode: OrganizeRuleMode
  ) => Promise<void>;
}

const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2']);

function getCategoryFolderName(entry: LocalEntry): string {
  const ext = entry.extension.toLowerCase();
  if (ARCHIVE_EXTS.has(ext)) return 'Compactados';
  switch (entry.category) {
    case 'document':
      return 'Documentos';
    case 'spreadsheet':
      return 'Planilhas';
    case 'pdf':
      return 'PDFs';
    case 'media':
      return 'Imagens e Mídia';
    case 'text':
      return 'Texto e Código';
    default:
      return 'Outros';
  }
}

function getExtensionFolderName(entry: LocalEntry): string {
  const ext = entry.extension.trim().toUpperCase();
  return ext ? ext : 'SEM_EXTENSAO';
}

function getDateFolderName(entry: LocalEntry): string {
  const ts = entry.lastModified > 0 ? entry.lastModified : Date.now();
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}/${year}-${month}`;
}

function buildOrganizeGroups(
  directFiles: LocalEntry[],
  mode: OrganizeRuleMode,
  minAgeDays: number
): OrganizeFolderPlanGroup[] {
  const cutoffMs =
    minAgeDays > 0 ? Date.now() - minAgeDays * 24 * 60 * 60 * 1000 : null;
  const grouped = new Map<string, LocalEntry[]>();
  for (const file of directFiles) {
    if (cutoffMs !== null && file.lastModified > 0 && file.lastModified > cutoffMs) {
      continue;
    }
    const folderName =
      mode === 'category'
        ? getCategoryFolderName(file)
        : mode === 'extension'
          ? getExtensionFolderName(file)
          : getDateFolderName(file);
    const bucket = grouped.get(folderName) ?? [];
    bucket.push(file);
    grouped.set(folderName, bucket);
  }
  return Array.from(grouped.entries())
    .map(([folderName, files]) => ({ folderName, files }))
    .sort(
      (a, b) =>
        b.files.length - a.files.length ||
        a.folderName.localeCompare(b.folderName)
    );
}

const MODE_LABELS: Record<OrganizeRuleMode, string> = {
  category: 'Categoria',
  extension: 'Extensão',
  date: 'Ano / Mês',
};

export function FolderOrganizerModal({
  workspaceKey,
  currentFolderLabel,
  entries,
  onClose,
  onOrganize,
}: FolderOrganizerModalProps) {
  const [mode, setMode] = useState<OrganizeRuleMode>('category');
  const [minAgeDays, setMinAgeDays] = useState<number>(0);
  const [disabledFolders, setDisabledFolders] = useState<Set<string>>(
    () => new Set()
  );
  const [routines, setRoutines] = useState<FolderOrganizeRoutine[]>([]);
  const [routineName, setRoutineName] = useState('');
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!workspaceKey) return;
    let cancelled = false;
    void loadFolderRoutines(workspaceKey).then((list) => {
      if (!cancelled) setRoutines(list);
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceKey]);

  const directFiles = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );

  const plannedGroups = useMemo<OrganizeFolderPlanGroup[]>(
    () => buildOrganizeGroups(directFiles, mode, minAgeDays),
    [directFiles, minAgeDays, mode]
  );

  const activeGroups = useMemo(
    () => plannedGroups.filter((g) => !disabledFolders.has(g.folderName)),
    [disabledFolders, plannedGroups]
  );

  const totalFilesToMove = useMemo(
    () => activeGroups.reduce((sum, g) => sum + g.files.length, 0),
    [activeGroups]
  );

  const toggleGroup = (folderName: string) => {
    setDisabledFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderName)) next.delete(folderName);
      else next.add(folderName);
      return next;
    });
  };

  const handleSaveRoutine = () => {
    if (!workspaceKey) return;
    const trimmed =
      routineName.trim() ||
      `${MODE_LABELS[mode]}${minAgeDays > 0 ? ` (> ${minAgeDays}d)` : ''}`;
    const created: FolderOrganizeRoutine = {
      id: `rt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      mode,
      minAgeDays,
      createdAt: Date.now(),
    };
    const next = [created, ...routines];
    setRoutines(next);
    setRoutineName('');
    void saveFolderRoutines(workspaceKey, next);
  };

  const handleDeleteRoutine = (routineId: string) => {
    if (!workspaceKey) return;
    const next = routines.filter((r) => r.id !== routineId);
    setRoutines(next);
    void saveFolderRoutines(workspaceKey, next);
  };

  const handleRunRoutine = async (routine: FolderOrganizeRoutine) => {
    if (running) return;
    const groups = buildOrganizeGroups(
      directFiles,
      routine.mode,
      routine.minAgeDays
    );
    if (groups.length === 0) return;
    setRunning(true);
    try {
      await onOrganize(groups, routine.mode);
      if (workspaceKey) {
        const updated = routines.map((r) =>
          r.id === routine.id ? { ...r, lastRunAt: Date.now() } : r
        );
        setRoutines(updated);
        void saveFolderRoutines(workspaceKey, updated);
      }
      onClose();
    } finally {
      setRunning(false);
    }
  };

  const handleConfirm = async () => {
    if (running || activeGroups.length === 0) return;
    setRunning(true);
    try {
      await onOrganize(activeGroups, mode);
      onClose();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Organizador automático de pasta"
      onClick={running ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FolderTree className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Arrumar pasta e Rotinas salvas
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {currentFolderLabel} · {directFiles.length}{' '}
                {directFiles.length === 1 ? 'arquivo solto' : 'arquivos soltos'}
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
          {/* Saved Routines */}
          {workspaceKey && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Rotinas de pasta salvas
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={routineName}
                    onChange={(e) => setRoutineName(e.target.value)}
                    placeholder="Nome da rotina..."
                    disabled={running}
                    className="h-7 w-40 px-2.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleSaveRoutine}
                    className="h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>Salvar regra atual</span>
                  </button>
                </div>
              </div>

              {routines.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Configure abaixo o agrupamento e idade mínima e clique em &ldquo;Salvar regra atual&rdquo; para reaplicar com 1 clique no futuro.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {routines.map((rt) => {
                    const matchCount = buildOrganizeGroups(
                      directFiles,
                      rt.mode,
                      rt.minAgeDays
                    ).reduce((s, g) => s + g.files.length, 0);
                    return (
                      <div
                        key={rt.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {rt.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            {MODE_LABELS[rt.mode]}
                            {rt.minAgeDays > 0
                              ? ` · Mais antigos que ${rt.minAgeDays} dias`
                              : ' · Todos os arquivos'}
                            {rt.lastRunAt
                              ? ` · Última execução: ${formatDate(rt.lastRunAt)}`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={running || matchCount === 0}
                            onClick={() => void handleRunRoutine(rt)}
                            className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white whitespace-nowrap tabular-nums"
                          >
                            <Play className="w-3 h-3" />
                            <span>Executar ({matchCount})</span>
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => handleDeleteRoutine(rt.id)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            title="Remover rotina salva"
                            aria-label={`Remover rotina ${rt.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Rule Mode Selector */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Agrupar arquivos por
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span>Idade mínima:</span>
                <select
                  value={minAgeDays}
                  disabled={running}
                  onChange={(e) => {
                    setMinAgeDays(Number(e.target.value));
                    setDisabledFolders(new Set());
                  }}
                  className="h-7 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  <option value={0}>Qualquer data</option>
                  <option value={7}>Mais antigos que 7 dias</option>
                  <option value={30}>Mais antigos que 30 dias</option>
                  <option value={90}>Mais antigos que 90 dias</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  id: 'category' as const,
                  label: 'Categoria',
                  desc: 'Documentos, PDFs, Mídia...',
                  icon: <Folder className="w-3.5 h-3.5" />,
                },
                {
                  id: 'extension' as const,
                  label: 'Extensão',
                  desc: 'PDF, PNG, DOCX...',
                  icon: <FileCode2 className="w-3.5 h-3.5" />,
                },
                {
                  id: 'date' as const,
                  label: 'Ano / Mês',
                  desc: '2026/2026-11...',
                  icon: <Calendar className="w-3.5 h-3.5" />,
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setMode(opt.id);
                    setDisabledFolders(new Set());
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    mode === opt.id
                      ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {opt.icon}
                    <span>{opt.label}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Preview of destination subfolders */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Prévia das subpastas que serão criadas
              </span>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {activeGroups.length}{' '}
                {activeGroups.length === 1 ? 'pasta' : 'pastas'} ·{' '}
                {totalFilesToMove}{' '}
                {totalFilesToMove === 1 ? 'arquivo' : 'arquivos'}
              </span>
            </div>

            {plannedGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Não há arquivos correspondentes nesta pasta para organizar.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 max-h-60 overflow-y-auto">
                {plannedGroups.map((group) => {
                  const checked = !disabledFolders.has(group.folderName);
                  const totalBytes = group.files.reduce(
                    (sum, f) => sum + f.size,
                    0
                  );
                  return (
                    <label
                      key={group.folderName}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-white dark:hover:bg-slate-900/70 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={running}
                          onChange={() => toggleGroup(group.folderName)}
                          className="w-4 h-4 rounded accent-blue-600 shrink-0"
                        />
                        <Folder className="w-4 h-4 text-blue-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            /{group.folderName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {group.files
                              .slice(0, 3)
                              .map((f) => f.name)
                              .join(', ')}
                            {group.files.length > 3
                              ? ` e +${group.files.length - 3}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {group.files.length}{' '}
                          {group.files.length === 1 ? 'item' : 'itens'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {formatBytes(totalBytes)}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Suporta desfazer (Undo) logo após concluir.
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
              disabled={running || totalFilesToMove === 0}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {running
                  ? 'Organizando...'
                  : `Organizar ${totalFilesToMove} ${
                      totalFilesToMove === 1 ? 'arquivo' : 'arquivos'
                    }`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
