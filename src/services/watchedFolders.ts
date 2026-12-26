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
  keepCompanionsTogether?: boolean;
  removeEmptyFolders?: boolean;
  autoTagId?: string | null;
  createdAt: number;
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
    baseSubfolder: rule.baseSubfolder,
    activeFolderPath: normalizePath(rule.folderPath),
    ignoreAlreadyInTargetFolder: true,
    keepCompanionsTogether: rule.keepCompanionsTogether ?? true,
    minAgeDays: 0,
  });
}
