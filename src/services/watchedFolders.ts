import type {
  CustomOrganizeRule,
  DateFolderTemplate,
  ExtensionFolderFormat,
  LocalEntry,
  OrganizeConflictMode,
  OrganizeOperationMode,
  OrganizeRuleMode,
} from '../types/files';
import {
  buildOrganizeGroups,
  type OrganizeFolderPlanGroup,
} from './folderOrganizer';

export interface WatchedFolderRule {
  id: string;
  name: string;
  folderPath: string; // '' for root, or relative path e.g. 'Downloads'
  enabled: boolean;
  mode: OrganizeRuleMode;
  /** Optional ordered chain of criteria combined into nested folders (e.g. ['type', 'date']). */
  modes?: OrganizeRuleMode[];
  extensionFormat: ExtensionFolderFormat;
  dateTemplate?: DateFolderTemplate;
  baseSubfolder: string;
  operation: OrganizeOperationMode;
  conflictMode: OrganizeConflictMode;
  customRules: CustomOrganizeRule[];
  /**
   * Name rules (tipo/extensão + palavra no nome → pasta), in priority
   * order. A new file matching one lands in the rule's folder, ahead of
   * the watched criterion/preset; the rest follow the criterion.
   */
  nameRules?: CustomOrganizeRule[];
  keepCompanionsTogether?: boolean;
  removeEmptyFolders?: boolean;
  autoTagId?: string | null;
  createdAt: number;
  /** Saved routine this watcher came from ("organizar automaticamente"). */
  routineId?: string;
  /** Names already in the folder when the rule was created: left where they are. */
  existing?: string[];
  lastRunAt?: number;
  lastMovedCount?: number;
}

const STORAGE_PREFIX = 'localdrive_watched_rules_v1::';

function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function loadWatchedFolderRules(
  workspaceKey: string
): WatchedFolderRule[] {
  if (!workspaceKey) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${workspaceKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is WatchedFolderRule =>
        Boolean(r && typeof r === 'object' && typeof r.id === 'string')
    );
  } catch {
    return [];
  }
}

export function saveWatchedFolderRules(
  workspaceKey: string,
  rules: WatchedFolderRule[]
): void {
  if (!workspaceKey) return;
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${workspaceKey}`,
      JSON.stringify(rules)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function findMatchingWatchedRules(
  rules: WatchedFolderRule[],
  folderPath: string
): WatchedFolderRule[] {
  const normTarget = normalizePath(folderPath);
  return rules.filter(
    (r) => r.enabled && normalizePath(r.folderPath) === normTarget
  );
}

export function buildWatchedRuleGroups(
  rule: WatchedFolderRule,
  directFilesInFolder: LocalEntry[]
): OrganizeFolderPlanGroup[] {
  const filesOnly = directFilesInFolder.filter((e) => e.kind === 'file');
  if (filesOnly.length === 0) return [];
  return buildOrganizeGroups({
    entries: filesOnly,
    mode: rule.mode,
    modes: rule.modes,
    extensionFormat: rule.extensionFormat,
    dateTemplate: rule.dateTemplate,
    customRules: rule.customRules,
    nameRules: rule.nameRules ?? [],
    baseSubfolder: rule.baseSubfolder,
    activeFolderPath: normalizePath(rule.folderPath),
    ignoreAlreadyInTargetFolder: true,
    keepCompanionsTogether: rule.keepCompanionsTogether ?? true,
    minAgeDays: 0,
  });
}

const INCOMPLETE_FILE = /\.(crdownload|part|partial|tmp|download|opdownload|!ut)$/i;

/** A download still in progress, or a temporary/hidden file: never to be moved. */
export function isIncompleteFile(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$') || INCOMPLETE_FILE.test(name);
}

/**
 * Which new files are ready to be organised. `existing` are the names that were
 * already there when the rule was created; `previous` the sizes seen on the last
 * check. A file is ready once it shows the same size twice in a row.
 */
export function pickWatchedCandidates<T extends { name: string; size: number }>(
  existing: readonly string[],
  files: readonly T[],
  previous: ReadonlyMap<string, number>
): { ready: T[]; sizes: Map<string, number> } {
  const skip = new Set(existing);
  const ready: T[] = [];
  const sizes = new Map<string, number>();
  for (const file of files) {
    if (skip.has(file.name) || isIncompleteFile(file.name) || file.size <= 0) continue;
    sizes.set(file.name, file.size);
    if (previous.get(file.name) === file.size) ready.push(file);
  }
  return { ready, sizes };
}
