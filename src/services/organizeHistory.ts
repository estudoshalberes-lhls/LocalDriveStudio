import type { OrganizeHistoryRecord } from '../types/files';

const STORAGE_PREFIX = 'localdrive_organize_history_v1::';
const MAX_HISTORY_RECORDS = 30;

export function loadOrganizeHistory(
  workspaceKey: string
): OrganizeHistoryRecord[] {
  if (!workspaceKey) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${workspaceKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OrganizeHistoryRecord =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            Array.isArray(item.moves)
        )
    );
  } catch {
    return [];
  }
}

export function saveOrganizeHistory(
  workspaceKey: string,
  records: OrganizeHistoryRecord[]
): void {
  if (!workspaceKey) return;
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${workspaceKey}`,
      JSON.stringify(records.slice(0, MAX_HISTORY_RECORDS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function appendOrganizeHistory(
  workspaceKey: string,
  record: OrganizeHistoryRecord
): OrganizeHistoryRecord[] {
  const existing = loadOrganizeHistory(workspaceKey);
  const next = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
  saveOrganizeHistory(workspaceKey, next);
  return next;
}

export function markOrganizeHistoryReverted(
  workspaceKey: string,
  recordId: string
): OrganizeHistoryRecord[] {
  const existing = loadOrganizeHistory(workspaceKey);
  const next = existing.map((rec) =>
    rec.id === recordId ? { ...rec, revertedAt: Date.now() } : rec
  );
  saveOrganizeHistory(workspaceKey, next);
  return next;
}

export function deleteOrganizeHistoryRecord(
  workspaceKey: string,
  recordId: string
): OrganizeHistoryRecord[] {
  const existing = loadOrganizeHistory(workspaceKey);
  const next = existing.filter((rec) => rec.id !== recordId);
  saveOrganizeHistory(workspaceKey, next);
  return next;
}

export function clearOrganizeHistory(workspaceKey: string): void {
  if (!workspaceKey) return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${workspaceKey}`);
  } catch {
    // ignore
  }
}
