import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  FileCode2,
  Folder,
  FolderMinus,
  FolderTree,
  HardDrive,
  History,
  Layers,
  Loader2,
  Music2,
  Pencil,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildOrganizeExamplePath,
  buildOrganizeGroups,
  DEFAULT_CUSTOM_RULES,
  formatOrganizeModesLabel,
  getEffectiveOrganizeModes,
  isCombinableOrganizeMode,
  MAX_COMBINED_ORGANIZE_MODES,
  MODE_LABELS,
  NAME_RULE_TYPE_OPTIONS,
  nameRuleWord,
  ORGANIZE_PRESETS,
  parseExifDateMs,
  PATH_TOKENS_HELP,
  sanitizeFolderSubpath,
  testCustomRuleMatch,
  type OrganizeExecutionOptions,
  type OrganizeFolderPlanGroup,
  type OrganizeMusicTagHint,
  type OrganizePreset,
} from '../services/folderOrganizer';
import { getCachedLibraryTags } from '../services/audioLibraryTags';
import { readEntryFile } from '../services/fileSystem';
import {
  clearOrganizeHistory,
  deleteOrganizeHistoryRecord,
  loadOrganizeHistory,
} from '../services/organizeHistory';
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
  DateFolderTemplate,
  ExtensionFolderFormat,
  FolderOrganizeRoutine,
  LocalEntry,
  OrganizeConflictMode,
  OrganizeHistoryRecord,
  OrganizeOperationMode,
  OrganizeRuleMode,
  OrganizeScope,
} from '../types/files';
import { parseJpegExif } from '../utils/exifTools';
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
  /** Tab to open on (e.g. 'watched' from the sidebar's automatic-routine item). */
  initialTab?: ModalTab;
  onOrganize: (
    groups: OrganizeFolderPlanGroup[],
    options: OrganizeExecutionOptions
  ) => Promise<void>;
  onRevertHistoryRecord?: (record: OrganizeHistoryRecord) => Promise<void>;
  onWatchedRulesChanged?: (rules: WatchedFolderRule[]) => void;
}

type ModalTab = 'organize' | 'history' | 'watched';

const EXIF_SLICE_BYTES = 131_072; // 128 KB covers JPEG APP1 EXIF headers

export function FolderOrganizerModal({
  workspaceKey,
  currentFolderPath = '',
  currentFolderLabel,
  entries,
  allWorkspaceEntries = [],
  selectedEntries = [],
  onClose,
  initialTab = 'organize',
  onOrganize,
  onRevertHistoryRecord,
  onWatchedRulesChanged,
}: FolderOrganizerModalProps) {
  const selectedDirectFiles = useMemo(
    () => selectedEntries.filter((e) => e.kind === 'file'),
    [selectedEntries]
  );

  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  const [scope, setScope] = useState<OrganizeScope>(() =>
    selectedDirectFiles.length > 0 ? 'selected' : 'current'
  );
  const [selectedModes, setSelectedModes] = useState<OrganizeRuleMode[]>([
    'type',
  ]);
  const mode: OrganizeRuleMode = selectedModes[0] ?? 'type';
  const hasPhotoExifMode = selectedModes.includes('photo-exif');
  const hasMediaMusicMode = selectedModes.includes('media-music');
  const hasExtensionMode = selectedModes.includes('extension');
  const hasDateMode =
    selectedModes.includes('date') || selectedModes.includes('photo-exif');
  const hasCustomMode = selectedModes.includes('custom');
  const activeModesSummary = useMemo(
    () => formatOrganizeModesLabel(mode, selectedModes),
    [mode, selectedModes]
  );
  const [extensionFormat, setExtensionFormat] =
    useState<ExtensionFolderFormat>('upper');
  const [dateTemplate, setDateTemplate] =
    useState<DateFolderTemplate>('year-month');
  const [minAgeDays, setMinAgeDays] = useState<number>(0);
  const [baseSubfolder, setBaseSubfolder] = useState('');
  const [operation, setOperation] = useState<OrganizeOperationMode>('move');
  const [conflictMode, setConflictMode] =
    useState<OrganizeConflictMode>('skip-identical');
  const [ignoreAlreadyOrganized, setIgnoreAlreadyOrganized] = useState(true);
  const [keepCompanionsTogether, setKeepCompanionsTogether] = useState(true);
  const [protectProgramFolders, setProtectProgramFolders] = useState(false);
  // On by default: moving files out should not leave empty folders behind.
  const [removeEmptyFolders, setRemoveEmptyFolders] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');

  // Custom smart rules state
  const [customRules, setCustomRules] = useState<CustomOrganizeRule[]>(
    DEFAULT_CUSTOM_RULES
  );
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleExts, setNewRuleExts] = useState('');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleIsRegex, setNewRuleIsRegex] = useState(false);
  const [newRuleMinMb, setNewRuleMinMb] = useState('');
  const [newRuleMaxMb, setNewRuleMaxMb] = useState('');
  const [newRuleFolder, setNewRuleFolder] = useState('');
  const [ruleTesterInput, setRuleTesterInput] = useState('');

  // Name rules (tipo + palavra no nome → pasta), in priority order. They
  // win over the chosen criterion/preset and are saved with routines and
  // the automatic watcher, whatever the mode.
  const [nameRules, setNameRules] = useState<CustomOrganizeRule[]>([]);
  const [newNameWord, setNewNameWord] = useState('');
  const [newNameType, setNewNameType] = useState('any');
  const [newNameExt, setNewNameExt] = useState('');
  const [newNameFolder, setNewNameFolder] = useState('');

  // Metadata caches for photo-exif and media-music
  const [exifDatesMap, setExifDatesMap] = useState<Record<string, number>>({});
  const [exifScanStatus, setExifScanStatus] = useState<{
    scanning: boolean;
    scanned: number;
    total: number;
    found: number;
  }>({ scanning: false, scanned: 0, total: 0, found: 0 });
  const [musicTagsMap, setMusicTagsMap] = useState<
    Record<string, OrganizeMusicTagHint>
  >({});

  // Watched rules & History
  const [watchedRules, setWatchedRules] = useState<WatchedFolderRule[]>(() =>
    workspaceKey ? loadWatchedFolderRules(workspaceKey) : []
  );
  const [historyRecords, setHistoryRecords] = useState<OrganizeHistoryRecord[]>(
    () => (workspaceKey ? loadOrganizeHistory(workspaceKey) : [])
  );
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(
    () => new Set()
  );
  const [revertingId, setRevertingId] = useState<string | null>(null);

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
      name: `Vigia: ${currentFolderLabel} (${activeModesSummary})`,
      folderPath: cleanPath,
      enabled: true,
      mode,
      modes: selectedModes.length > 1 ? [...selectedModes] : undefined,
      extensionFormat,
      dateTemplate,
      baseSubfolder: sanitizeFolderSubpath(baseSubfolder),
      operation,
      conflictMode,
      customRules: [...customRules],
      nameRules: [...nameRules],
      keepCompanionsTogether,
      removeEmptyFolders,
      createdAt: Date.now(),
      existing: directFiles.map((f) => f.name),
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
    setHistoryRecords(loadOrganizeHistory(workspaceKey));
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

  const listedFiles = useMemo(() => {
    if (scope === 'selected' && selectedDirectFiles.length > 0) {
      return selectedDirectFiles;
    }
    if (scope === 'recursive') {
      return recursiveFiles;
    }
    return directFiles;
  }, [directFiles, recursiveFiles, scope, selectedDirectFiles]);

  // The listing gives up on a slow file and leaves it without a date. Read those
  // here, without a time limit, before anything is grouped by date.
  const [readDates, setReadDates] = useState<Record<string, number>>({});
  const [readingDates, setReadingDates] = useState(false);
  useEffect(() => {
    const undated = listedFiles.filter((f) => !(f.lastModified > 0));
    if (undated.length === 0) {
      setReadingDates(false);
      return;
    }
    let cancelled = false;
    setReadingDates(true);
    void (async () => {
      const found: Record<string, number> = {};
      for (const entry of undated) {
        if (cancelled) return;
        try {
          const ts = (await readEntryFile(entry)).lastModified;
          if (ts > 0) found[entry.path] = ts;
        } catch {
          // Unreadable: goes to "Sem data".
        }
      }
      if (cancelled) return;
      setReadDates((prev) => ({ ...prev, ...found }));
      setReadingDates(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [listedFiles]);

  const sourceFiles = useMemo(
    () => listedFiles.map((f) => (f.lastModified > 0 || !readDates[f.path] ? f : { ...f, lastModified: readDates[f.path] })),
    [listedFiles, readDates]
  );

  // Background EXIF scan when 'photo-exif' is active (standalone or combined)
  useEffect(() => {
    if (!hasPhotoExifMode) return;
    const jpegs = sourceFiles.filter((f) => {
      const ext = f.extension.toLowerCase().replace(/^\./, '');
      return ext === 'jpg' || ext === 'jpeg';
    });
    if (jpegs.length === 0) {
      setExifScanStatus({ scanning: false, scanned: 0, total: 0, found: 0 });
      return;
    }
    let cancelled = false;
    setExifScanStatus({
      scanning: true,
      scanned: 0,
      total: jpegs.length,
      found: 0,
    });

    void (async () => {
      const nextMap: Record<string, number> = {};
      let found = 0;
      let scanned = 0;
      for (const fileEntry of jpegs) {
        if (cancelled) return;
        try {
          const file = await readEntryFile(fileEntry);
          const slice = await file.slice(0, EXIF_SLICE_BYTES).arrayBuffer();
          const exif = parseJpegExif(slice);
          const ts = parseExifDateMs(exif.dateTime);
          if (ts) {
            nextMap[fileEntry.path] = ts;
            found += 1;
          }
        } catch {
          // ignore unreadable files; fallback to lastModified
        }
        scanned += 1;
        if (scanned % 8 === 0 || scanned === jpegs.length) {
          if (!cancelled) {
            setExifDatesMap((prev) => ({ ...prev, ...nextMap }));
            setExifScanStatus({
              scanning: scanned < jpegs.length,
              scanned,
              total: jpegs.length,
              found,
            });
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasPhotoExifMode, sourceFiles]);

  // Background cached ID3 tags load when 'media-music' is active (standalone or combined)
  useEffect(() => {
    if (!hasMediaMusicMode || !workspaceKey || sourceFiles.length === 0) {
      return;
    }
    let cancelled = false;
    void getCachedLibraryTags(workspaceKey, sourceFiles).then((tagMap) => {
      if (cancelled || tagMap.size === 0) return;
      const next: Record<string, OrganizeMusicTagHint> = {};
      tagMap.forEach((tags, path) => {
        next[path] = {
          artist: tags.artist,
          album: tags.album,
          genre: tags.genre,
          year: tags.year,
        };
      });
      setMusicTagsMap(next);
    });
    return () => {
      cancelled = true;
    };
  }, [hasMediaMusicMode, sourceFiles, workspaceKey]);

  const plannedGroups = useMemo<OrganizeFolderPlanGroup[]>(
    () =>
      buildOrganizeGroups({
        entries: sourceFiles,
        mode,
        modes: selectedModes,
        minAgeDays,
        customRules,
        nameRules,
        extensionFormat,
        dateTemplate,
        baseSubfolder,
        customFolderNames,
        ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
        activeFolderPath: currentFolderPath,
        searchFilter,
        keepCompanionsTogether,
        protectProgramFolders,
        exifDatesMap: hasPhotoExifMode ? exifDatesMap : undefined,
        musicTagsMap: hasMediaMusicMode ? musicTagsMap : undefined,
      }),
    [
      baseSubfolder,
      currentFolderPath,
      customFolderNames,
      customRules,
      nameRules,
      dateTemplate,
      exifDatesMap,
      extensionFormat,
      hasMediaMusicMode,
      hasPhotoExifMode,
      ignoreAlreadyOrganized,
      keepCompanionsTogether,
      minAgeDays,
      mode,
      musicTagsMap,
      protectProgramFolders,
      searchFilter,
      selectedModes,
      sourceFiles,
    ]
  );

  const exampleFolderPath = useMemo(
    () =>
      buildOrganizeExamplePath(selectedModes, {
        extensionFormat,
        dateTemplate,
        baseSubfolder,
      }),
    [baseSubfolder, dateTemplate, extensionFormat, selectedModes]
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

  const ruleTestResult = useMemo(
    () => testCustomRuleMatch(ruleTesterInput, customRules),
    [customRules, ruleTesterInput]
  );

  const applyPreset = (preset: OrganizePreset) => {
    setActivePresetId(preset.id);
    setSelectedModes(getEffectiveOrganizeModes(preset.mode, preset.modes));
    if (preset.scope) {
      if (preset.scope === 'recursive' && recursiveFiles.length > 0) {
        setScope('recursive');
      } else {
        setScope('current');
      }
    }
    setMinAgeDays(preset.minAgeDays ?? 0);
    setBaseSubfolder(preset.baseSubfolder ?? '');
    if (preset.dateTemplate) setDateTemplate(preset.dateTemplate);
    if (preset.customRules) setCustomRules(preset.customRules);
    if (typeof preset.keepCompanionsTogether === 'boolean') {
      setKeepCompanionsTogether(preset.keepCompanionsTogether);
    }
    if (typeof preset.removeEmptyFolders === 'boolean') {
      setRemoveEmptyFolders(preset.removeEmptyFolders);
    }
    if (preset.conflictMode) setConflictMode(preset.conflictMode);
    setProtectProgramFolders(preset.protectProgramFolders ?? false);
    setCustomFolderNames({});
    setExcludedFilePaths(new Set());
  };

  const toggleOrganizeMode = (clickedId: OrganizeRuleMode) => {
    setActivePresetId(null);
    if (!isCombinableOrganizeMode(clickedId)) {
      setSelectedModes([clickedId]);
      if (clickedId === 'flatten' && recursiveFiles.length > 0) {
        setScope('recursive');
        setRemoveEmptyFolders(true);
      }
      setCustomFolderNames({});
      setExcludedFilePaths(new Set());
      return;
    }

    setSelectedModes((prev) => {
      const combinablePrev = prev.filter(isCombinableOrganizeMode);
      const existingIndex = combinablePrev.indexOf(clickedId);
      if (existingIndex >= 0) {
        if (combinablePrev.length === 1) return combinablePrev;
        return combinablePrev.filter((m) => m !== clickedId);
      }
      if (combinablePrev.length >= MAX_COMBINED_ORGANIZE_MODES) {
        return [
          ...combinablePrev.slice(0, MAX_COMBINED_ORGANIZE_MODES - 1),
          clickedId,
        ];
      }
      return [...combinablePrev, clickedId];
    });
    setCustomFolderNames({});
    setExcludedFilePaths(new Set());
  };

  const moveSelectedModeOrder = (index: number, delta: -1 | 1) => {
    setActivePresetId(null);
    setSelectedModes((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
    setCustomFolderNames({});
    setExcludedFilePaths(new Set());
  };

  const removeSelectedMode = (targetMode: OrganizeRuleMode) => {
    setActivePresetId(null);
    setSelectedModes((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((m) => m !== targetMode);
    });
    setCustomFolderNames({});
    setExcludedFilePaths(new Set());
  };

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
    const targetFolder = newRuleFolder.trim();
    const minSizeMb = newRuleMinMb.trim() ? Number(newRuleMinMb) : undefined;
    const maxSizeMb = newRuleMaxMb.trim() ? Number(newRuleMaxMb) : undefined;
    const pattern = newRulePattern.trim() || undefined;
    const hasCondition =
      exts.length > 0 ||
      Boolean(pattern) ||
      (typeof minSizeMb === 'number' && minSizeMb > 0) ||
      (typeof maxSizeMb === 'number' && maxSizeMb > 0);
    if (!hasCondition || !targetFolder) return;

    setCustomRules((prev) => [
      {
        id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: newRuleName.trim() || undefined,
        extensions: Array.from(new Set(exts)),
        namePattern: pattern,
        isRegex: newRuleIsRegex && Boolean(pattern),
        minSizeMb:
          typeof minSizeMb === 'number' && Number.isFinite(minSizeMb) && minSizeMb > 0
            ? minSizeMb
            : undefined,
        maxSizeMb:
          typeof maxSizeMb === 'number' && Number.isFinite(maxSizeMb) && maxSizeMb > 0
            ? maxSizeMb
            : undefined,
        targetFolder,
      },
      ...prev,
    ]);
    setNewRuleName('');
    setNewRuleExts('');
    setNewRulePattern('');
    setNewRuleIsRegex(false);
    setNewRuleMinMb('');
    setNewRuleMaxMb('');
    setNewRuleFolder('');
  };

  const moveCustomRule = (idx: number, dir: -1 | 1) => {
    setCustomRules((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const moveNameRule = (idx: number, dir: -1 | 1) => {
    setNameRules((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleAddNameRule = () => {
    const word = newNameWord.trim();
    const targetFolder = newNameFolder.trim();
    if (!word || !targetFolder) return;
    const typeOption = NAME_RULE_TYPE_OPTIONS.find((t) => t.id === newNameType);
    const extensions =
      newNameType === 'other'
        ? Array.from(
            new Set(
              newNameExt
                .split(/[,;\s]+/)
                .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
                .filter(Boolean)
            )
          )
        : [...(typeOption?.extensions ?? [])];
    if (newNameType === 'other' && extensions.length === 0) return;
    const typeLabel =
      newNameType === 'any'
        ? ''
        : newNameType === 'other'
          ? extensions.map((e) => `.${e}`).join(', ')
          : (typeOption?.label ?? '');
    // Appended at the end: the list reads in priority order, #1 first.
    setNameRules((prev) => [
      ...prev,
      {
        id: `name-rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: typeLabel ? `${typeLabel} + "${word}"` : `"${word}"`,
        extensions,
        namePattern: word,
        targetFolder,
      },
    ]);
    setNewNameWord('');
    setNewNameExt('');
    setNewNameFolder('');
  };

  const handleSaveRoutine = () => {
    if (!workspaceKey) return;
    const trimmed =
      routineName.trim() ||
      `${activeModesSummary}${minAgeDays > 0 ? ` (> ${minAgeDays}d)` : ''}`;
    const created: FolderOrganizeRoutine = {
      id: `rt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      mode,
      modes: selectedModes.length > 1 ? [...selectedModes] : undefined,
      minAgeDays,
      customRules: hasCustomMode ? customRules : undefined,
      nameRules: nameRules.length > 0 ? [...nameRules] : undefined,
      baseSubfolder: sanitizeFolderSubpath(baseSubfolder) || undefined,
      extensionFormat: hasExtensionMode ? extensionFormat : undefined,
      dateTemplate: hasDateMode ? dateTemplate : undefined,
      keepCompanionsTogether,
      removeEmptyFolders,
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
    if (running || readingDates) return;
    const routineModes = getEffectiveOrganizeModes(routine.mode, routine.modes);
    const groups = buildOrganizeGroups({
      entries: sourceFiles,
      mode: routine.mode,
      modes: routineModes,
      minAgeDays: routine.minAgeDays,
      customRules: routine.customRules ?? customRules,
      nameRules: routine.nameRules ?? [],
      extensionFormat: routine.extensionFormat ?? extensionFormat,
      dateTemplate: routine.dateTemplate ?? dateTemplate,
      baseSubfolder: routine.baseSubfolder ?? baseSubfolder,
      ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
      keepCompanionsTogether:
        routine.keepCompanionsTogether ?? keepCompanionsTogether,
      activeFolderPath: currentFolderPath,
      exifDatesMap: routineModes.includes('photo-exif')
        ? exifDatesMap
        : undefined,
      musicTagsMap: routineModes.includes('media-music')
        ? musicTagsMap
        : undefined,
    });
    if (groups.length === 0) return;
    setRunning(true);
    try {
      await onOrganize(groups, {
        mode: routine.mode,
        modes: routineModes.length > 1 ? routineModes : undefined,
        operation,
        conflictMode,
        baseSubfolder: routine.baseSubfolder ?? baseSubfolder,
        removeEmptyFolders: routine.removeEmptyFolders ?? removeEmptyFolders,
        keepCompanionsTogether:
          routine.keepCompanionsTogether ?? keepCompanionsTogether,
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
    if (running || readingDates || activeGroups.length === 0) return;
    setRunning(true);
    try {
      await onOrganize(activeGroups, {
        mode,
        modes: selectedModes.length > 1 ? selectedModes : undefined,
        operation,
        conflictMode,
        baseSubfolder: sanitizeFolderSubpath(baseSubfolder) || undefined,
        removeEmptyFolders: operation === 'move' ? removeEmptyFolders : false,
        sweepEmptySubfolders: scope === 'recursive',
        keepCompanionsTogether,
      });
      onClose();
    } finally {
      setRunning(false);
    }
  };

  const handleRevertRecord = async (record: OrganizeHistoryRecord) => {
    if (!onRevertHistoryRecord || revertingId || record.revertedAt) return;
    setRevertingId(record.id);
    try {
      await onRevertHistoryRecord(record);
      if (workspaceKey) {
        setHistoryRecords(loadOrganizeHistory(workspaceKey));
      }
    } finally {
      setRevertingId(null);
    }
  };

  const modeCards: Array<{
    id: OrganizeRuleMode;
    label: string;
    desc: string;
    icon: ReactNode;
  }> = [
    {
      id: 'type',
      label: 'Tipo de arquivo',
      desc: 'Imagens, Vídeos, PDFs...',
      icon: <Sparkles className="w-3.5 h-3.5" />,
    },
    {
      id: 'extension',
      label: 'Por extensão',
      desc: '1 pasta por extensão',
      icon: <FileCode2 className="w-3.5 h-3.5" />,
    },
    {
      id: 'date',
      label: 'Data',
      desc: 'Por dia, mês ou ano',
      icon: <Calendar className="w-3.5 h-3.5" />,
    },
    {
      id: 'size',
      label: 'Tamanho',
      desc: 'Pequenos, Médios, Grandes',
      icon: <HardDrive className="w-3.5 h-3.5" />,
    },
    {
      id: 'custom',
      label: 'Regras inteligentes',
      desc: 'Nome, Regex, MB, tokens',
      icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
    },
    {
      id: 'media-video',
      label: 'Vídeos (Séries/Animes)',
      desc: 'Séries, Animes e Filmes',
      icon: <Clapperboard className="w-3.5 h-3.5" />,
    },
    {
      id: 'media-music',
      label: 'Músicas (Artista)',
      desc: 'Artista / Álbum',
      icon: <Music2 className="w-3.5 h-3.5" />,
    },
    {
      id: 'photo-exif',
      label: 'Fotos (Data EXIF)',
      desc: 'Data real da câmera',
      icon: <Camera className="w-3.5 h-3.5" />,
    },
    {
      id: 'flatten',
      label: 'Achatar subpastas',
      desc: 'Traz tudo para cá',
      icon: <FolderMinus className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Organizar arquivos automaticamente"
      onClick={running || revertingId ? undefined : onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FolderTree className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Organizar arquivos
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                Destino: /{currentFolderLabel} · {sourceFiles.length}{' '}
                {sourceFiles.length === 1
                  ? 'arquivo disponível'
                  : 'arquivos disponíveis'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('organize')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  activeTab === 'organize'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Organizar
              </button>
              {workspaceKey && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1 transition-colors ${
                      activeTab === 'history'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <History className="w-3 h-3" />
                    <span>Histórico</span>
                    {historyRecords.length > 0 && (
                      <span className="px-1.5 rounded-full bg-slate-200 dark:bg-slate-700 text-[10px] tabular-nums">
                        {historyRecords.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('watched')}
                    className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1 transition-colors ${
                      activeTab === 'watched'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Radio className="w-3 h-3 text-emerald-500" />
                    <span>Vigias</span>
                    {watchedRules.length > 0 && (
                      <span className="px-1.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] tabular-nums">
                        {watchedRules.filter((r) => r.enabled).length}
                      </span>
                    )}
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={running || Boolean(revertingId)}
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeTab === 'organize' ? (
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
            {/* One-Click Curated Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Wand2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Modelos prontos em 1 clique</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ORGANIZE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={running}
                    onClick={() => applyPreset(preset)}
                    title={preset.description}
                    className={`px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${
                      activePresetId === preset.id
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Step 1: Scope & Smart Safeguards */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  1. O que você deseja organizar
                </span>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ignoreAlreadyOrganized}
                      disabled={running}
                      onChange={(e) =>
                        setIgnoreAlreadyOrganized(e.target.checked)
                      }
                      className="w-3.5 h-3.5 rounded accent-blue-600"
                    />
                    <span>Ignorar já na pasta certa</span>
                  </label>
                  <label
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    title="Leva legendas (.srt/.ass/.vtt) junto com vídeos, letras (.lrc) junto com músicas e .xmp junto com fotos RAW"
                  >
                    <input
                      type="checkbox"
                      checked={keepCompanionsTogether}
                      disabled={running}
                      onChange={(e) =>
                        setKeepCompanionsTogether(e.target.checked)
                      }
                      className="w-3.5 h-3.5 rounded accent-blue-600"
                    />
                    <span>Manter legendas/letras juntas</span>
                  </label>
                  {operation === 'move' && (
                    <label
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                      title="Remove subpastas que ficarem vazias após mover os arquivos"
                    >
                      <input
                        type="checkbox"
                        checked={removeEmptyFolders}
                        disabled={running}
                        onChange={(e) =>
                          setRemoveEmptyFolders(e.target.checked)
                        }
                        className="w-3.5 h-3.5 rounded accent-blue-600"
                      />
                      <span>Limpar pastas vazias</span>
                    </label>
                  )}
                </div>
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
                    {directFiles.length}{' '}
                    {directFiles.length === 1
                      ? 'arquivo solto'
                      : 'arquivos soltos'}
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
                  <div className="text-xs font-semibold">
                    Selecionados no painel
                  </div>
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
                  <div className="text-xs font-semibold">
                    Pasta + subpastas
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {recursiveFiles.length}{' '}
                    {recursiveFiles.length === 1
                      ? 'arquivo total'
                      : 'arquivos totais'}
                  </div>
                </button>
              </div>
            </div>

            {/* Step 2: How to organize */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    2. Como organizar
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Clique em 1 ou mais critérios para combinar (ex.: Tipo + Data)
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasPhotoExifMode && exifScanStatus.total > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 tabular-nums">
                      {exifScanStatus.scanning && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      EXIF: {exifScanStatus.found}/{exifScanStatus.total} fotos
                    </span>
                  )}
                  {hasExtensionMode && (
                    <select
                      value={extensionFormat}
                      disabled={running}
                      onChange={(e) => {
                        setExtensionFormat(
                          e.target.value as ExtensionFolderFormat
                        );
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
                    <option value={0}>Idade: qualquer data</option>
                    <option value={7}>Mais antigos que 7 dias</option>
                    <option value={30}>Mais antigos que 30 dias</option>
                    <option value={90}>Mais antigos que 90 dias</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {modeCards.map((opt) => {
                  const selectedIdx = selectedModes.indexOf(opt.id);
                  const isSelected = selectedIdx >= 0;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={running}
                      aria-pressed={isSelected}
                      onClick={() => toggleOrganizeMode(opt.id)}
                      className={`relative p-2.5 rounded-xl border text-left transition-colors ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100 ring-1 ring-blue-500/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 text-xs font-semibold">
                        <span className="flex items-center gap-1.5 min-w-0">
                          {opt.icon}
                          <span className="truncate">{opt.label}</span>
                        </span>
                        {isSelected && (
                          <span
                            className="shrink-0 px-1.5 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold tabular-nums leading-none"
                            title={
                              selectedModes.length > 1
                                ? `Nível ${selectedIdx + 1} da hierarquia de pastas`
                                : 'Critério ativo'
                            }
                          >
                            {selectedIdx + 1}º
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {hasDateMode && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Separar datas por</span>
                  <div role="group" aria-label="Separar datas por" className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                    {(
                      [
                        ['year', 'Ano', ['year']],
                        ['year-month', 'Mês', ['year-month', 'year-month-name', 'month']],
                        ['iso-day', 'Dia', ['year-month-day', 'day', 'iso-day']],
                      ] as const
                    ).map(([first, label, group]) => {
                      const active = (group as readonly string[]).includes(dateTemplate);
                      return (
                        <button
                          key={label}
                          type="button"
                          disabled={running}
                          aria-pressed={active}
                          onClick={() => {
                            if (active) return;
                            setDateTemplate(first);
                            setCustomFolderNames({});
                          }}
                          className={`px-4 py-1 rounded-md text-xs font-semibold ${active ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {dateTemplate !== 'year' && (
                    <select
                      value={dateTemplate}
                      disabled={running}
                      onChange={(e) => {
                        setDateTemplate(e.target.value as DateFolderTemplate);
                        setCustomFolderNames({});
                      }}
                      aria-label="Formato das pastas de data"
                      className="h-7 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      {dateTemplate === 'year-month-day' || dateTemplate === 'day' || dateTemplate === 'iso-day' ? (
                        <>
                          <option value="iso-day">Uma pasta por dia (2026-12-30)</option>
                          <option value="year-month-day">Pastas Ano › Mês › Dia</option>
                          <option value="day">Uma pasta por dia (30-12-2026)</option>
                        </>
                      ) : (
                        <>
                          <option value="year-month">Pastas Ano › Mês (2026 / 2026-12)</option>
                          <option value="year-month-name">Pastas Ano › Nome do mês (2026 / 12 - Dezembro)</option>
                          <option value="month">Uma pasta por mês (2026-12)</option>
                        </>
                      )}
                    </select>
                  )}
                </div>
              )}

              {/* Active folder hierarchy order & live path preview */}
              <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/25 px-3 py-2.5 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 mr-0.5">
                      Ordem das pastas:
                    </span>
                    {selectedModes.map((m, idx) => (
                      <span
                        key={m}
                        className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-[11px] font-medium text-slate-800 dark:text-slate-100 shadow-2xs"
                      >
                        <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                          {idx + 1}º
                        </span>
                        <span>{MODE_LABELS[m] ?? m}</span>
                        {selectedModes.length > 1 && (
                          <span className="inline-flex items-center ml-0.5 border-l border-slate-200 dark:border-slate-700 pl-0.5">
                            <button
                              type="button"
                              disabled={running || idx === 0}
                              onClick={() => moveSelectedModeOrder(idx, -1)}
                              className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 disabled:opacity-30"
                              title="Mover nível para antes"
                              aria-label={`Mover ${MODE_LABELS[m] ?? m} para antes`}
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={running || idx === selectedModes.length - 1}
                              onClick={() => moveSelectedModeOrder(idx, 1)}
                              className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 disabled:opacity-30"
                              title="Mover nível para depois"
                              aria-label={`Mover ${MODE_LABELS[m] ?? m} para depois`}
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => removeSelectedMode(m)}
                              className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                              title="Remover critério"
                              aria-label={`Remover ${MODE_LABELS[m] ?? m}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                  {selectedModes.length > 1 && (
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => {
                        setActivePresetId(null);
                        setSelectedModes([selectedModes[0]]);
                        setCustomFolderNames({});
                        setExcludedFilePaths(new Set());
                      }}
                      className="text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline whitespace-nowrap"
                    >
                      Usar só 1
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="text-slate-500 dark:text-slate-400">
                    Exemplo:
                  </span>
                  <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100">
                    /{exampleFolderPath}
                  </code>
                  {selectedModes.length === 1 && isCombinableOrganizeMode(mode) && (
                    <span className="text-slate-400 dark:text-slate-500">
                      · Dica: clique em outro cartão acima (ex.: Ano / mês) para combinar até {MAX_COMBINED_ORGANIZE_MODES} níveis
                    </span>
                  )}
                </div>
              </div>

              {/* Destination & behavior bar */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-medium">
                    Pasta raiz de destino (aceita {'{ano}'}, {'{mes}'})
                  </span>
                  <input
                    type="text"
                    value={baseSubfolder}
                    disabled={running}
                    onChange={(e) => setBaseSubfolder(e.target.value)}
                    placeholder="Vazio = criar aqui (ou ex.: Organizados/{ano})"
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
                    <option value="move">
                      Mover diretamente para as pastas
                    </option>
                    <option value="copy">Copiar (manter originais)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-medium">
                    Se já existir arquivo igual
                  </span>
                  <select
                    value={conflictMode}
                    disabled={running}
                    onChange={(e) =>
                      setConflictMode(e.target.value as OrganizeConflictMode)
                    }
                    className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                  >
                    <option value="skip-identical">
                      Se for idêntico (hash), pular
                    </option>
                    <option value="quarantine-duplicate">
                      Se idêntico, mover para _Duplicados
                    </option>
                    <option value="keep-both">
                      Renomear automático (cópia)
                    </option>
                    <option value="keep-both-numbered">
                      Nunca sobrescrever: sufixo (2), (3)...
                    </option>
                    <option value="skip">Pular qualquer nome igual</option>
                    <option value="replace">Substituir destino</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Name rules: tipo + palavra no nome → pasta, over any preset */}
            <div className="rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-3.5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Regras por nome (prioridade sobre o critério acima)
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xl">
                    Arquivo cujo nome contém a palavra (sem diferenciar
                    maiúsculas/acentos) vai para a pasta da regra, mesmo com
                    preset tipo+data. Quem não casa segue o critério normal.
                    Ex.: PDF + “livreto” → PDFs/Livretos; com data:
                    PDFs/Livretos/{'{data}'}. Valem também na rotina salva e
                    no automático: arquivo que chegar com a palavra cai na
                    pasta da regra.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setNewNameWord('livreto');
                    setNewNameType('pdf');
                    setNewNameExt('');
                    setNewNameFolder('PDFs/Livretos');
                  }}
                  className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-violet-200 dark:border-violet-800 bg-white dark:bg-slate-900 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/60 whitespace-nowrap"
                >
                  Exemplo: livreto (PDF)
                </button>
              </div>

              {nameRules.length > 0 && (
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {nameRules.map((rule, idx) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                        <span
                          className="text-[10px] font-mono text-slate-400 w-5 shrink-0"
                          title="Prioridade: a regra nº 1 é avaliada primeiro"
                        >
                          #{idx + 1}
                        </span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 truncate max-w-[180px]">
                          “{rule.namePattern}”
                        </span>
                        <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 truncate max-w-[220px]">
                          {rule.extensions.length > 0
                            ? rule.extensions.map((e) => `.${e}`).join(', ')
                            : 'qualquer tipo'}
                        </span>
                        <span className="text-slate-400 shrink-0">→</span>
                        <span className="font-medium text-blue-700 dark:text-blue-300 truncate">
                          /{rule.targetFolder}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={running || idx === 0}
                          onClick={() => moveNameRule(idx, -1)}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          title="Aumentar prioridade"
                          aria-label={`Aumentar prioridade da regra ${nameRuleWord(rule)}`}
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={running || idx === nameRules.length - 1}
                          onClick={() => moveNameRule(idx, 1)}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          title="Diminuir prioridade"
                          aria-label={`Diminuir prioridade da regra ${nameRuleWord(rule)}`}
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            setNameRules((prev) => prev.filter((r) => r.id !== rule.id))
                          }
                          className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title="Remover regra por nome"
                          aria-label={`Remover regra por nome ${nameRuleWord(rule)}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={newNameWord}
                    onChange={(e) => setNewNameWord(e.target.value)}
                    placeholder="Palavra no nome (ex.: livreto)"
                    aria-label="Palavra no nome"
                    disabled={running}
                    className="h-8 w-44 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={newNameType}
                    onChange={(e) => setNewNameType(e.target.value)}
                    aria-label="Tipo da regra por nome"
                    disabled={running}
                    className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                  >
                    {NAME_RULE_TYPE_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {newNameType === 'other' && (
                    <input
                      type="text"
                      value={newNameExt}
                      onChange={(e) => setNewNameExt(e.target.value)}
                      placeholder="Extensão (ex.: epub)"
                      aria-label="Extensão da regra por nome"
                      disabled={running}
                      className="h-8 w-32 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  )}
                  <span className="text-slate-400 shrink-0">→</span>
                  <input
                    type="text"
                    value={newNameFolder}
                    onChange={(e) => setNewNameFolder(e.target.value)}
                    placeholder="Pasta destino (ex.: PDFs/Livretos ou PDFs/Livretos/{data})"
                    aria-label="Pasta destino da regra por nome"
                    disabled={running}
                    className="h-8 flex-1 min-w-[200px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={
                      running ||
                      !newNameWord.trim() ||
                      !newNameFolder.trim() ||
                      (newNameType === 'other' && !newNameExt.trim())
                    }
                    onClick={handleAddNameRule}
                    className="h-8 px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar regra por nome</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="text-slate-400 mr-1">Tokens no destino:</span>
                  {PATH_TOKENS_HELP.map((t) => (
                    <button
                      key={t.token}
                      type="button"
                      onClick={() =>
                        setNewNameFolder((prev) => (prev ? `${prev}/${t.token}` : t.token))
                      }
                      title={t.label}
                      className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-100 dark:hover:bg-blue-950 font-mono text-[10px]"
                    >
                      {t.token}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Smart Compound Rules Editor */}
            {hasCustomMode && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Regras inteligentes (avaliadas de cima para baixo)
                    </span>
                    <p className="text-[11px] text-slate-400">
                      Combine extensão, palavras-chave/Regex no nome, tamanho e
                      tokens dinâmicos no destino.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={ruleTesterInput}
                      onChange={(e) => setRuleTesterInput(e.target.value)}
                      placeholder="Testar regra (ex.: boleto_luz.pdf)"
                      className="h-7 w-52 px-2.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {ruleTesterInput.trim() && (
                  <div className="px-2.5 py-1.5 rounded-lg text-xs border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200">
                    {ruleTestResult ? (
                      <>
                        Combina com{' '}
                        <strong>
                          {ruleTestResult.matchedRule.name || 'Regra'}
                        </strong>{' '}
                        → destino:{' '}
                        <code className="font-mono font-semibold">
                          /{ruleTestResult.resolvedFolder}
                        </code>
                      </>
                    ) : (
                      <span className="text-slate-600 dark:text-slate-400">
                        Nenhuma regra corresponde a "{ruleTesterInput}".
                      </span>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {customRules.map((rule, idx) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                        <span className="text-[10px] font-mono text-slate-400 w-5 shrink-0">
                          #{idx + 1}
                        </span>
                        {rule.name && (
                          <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {rule.name}
                          </span>
                        )}
                        {rule.extensions.length > 0 && (
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                            {rule.extensions.map((e) => `.${e}`).join(', ')}
                          </span>
                        )}
                        {rule.namePattern && (
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 truncate max-w-[180px]">
                            {rule.isRegex ? `/${rule.namePattern}/i` : `"${rule.namePattern}"`}
                          </span>
                        )}
                        {(rule.minSizeMb || rule.maxSizeMb) && (
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                            {rule.minSizeMb ? `≥${rule.minSizeMb}MB` : ''}
                            {rule.minSizeMb && rule.maxSizeMb ? ' ' : ''}
                            {rule.maxSizeMb ? `≤${rule.maxSizeMb}MB` : ''}
                          </span>
                        )}
                        <span className="text-slate-400 shrink-0">→</span>
                        <span className="font-medium text-blue-700 dark:text-blue-300 truncate">
                          /{rule.targetFolder}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={running || idx === 0}
                          onClick={() => moveCustomRule(idx, -1)}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          title="Aumentar prioridade"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={running || idx === customRules.length - 1}
                          onClick={() => moveCustomRule(idx, 1)}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                          title="Diminuir prioridade"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() =>
                            setCustomRules((prev) =>
                              prev.filter((r) => r.id !== rule.id)
                            )
                          }
                          className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title="Remover regra"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* New Smart Rule Form */}
                <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
                    <input
                      type="text"
                      value={newRuleName}
                      onChange={(e) => setNewRuleName(e.target.value)}
                      placeholder="Nome (ex.: Contratos)"
                      disabled={running}
                      className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={newRuleExts}
                      onChange={(e) => setNewRuleExts(e.target.value)}
                      placeholder="Extensões (ex.: pdf, docx)"
                      disabled={running}
                      className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-1 sm:col-span-2">
                      <input
                        type="text"
                        value={newRulePattern}
                        onChange={(e) => setNewRulePattern(e.target.value)}
                        placeholder="Nome contém (ex.: boleto|fatura|nf)"
                        disabled={running}
                        className="h-8 flex-1 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newRuleIsRegex}
                          onChange={(e) => setNewRuleIsRegex(e.target.checked)}
                          className="w-3.5 h-3.5 rounded accent-blue-600"
                        />
                        <span>Regex</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={newRuleMinMb}
                      onChange={(e) => setNewRuleMinMb(e.target.value)}
                      placeholder="Mín MB"
                      disabled={running}
                      className="h-8 w-20 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={newRuleMaxMb}
                      onChange={(e) => setNewRuleMaxMb(e.target.value)}
                      placeholder="Máx MB"
                      disabled={running}
                      className="h-8 w-20 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={newRuleFolder}
                      onChange={(e) => setNewRuleFolder(e.target.value)}
                      placeholder="Pasta destino (ex.: Financeiro/{ano}/{mes})"
                      disabled={running}
                      className="h-8 flex-1 min-w-[180px] px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={
                        running ||
                        !newRuleFolder.trim() ||
                        (!newRuleExts.trim() &&
                          !newRulePattern.trim() &&
                          !newRuleMinMb.trim() &&
                          !newRuleMaxMb.trim())
                      }
                      onClick={handleAddCustomRule}
                      className="h-8 px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 disabled:opacity-40 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar</span>
                    </button>
                  </div>

                  {/* Clickable dynamic tokens */}
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    <span className="text-slate-400 mr-1">Tokens:</span>
                    {PATH_TOKENS_HELP.map((t) => (
                      <button
                        key={t.token}
                        type="button"
                        onClick={() =>
                          setNewRuleFolder((prev) =>
                            prev ? `${prev}/${t.token}` : t.token
                          )
                        }
                        title={t.label}
                        className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-blue-100 dark:hover:bg-blue-950 font-mono text-[10px]"
                      >
                        {t.token}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Step 3: Interactive Preview */}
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
                    disabled={running || readingDates || totalFilesToProcess === 0}
                    onClick={handleClearAllMatching}
                    className="h-7 px-2 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    Limpar
                  </button>
                </div>
              </div>

              {plannedGroups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Não há arquivos correspondentes para organizar com os
                  critérios atuais.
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
                    const displayFolder =
                      group.folderName === '.'
                        ? `/${currentFolderLabel} (pasta atual)`
                        : `/${group.folderName}`;

                    return (
                      <div key={group.groupKey} className="bg-transparent">
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-white dark:hover:bg-slate-900/70 transition-colors">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => toggleExpandGroup(group.groupKey)}
                              className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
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
                                    {displayFolder}
                                  </span>
                                  {group.viaNameRule && (
                                    <span className="px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 text-[10px] font-medium shrink-0">
                                      regra por nome
                                    </span>
                                  )}
                                  {group.folderName !== '.' && (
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
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  )}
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
                            <div className="text-[11px] font-mono text-slate-400">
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
                                      onChange={() =>
                                        toggleSingleFile(file.path)
                                      }
                                      className="w-3.5 h-3.5 rounded accent-blue-600 shrink-0"
                                    />
                                    <span className="truncate text-slate-700 dark:text-slate-200">
                                      {file.name}
                                    </span>
                                    {file.parentPath !==
                                      sanitizeFolderSubpath(
                                        currentFolderPath
                                      ) && (
                                      <span className="text-[11px] font-mono text-slate-400 truncate">
                                        ({file.parentPath || 'Raiz'})
                                      </span>
                                    )}
                                    <span className="hidden sm:inline text-[11px] font-mono text-blue-600 dark:text-blue-400 truncate">
                                      → /{group.folderName}
                                    </span>
                                  </span>
                                  <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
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

            {/* Saved Routines */}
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
                      const rtModes = getEffectiveOrganizeModes(
                        rt.mode,
                        rt.modes
                      );
                      const matchCount = buildOrganizeGroups({
                        entries: sourceFiles,
                        mode: rt.mode,
                        modes: rtModes,
                        minAgeDays: rt.minAgeDays,
                        customRules: rt.customRules ?? customRules,
                        nameRules: rt.nameRules ?? [],
                        extensionFormat: rt.extensionFormat ?? extensionFormat,
                        dateTemplate: rt.dateTemplate ?? dateTemplate,
                        baseSubfolder: rt.baseSubfolder ?? baseSubfolder,
                        ignoreAlreadyInTargetFolder: ignoreAlreadyOrganized,
                        keepCompanionsTogether:
                          rt.keepCompanionsTogether ?? keepCompanionsTogether,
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
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {formatOrganizeModesLabel(rt.mode, rt.modes)}
                              {rt.nameRules && rt.nameRules.length > 0
                                ? ` · ${rt.nameRules.length} regra${rt.nameRules.length === 1 ? '' : 's'} por nome`
                                : ''}
                              {rt.baseSubfolder ? ` · /${rt.baseSubfolder}` : ''}
                              {rt.minAgeDays > 0 ? ` · > ${rt.minAgeDays}d` : ''}
                              {rt.lastRunAt
                                ? ` · Executado em ${formatDate(rt.lastRunAt)}`
                                : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {(() => {
                              const linked = watchedRules.find(
                                (r) => r.routineId === rt.id && r.enabled
                              );
                              return (
                                <button
                                  type="button"
                                  disabled={running}
                                  aria-pressed={Boolean(linked)}
                                  title={
                                    linked
                                      ? `Organizando automaticamente o que chegar em /${linked.folderPath || 'Raiz'} pelo critério desta rotina. Clique para pausar`
                                      : 'Organizar automaticamente, pelo critério desta rotina, os arquivos que chegarem nesta pasta (os que já estão ficam onde estão)'
                                  }
                                  onClick={() => {
                                    if (linked) {
                                      persistWatchedRules(
                                        watchedRules.filter((r) => r.id !== linked.id)
                                      );
                                    } else {
                                      const rule: WatchedFolderRule = {
                                        id: `watch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                        routineId: rt.id,
                                        name: `Automático: ${rt.name}`,
                                        folderPath: sanitizeFolderSubpath(currentFolderPath),
                                        enabled: true,
                                        mode: rt.mode,
                                        modes: rt.modes ? [...rt.modes] : undefined,
                                        extensionFormat: rt.extensionFormat ?? extensionFormat,
                                        dateTemplate: rt.dateTemplate ?? dateTemplate,
                                        baseSubfolder: sanitizeFolderSubpath(rt.baseSubfolder ?? ''),
                                        operation,
                                        conflictMode: 'keep-both-numbered',
                                        customRules: [...(rt.customRules ?? customRules)],
                                        nameRules: [...(rt.nameRules ?? [])],
                                        keepCompanionsTogether: rt.keepCompanionsTogether ?? keepCompanionsTogether,
                                        removeEmptyFolders: rt.removeEmptyFolders,
                                        createdAt: Date.now(),
                                        existing: directFiles.map((f) => f.name),
                                      };
                                      persistWatchedRules([rule, ...watchedRules]);
                                    }
                                  }}
                                  className={`h-6 px-2 text-[11px] font-medium rounded border whitespace-nowrap ${
                                    linked
                                      ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {linked ? 'Automático: ativo' : 'Automático'}
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => {
                                setSelectedModes(rtModes);
                                setMinAgeDays(rt.minAgeDays);
                                setBaseSubfolder(rt.baseSubfolder ?? '');
                                if (rt.extensionFormat) {
                                  setExtensionFormat(rt.extensionFormat);
                                }
                                if (rt.dateTemplate) {
                                  setDateTemplate(rt.dateTemplate);
                                }
                                if (rt.customRules && rt.customRules.length > 0) {
                                  setCustomRules(rt.customRules);
                                }
                                if (rt.nameRules && rt.nameRules.length > 0) {
                                  setNameRules(rt.nameRules);
                                }
                                if (
                                  typeof rt.keepCompanionsTogether === 'boolean'
                                ) {
                                  setKeepCompanionsTogether(
                                    rt.keepCompanionsTogether
                                  );
                                }
                                if (typeof rt.removeEmptyFolders === 'boolean') {
                                  setRemoveEmptyFolders(rt.removeEmptyFolders);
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
          </div>
        ) : activeTab === 'history' ? (
          /* Persistent Organize History & One-Click Revert */
          <div className="p-5 space-y-3 overflow-y-auto flex-1">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Histórico de organizações neste HD
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Reverta qualquer organização anterior mesmo após recarregar o
                  aplicativo.
                </p>
              </div>
              {historyRecords.length > 0 && workspaceKey && (
                <button
                  type="button"
                  onClick={() => {
                    clearOrganizeHistory(workspaceKey);
                    setHistoryRecords([]);
                  }}
                  className="h-7 px-2.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Limpar histórico
                </button>
              )}
            </div>

            {historyRecords.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma organização registrada ainda neste workspace.
              </div>
            ) : (
              <div className="space-y-2">
                {historyRecords.map((rec) => {
                  const expanded = expandedHistoryIds.has(rec.id);
                  const canRevert =
                    rec.operation === 'move' &&
                    rec.moves.length > 0 &&
                    !rec.revertedAt &&
                    Boolean(onRevertHistoryRecord);
                  return (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedHistoryIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(rec.id)) next.delete(rec.id);
                                else next.add(rec.id);
                                return next;
                              })
                            }
                            className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            {expanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                              <span>{MODE_LABELS[rec.mode] ?? rec.mode}</span>
                              {rec.revertedAt && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[10px]">
                                  Revertida
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatDate(rec.timestamp)} · {rec.movedCount}{' '}
                              {rec.operation === 'copy'
                                ? 'copiado(s)'
                                : 'movido(s)'}
                              {rec.skippedCount > 0
                                ? ` · ${rec.skippedCount} pulado(s)`
                                : ''}
                              {rec.emptyFoldersRemoved
                                ? ` · ${rec.emptyFoldersRemoved} pasta(s) vazia(s) removida(s)`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {canRevert && (
                            <button
                              type="button"
                              disabled={Boolean(revertingId)}
                              onClick={() => void handleRevertRecord(rec)}
                              className="h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-50"
                            >
                              {revertingId === rec.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3" />
                              )}
                              <span>Reverter</span>
                            </button>
                          )}
                          {workspaceKey && (
                            <button
                              type="button"
                              onClick={() =>
                                setHistoryRecords(
                                  deleteOrganizeHistoryRecord(
                                    workspaceKey,
                                    rec.id
                                  )
                                )
                              }
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                              title="Apagar registro"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {expanded && rec.moves.length > 0 && (
                        <div className="px-4 pb-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-1 max-h-44 overflow-y-auto bg-white/60 dark:bg-slate-900/40 text-[11px] font-mono">
                          {rec.moves.map((m, i) => (
                            <div
                              key={`${m.fromPath}-${i}`}
                              className="flex items-center gap-2 text-slate-600 dark:text-slate-300"
                            >
                              <span className="truncate flex-1 text-slate-400">
                                /{m.fromPath}
                              </span>
                              <span className="shrink-0 text-blue-500">→</span>
                              <span className="truncate flex-1 text-slate-800 dark:text-slate-100">
                                /{m.toPath}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Watched Folders Tab */
          <div className="p-5 space-y-3 overflow-y-auto flex-1">
            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Pasta vigiada (Auto-Regras em tempo real)</span>
                </span>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Cria uma vigia usando a configuração atual ({activeModesSummary}
                  {nameRules.length > 0
                    ? ` + ${nameRules.length} regra${nameRules.length === 1 ? '' : 's'} por nome`
                    : ''}
                  ) sempre que novos arquivos entrarem em "{currentFolderLabel}". Os que já estão lá não são
                  movidos. Funciona enquanto o programa estiver aberto.
                </p>
              </div>
              <button
                type="button"
                disabled={running}
                onClick={handleCreateWatchedRule}
                className="h-8 px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ativar vigia nesta pasta</span>
              </button>
            </div>

            {watchedRules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma pasta vigiada configurada ainda.
              </div>
            ) : (
              <div className="space-y-2">
                {watchedRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {rule.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                        Pasta: /{rule.folderPath || 'Raiz'} ·{' '}
                        {formatOrganizeModesLabel(rule.mode, rule.modes)}
                        {rule.nameRules && rule.nameRules.length > 0
                          ? ` · ${rule.nameRules.length} regra${rule.nameRules.length === 1 ? '' : 's'} por nome`
                          : ''}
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
                        className={`h-7 px-2.5 text-xs font-medium rounded-md border transition-colors ${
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
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Remover regra de vigia"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {activeTab !== 'organize'
              ? 'Todas as alterações ficam registradas no histórico local deste HD.'
              : operation === 'move'
                ? 'Cria as subpastas automaticamente, registra no Histórico e suporta Desfazer (Ctrl+Z).'
                : 'Os arquivos originais serão mantidos intactos.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running || Boolean(revertingId)}
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Fechar
            </button>
            {activeTab === 'organize' && (
              <button
                type="button"
                disabled={running || readingDates || totalFilesToProcess === 0}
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
                    : readingDates
                      ? 'Lendo as datas dos arquivos...'
                      : `${operation === 'copy' ? 'Copiar' : 'Organizar'} ${totalFilesToProcess} ${
                        totalFilesToProcess === 1 ? 'arquivo' : 'arquivos'
                      } em ${activeGroups.length} ${
                        activeGroups.length === 1 ? 'pasta' : 'pastas'
                      }`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
