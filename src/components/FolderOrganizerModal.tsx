import { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderTree,
  HardDrive,
  Layers,
  Loader2,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildOrganizeGroups,
  DEFAULT_CUSTOM_RULES,
  MODE_LABELS,
  sanitizeFolderSubpath,
  type OrganizeExecutionOptions,
  type OrganizeFolderPlanGroup,
} from '../services/folderOrganizer';
import {
  loadFolderRoutines,
  saveFolderRoutines,
} from '../services/storage';
import {
  loadWatchedFolderRules,
  saveWatchedFolderRules,
  type WatchedFolderRule,
} from '../services/watchedFolders';
import type {
  CustomOrganizeRule,
  ExtensionFolderFormat,
  FolderOrganizeRoutine,
  LocalEntry,
  OrganizeConflictMode,
  OrganizeOperationMode,
  OrganizeRuleMode,
  OrganizeScope,
} from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';

export type {
  OrganizeExecutionOptions,
  OrganizeFolderPlanGroup,
} from '../services/folderOrganizer';
export type { OrganizeRuleMode } from '../types/files';

interface FolderOrganizerModalProps {
  workspaceKey?: string;
  currentFolderPath?: string;
  currentFolderLabel: string;
  entries: LocalEntry[];
  allWorkspaceEntries?: LocalEntry[];
  selectedEntries?: LocalEntry[];
  onClose: () => void;
  onOrganize: (
    groups: OrganizeFolderPlanGroup[],
    options: OrganizeExecutionOptions
  ) => Promise<void>;
  onWatchedRulesChanged?: (rules: WatchedFolderRule[]) => void;
}

export function FolderOrganizerModal({
  workspaceKey,
  currentFolderPath = '',
  currentFolderLabel,
  entries,
  allWorkspaceEntries = [],
  selectedEntries = [],
  onClose,
  onOrganize,
  onWatchedRulesChanged,
}: FolderOrganizerModalProps) {
  const selectedDirectFiles = useMemo(
    () => selectedEntries.filter((e) => e.kind === 'file'),
    [selectedEntries]
  );

  const [scope, setScope] = useState<OrganizeScope>(() =>
    selectedDirectFiles.length > 0 ? 'selected' : 'current'
  );
  const [mode, setMode] = useState<OrganizeRuleMode>('type');
  const [extensionFormat, setExtensionFormat] =
    useState<ExtensionFolderFormat>('upper');
  const [minAgeDays, setMinAgeDays] = useState<number>(0);
  const [baseSubfolder, setBaseSubfolder] = useState('');
  const [operation, setOperation] = useState<OrganizeOperationMode>('move');
  const [conflictMode, setConflictMode] =
    useState<OrganizeConflictMode>('keep-both');
  const [ignoreAlreadyOrganized, setIgnoreAlreadyOrganized] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');

  const [customRules, setCustomRules] = useState<CustomOrganizeRule[]>(
    DEFAULT_CUSTOM_RULES
  );
  const [newRuleExts, setNewRuleExts] = useState('');
  const [newRuleFolder, setNewRuleFolder] = useState('');
  const [watchedRules, setWatchedRules] = useState<WatchedFolderRule[]>(() =>
    workspaceKey ? loadWatchedFolderRules(workspaceKey) : []
  );

  const persistWatchedRules = (next: WatchedFolderRule[]) => {
    setWatchedRules(next);
    if (workspaceKey) {
      saveWatchedFolderRules(workspaceKey, next);
    }
    onWatchedRulesChanged?.(next);
  };

  const handleCreateWatchedRule = () => {
    const cleanPath = sanitizeFolderSubpath(currentFolderPath);
    const rule: WatchedFolderRule = {
      id: `watch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Vigia: ${currentFolderLabel} (${MODE_LABELS[mode] ?? mode})`,
      folderPath: cleanPath,
      enabled: true,
      mode,
      extensionFormat,
      baseSubfolder: sanitizeFolderSubpath(baseSubfolder),
      operation,
      conflictMode,
      customRules: [...customRules],
      createdAt: Date.now(),
    };
    persistWatchedRules([rule, ...watchedRules]);
  };

  const [customFolderNames, setCustomFolderNames] = useState<
    Record<string, string>
  >({});
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const [editingFolderDraft, setEditingFolderDraft] = useState('');

  const [excludedFilePaths, setExcludedFilePaths] = useState<Set<string>>(
    () => new Set()
  );
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(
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

  const recursiveFiles = useMemo(() => {
    const cleanCurrent = sanitizeFolderSubpath(currentFolderPath);
    const pool =
      allWorkspaceEntries.length > 0 ? allWorkspaceEntries : entries;
    return pool.filter((e) => {
      if (e.kind !== 'file') return false;
      if (!cleanCurrent) return true;
      return (
        e.path === cleanCurrent || e.path.startsWith(`${cleanCurrent}/`)
      );
    });
  }, [allWorkspaceEntries, currentFolderPath, entries]);

  const sourceFiles = useMemo(() => {
    if (scope === 'selected' && selectedDirectFiles.length > 0) {
      return selectedDirectFiles;
    }
    if (scope === 'recursive') {
      return recursiveFiles;
    }
    return directFiles;
  }, [directFiles, recursiveFiles, scope, selectedDirectFiles]);

  const plannedGroups = useMemo<OrganizeFolderPlanGroup[]>(
    () =>
      buildOrganizeGroups({
        entries: sourceFiles,
        mode,
        minAgeDays,
        customRules,
        extensionFormat,
        baseSubfolder,
        customFolderNames,
        ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
        activeFolderPath: currentFolderPath,
        searchFilter,
      }),
    [
      baseSubfolder,
      currentFolderPath,
      customFolderNames,
      customRules,
      extensionFormat,
      ignoreAlreadyOrganized,
      minAgeDays,
      mode,
      searchFilter,
      sourceFiles,
    ]
  );

  const activeGroups = useMemo<OrganizeFolderPlanGroup[]>(() => {
    return plannedGroups
      .map((g) => ({
        ...g,
        files: g.files.filter((f) => !excludedFilePaths.has(f.path)),
      }))
      .filter((g) => g.files.length > 0);
  }, [excludedFilePaths, plannedGroups]);

  const totalMatchingFiles = useMemo(
    () => plannedGroups.reduce((sum, g) => sum + g.files.length, 0),
    [plannedGroups]
  );

  const totalFilesToProcess = useMemo(
    () => activeGroups.reduce((sum, g) => sum + g.files.length, 0),
    [activeGroups]
  );

  const toggleGroupSelection = (group: OrganizeFolderPlanGroup) => {
    const groupPaths = group.files.map((f) => f.path);
    const allGroupChecked = groupPaths.every((p) => !excludedFilePaths.has(p));
    setExcludedFilePaths((prev) => {
      const next = new Set(prev);
      if (allGroupChecked) {
        for (const p of groupPaths) next.add(p);
      } else {
        for (const p of groupPaths) next.delete(p);
      }
      return next;
    });
  };

  const toggleSingleFile = (filePath: string) => {
    setExcludedFilePaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const toggleExpandGroup = (groupKey: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const handleSelectAllMatching = () => {
    setExcludedFilePaths((prev) => {
      const next = new Set(prev);
      for (const g of plannedGroups) {
        for (const f of g.files) next.delete(f.path);
      }
      return next;
    });
  };

  const handleClearAllMatching = () => {
    setExcludedFilePaths((prev) => {
      const next = new Set(prev);
      for (const g of plannedGroups) {
        for (const f of g.files) next.add(f.path);
      }
      return next;
    });
  };

  const commitFolderRename = (groupKey: string) => {
    const cleaned = sanitizeFolderSubpath(editingFolderDraft);
    setEditingGroupKey(null);
    if (!cleaned) return;
    setCustomFolderNames((prev) => ({ ...prev, [groupKey]: cleaned }));
  };

  const handleAddCustomRule = () => {
    const exts = newRuleExts
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
      .filter(Boolean);
    const targetFolder = sanitizeFolderSubpath(newRuleFolder);
    if (exts.length === 0 || !targetFolder) return;
    setCustomRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        extensions: Array.from(new Set(exts)),
        targetFolder,
      },
    ]);
    setNewRuleExts('');
    setNewRuleFolder('');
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
      customRules: mode === 'custom' ? customRules : undefined,
      baseSubfolder: sanitizeFolderSubpath(baseSubfolder) || undefined,
      extensionFormat: mode === 'extension' ? extensionFormat : undefined,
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
    const groups = buildOrganizeGroups({
      entries: sourceFiles,
      mode: routine.mode,
      minAgeDays: routine.minAgeDays,
      customRules: routine.customRules ?? customRules,
      extensionFormat: routine.extensionFormat ?? extensionFormat,
      baseSubfolder: routine.baseSubfolder ?? baseSubfolder,
      ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
      activeFolderPath: currentFolderPath,
    });
    if (groups.length === 0) return;
    setRunning(true);
    try {
      await onOrganize(groups, {
        mode: routine.mode,
        operation,
        conflictMode,
        baseSubfolder: routine.baseSubfolder ?? baseSubfolder,
      });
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
      await onOrganize(activeGroups, {
        mode,
        operation,
        conflictMode,
        baseSubfolder: sanitizeFolderSubpath(baseSubfolder) || undefined,
      });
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
      aria-label="Organizar arquivos automaticamente"
      onClick={running ? undefined : onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FolderTree className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Organizar arquivos por pasta
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                Destino: /{currentFolderLabel} · {sourceFiles.length}{' '}
                {sourceFiles.length === 1 ? 'arquivo disponível' : 'arquivos disponíveis'}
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

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Step 1: What to organize (Scope) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                1. O que você deseja organizar
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ignoreAlreadyOrganized}
                  disabled={running}
                  onChange={(e) => setIgnoreAlreadyOrganized(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-blue-600"
                />
                <span>Ignorar arquivos já na pasta certa</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  setScope('current');
                  setExcludedFilePaths(new Set());
                }}
                className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                  scope === 'current'
                    ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="text-xs font-semibold">Pasta atual</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {directFiles.length} {directFiles.length === 1 ? 'arquivo solto' : 'arquivos soltos'}
                </div>
              </button>

              <button
                type="button"
                disabled={running || selectedDirectFiles.length === 0}
                onClick={() => {
                  setScope('selected');
                  setExcludedFilePaths(new Set());
                }}
                className={`px-3 py-2 rounded-lg border text-left transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  scope === 'selected'
                    ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="text-xs font-semibold">Selecionados no painel</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {selectedDirectFiles.length > 0
                    ? `${selectedDirectFiles.length} selecionado(s)`
                    : 'Nenhum selecionado'}
                </div>
              </button>

              <button
                type="button"
                disabled={running || recursiveFiles.length === 0}
                onClick={() => {
                  setScope('recursive');
                  setExcludedFilePaths(new Set());
                }}
                className={`px-3 py-2 rounded-lg border text-left transition-colors disabled:opacity-45 ${
                  scope === 'recursive'
                    ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="text-xs font-semibold">Pasta + subpastas</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {recursiveFiles.length} {recursiveFiles.length === 1 ? 'arquivo total' : 'arquivos totais'}
                </div>
              </button>
            </div>
          </div>

          {/* Step 2: How to organize */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                2. Como organizar (cria uma pasta por grupo e move diretamente)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {mode === 'extension' && (
                  <select
                    value={extensionFormat}
                    disabled={running}
                    onChange={(e) => {
                      setExtensionFormat(e.target.value as ExtensionFolderFormat);
                      setCustomFolderNames({});
                    }}
                    aria-label="Formato do nome da pasta de extensão"
                    className="h-7 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <option value="upper">Nome: PDF, JPG...</option>
                    <option value="dot">Nome: .pdf, .jpg...</option>
                    <option value="descriptive">Nome: Arquivos PDF...</option>
                  </select>
                )}
                <select
                  value={minAgeDays}
                  disabled={running}
                  onChange={(e) => setMinAgeDays(Number(e.target.value))}
                  aria-label="Idade mínima dos arquivos"
                  className="h-7 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  <option value={0}>Idade: Qualquer data</option>
                  <option value={7}>Mais antigos que 7 dias</option>
                  <option value={30}>Mais antigos que 30 dias</option>
                  <option value={90}>Mais antigos que 90 dias</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                {
                  id: 'type' as const,
                  label: 'Tipo de Arquivo',
                  desc: 'Imagens, Vídeos, Áudios, PDFs...',
                  icon: <Sparkles className="w-3.5 h-3.5" />,
                },
                {
                  id: 'extension' as const,
                  label: 'Por Extensão',
                  desc: '1 pasta por extensão (.pdf...)',
                  icon: <FileCode2 className="w-3.5 h-3.5" />,
                },
                {
                  id: 'date' as const,
                  label: 'Ano / Mês',
                  desc: '2026/2026-11...',
                  icon: <Calendar className="w-3.5 h-3.5" />,
                },
                {
                  id: 'size' as const,
                  label: 'Tamanho',
                  desc: 'Pequenos, Médios, Grandes',
                  icon: <HardDrive className="w-3.5 h-3.5" />,
                },
                {
                  id: 'custom' as const,
                  label: 'Regras',
                  desc: 'Extensão → Pasta',
                  icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setMode(opt.id);
                    setCustomFolderNames({});
                    setExcludedFilePaths(new Set());
                  }}
                  className={`p-2.5 rounded-xl border text-left transition-colors ${
                    mode === opt.id
                      ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    {opt.icon}
                    <span className="truncate">{opt.label}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>

            {/* Destination & behavior bar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
              <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-medium">Pasta raiz de destino (opcional)</span>
                <input
                  type="text"
                  value={baseSubfolder}
                  disabled={running}
                  onChange={(e) => setBaseSubfolder(e.target.value)}
                  placeholder="Vazio = criar aqui (ou ex.: Organizados)"
                  className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-medium">Ação nos arquivos</span>
                <select
                  value={operation}
                  disabled={running}
                  onChange={(e) =>
                    setOperation(e.target.value as OrganizeOperationMode)
                  }
                  className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                >
                  <option value="move">Mover diretamente para as pastas</option>
                  <option value="copy">Copiar (manter originais)</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="font-medium">Se já existir arquivo igual</span>
                <select
                  value={conflictMode}
                  disabled={running}
                  onChange={(e) =>
                    setConflictMode(e.target.value as OrganizeConflictMode)
                  }
                  className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                >
                  <option value="keep-both">Renomear automático (cópia)</option>
                  <option value="skip">Pular arquivo existente</option>
                  <option value="replace">Substituir destino</option>
                </select>
              </label>
            </div>
          </div>

          {/* Custom Rules Editor */}
          {mode === 'custom' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Regras personalizadas (extensão → subpasta)
                </span>
                <span className="text-[10px] text-slate-400">
                  Separe extensões por vírgula
                </span>
              </div>

              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {customRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 truncate">
                        {rule.extensions.map((e) => `.${e}`).join(', ')}
                      </span>
                      <span className="text-slate-400 shrink-0">→</span>
                      <span className="font-medium text-blue-700 dark:text-blue-300 truncate">
                        /{rule.targetFolder}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() =>
                        setCustomRules((prev) =>
                          prev.filter((r) => r.id !== rule.id)
                        )
                      }
                      className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                      title="Remover regra"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={newRuleExts}
                  onChange={(e) => setNewRuleExts(e.target.value)}
                  placeholder="Ex.: zip, rar, 7z"
                  disabled={running}
                  className="h-8 flex-1 min-w-[130px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={newRuleFolder}
                  onChange={(e) => setNewRuleFolder(e.target.value)}
                  placeholder="Pasta destino (ex.: Compactados)"
                  disabled={running}
                  className="h-8 flex-1 min-w-[160px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <button
                  type="button"
                  disabled={running || !newRuleExts.trim() || !newRuleFolder.trim()}
                  onClick={handleAddCustomRule}
                  className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Interactive Preview (Groups & Individual Files + Inline Folder Rename) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  3. Prévia das pastas e seleção fina
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ({activeGroups.length}{' '}
                  {activeGroups.length === 1 ? 'pasta' : 'pastas'} ·{' '}
                  {totalFilesToProcess} de {totalMatchingFiles}{' '}
                  {totalFilesToProcess === 1 ? 'arquivo' : 'arquivos'})
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    placeholder="Filtrar arquivos..."
                    disabled={running}
                    className="h-7 w-36 pl-6 pr-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={running || plannedGroups.length === 0}
                  onClick={handleSelectAllMatching}
                  className="h-7 px-2 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Todos
                </button>
                <button
                  type="button"
                  disabled={running || totalFilesToProcess === 0}
                  onClick={handleClearAllMatching}
                  className="h-7 px-2 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Limpar
                </button>
              </div>
            </div>

            {plannedGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Não há arquivos correspondentes para organizar com os critérios atuais.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 max-h-64 overflow-y-auto">
                {plannedGroups.map((group) => {
                  const selectedInGroup = group.files.filter(
                    (f) => !excludedFilePaths.has(f.path)
                  );
                  const allChecked =
                    group.files.length > 0 &&
                    selectedInGroup.length === group.files.length;
                  const someChecked =
                    selectedInGroup.length > 0 && !allChecked;
                  const isExpanded = expandedGroups.has(group.groupKey);
                  const isEditing = editingGroupKey === group.groupKey;
                  const totalBytes = selectedInGroup.reduce(
                    (sum, f) => sum + f.size,
                    0
                  );

                  return (
                    <div key={group.groupKey} className="bg-transparent">
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => toggleExpandGroup(group.groupKey)}
                            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                            title={
                              isExpanded
                                ? 'Recolher lista de arquivos'
                                : 'Expandir para marcar arquivos individualmente'
                            }
                            aria-label={`Expandir pasta ${group.folderName}`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </button>

                          <input
                            type="checkbox"
                            checked={allChecked}
                            ref={(el) => {
                              if (el) el.indeterminate = someChecked;
                            }}
                            disabled={running}
                            onChange={() => toggleGroupSelection(group)}
                            className="w-4 h-4 rounded accent-blue-600 shrink-0 cursor-pointer"
                            aria-label={`Selecionar todos em ${group.folderName}`}
                          />

                          <Folder className="w-4 h-4 text-blue-500 shrink-0" />

                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  commitFolderRename(group.groupKey);
                                }}
                                className="flex items-center gap-1"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingFolderDraft}
                                  onChange={(e) =>
                                    setEditingFolderDraft(e.target.value)
                                  }
                                  onBlur={() =>
                                    commitFolderRename(group.groupKey)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setEditingGroupKey(null);
                                    }
                                  }}
                                  className="h-6 px-2 text-xs rounded border border-blue-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none"
                                />
                              </form>
                            ) : (
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  /{group.folderName}
                                </span>
                                <button
                                  type="button"
                                  disabled={running}
                                  onClick={() => {
                                    setEditingGroupKey(group.groupKey);
                                    setEditingFolderDraft(
                                      customFolderNames[group.groupKey] ??
                                        group.groupKey
                                    );
                                  }}
                                  className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 shrink-0"
                                  title="Personalizar nome desta pasta de destino"
                                  aria-label={`Renomear pasta ${group.folderName}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              </div>
                            )}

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
                            {selectedInGroup.length}/{group.files.length}{' '}
                            {group.files.length === 1 ? 'item' : 'itens'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {formatBytes(totalBytes)}
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pl-11 pr-3 pb-2 space-y-1 bg-white/50 dark:bg-slate-900/40">
                          {group.files.map((file) => {
                            const checked = !excludedFilePaths.has(file.path);
                            return (
                              <label
                                key={file.path}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer text-xs"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={running}
                                    onChange={() => toggleSingleFile(file.path)}
                                    className="w-3.5 h-3.5 rounded accent-blue-600 shrink-0"
                                  />
                                  <span className="truncate text-slate-700 dark:text-slate-200">
                                    {file.name}
                                  </span>
                                  {file.parentPath !==
                                    sanitizeFolderSubpath(currentFolderPath) && (
                                    <span className="text-[10px] font-mono text-slate-400 truncate">
                                      ({file.parentPath || 'Raiz'})
                                    </span>
                                  )}
                                </span>
                                <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                                  {formatBytes(file.size)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Saved Routines (Collapsible-like compact section) */}
          {workspaceKey && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Rotinas salvas</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={routineName}
                    onChange={(e) => setRoutineName(e.target.value)}
                    placeholder="Nome da rotina..."
                    disabled={running}
                    className="h-7 w-36 px-2.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleSaveRoutine}
                    className="h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>Salvar modelo</span>
                  </button>
                </div>
              </div>

              {routines.length > 0 && (
                <div className="space-y-1.5 max-h-28 overflow-y-auto">
                  {routines.map((rt) => {
                    const matchCount = buildOrganizeGroups({
                      entries: sourceFiles,
                      mode: rt.mode,
                      minAgeDays: rt.minAgeDays,
                      customRules: rt.customRules ?? customRules,
                      extensionFormat: rt.extensionFormat ?? extensionFormat,
                      baseSubfolder: rt.baseSubfolder ?? baseSubfolder,
                      ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
                      activeFolderPath: currentFolderPath,
                    }).reduce((s, g) => s + g.files.length, 0);
                    return (
                      <div
                        key={rt.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {rt.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            {MODE_LABELS[rt.mode] ?? rt.mode}
                            {rt.baseSubfolder ? ` · /${rt.baseSubfolder}` : ''}
                            {rt.minAgeDays > 0
                              ? ` · > ${rt.minAgeDays}d`
                              : ''}
                            {rt.lastRunAt
                              ? ` · Executado em ${formatDate(rt.lastRunAt)}`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => {
                              setMode(rt.mode);
                              setMinAgeDays(rt.minAgeDays);
                              setBaseSubfolder(rt.baseSubfolder ?? '');
                              if (rt.extensionFormat) {
                                setExtensionFormat(rt.extensionFormat);
                              }
                              if (rt.customRules && rt.customRules.length > 0) {
                                setCustomRules(rt.customRules);
                              }
                              setExcludedFilePaths(new Set());
                            }}
                            className="h-6 px-2 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Carregar
                          </button>
                          <button
                            type="button"
                            disabled={running || matchCount === 0}
                            onClick={() => void handleRunRoutine(rt)}
                            className="h-6 px-2 inline-flex items-center gap-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white tabular-nums"
                          >
                            <Play className="w-2.5 h-2.5" />
                            <span>Executar ({matchCount})</span>
                          </button>
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => handleDeleteRoutine(rt.id)}
                            className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            title="Remover rotina salva"
                            aria-label={`Remover rotina ${rt.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Watched Folder Auto-Rules (Pasta Vigiada) */}
          {workspaceKey && (
            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Pasta Vigiada (Auto-Regras em Tempo Real)</span>
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Sempre que novos arquivos entrarem em "{currentFolderLabel}",
                    o monitor aplica esta regra automaticamente.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={running}
                  onClick={handleCreateWatchedRule}
                  className="h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ativar vigia nesta pasta</span>
                </button>
              </div>

              {watchedRules.length > 0 && (
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {watchedRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {rule.name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                          Pasta: /{rule.folderPath || 'Raiz'} ·{' '}
                          {MODE_LABELS[rule.mode] ?? rule.mode}
                          {rule.baseSubfolder ? ` · /${rule.baseSubfolder}` : ''}
                          {rule.lastRunAt
                            ? ` · Última ação: ${formatDate(rule.lastRunAt)}`
                            : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            persistWatchedRules(
                              watchedRules.map((r) =>
                                r.id === rule.id
                                  ? { ...r, enabled: !r.enabled }
                                  : r
                              )
                            )
                          }
                          className={`h-6 px-2 text-[11px] font-medium rounded border transition-colors ${
                            rule.enabled
                              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {rule.enabled ? 'Ativa' : 'Pausada'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            persistWatchedRules(
                              watchedRules.filter((r) => r.id !== rule.id)
                            )
                          }
                          className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title="Remover regra de vigia"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {operation === 'move'
              ? 'Cria as subpastas automaticamente e suporta Desfazer (Ctrl+Z).'
              : 'Os arquivos originais serão mantidos intactos.'}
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
              disabled={running || totalFilesToProcess === 0}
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
                  : `${operation === 'copy' ? 'Copiar' : 'Organizar'} ${totalFilesToProcess} ${
                      totalFilesToProcess === 1 ? 'arquivo' : 'arquivos'
                    } em ${activeGroups.length} ${
                      activeGroups.length === 1 ? 'pasta' : 'pastas'
                    }`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
