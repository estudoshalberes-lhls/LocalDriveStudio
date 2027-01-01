/**
 * One tab per folder. Opening a folder that already has a tab focuses that
 * tab instead of stacking another one with the same name; folders with the
 * same name in different places are different tabs and stay apart.
 *
 * Identity is the workspace + section + normalized path. Normalization
 * follows Windows, where the program is used: backslashes, repeated or
 * trailing slashes and letter case do not make a different folder. The
 * filter/tag a tab is showing is view state, not identity — the same folder
 * filtered by images is still the same folder.
 */
import type { ExplorerTab } from '../types/files';

export function normalizeTabPath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== '.')
    .join('/')
    .toLocaleLowerCase('pt-BR');
}

export interface TabFolderRef {
  workspaceId?: string | null;
  workspaceName?: string | null;
  fallbackRootName?: string | null;
  section: string;
  path: string;
}

export function folderTabKey(ref: TabFolderRef): string {
  const scope =
    ref.workspaceId ??
    (ref.fallbackRootName
      ? `fallback:${ref.fallbackRootName.toLocaleLowerCase('pt-BR')}`
      : ref.workspaceName
        ? `name:${ref.workspaceName.toLocaleLowerCase('pt-BR')}`
        : 'default');
  return `${scope}::${ref.section}::${normalizeTabPath(ref.path)}`;
}

const keyOfTab = (tab: ExplorerTab): string =>
  folderTabKey({
    workspaceId: tab.workspaceId,
    workspaceName: tab.workspaceName,
    fallbackRootName: tab.fallbackTree?.rootName ?? null,
    section: tab.section,
    path: tab.path,
  });

/** The tab already showing this folder, if any. */
export function findFolderTab(
  tabs: ExplorerTab[],
  ref: TabFolderRef,
  exceptId?: string
): ExplorerTab | undefined {
  const key = folderTabKey(ref);
  return tabs.find((tab) => tab.id !== exceptId && keyOfTab(tab) === key);
}

/**
 * Drops duplicate tabs of the same folder (including ones restored from a
 * previous session), keeping the pinned one when there is one, otherwise
 * the active one, otherwise the first. Pinned tabs stay first.
 */
export function deduplicateFolderTabs(
  tabs: ExplorerTab[],
  activeTabId?: string
): ExplorerTab[] {
  const chosen = new Map<string, ExplorerTab>();
  const order: string[] = [];
  for (const tab of tabs) {
    const key = keyOfTab(tab);
    const existing = chosen.get(key);
    if (!existing) {
      chosen.set(key, tab);
      order.push(key);
      continue;
    }
    const keep =
      tab.pinned && !existing.pinned
        ? tab
        : !existing.pinned && tab.id === activeTabId && existing.id !== activeTabId
          ? tab
          : existing;
    chosen.set(key, {
      ...keep,
      pinned: Boolean(existing.pinned || tab.pinned),
    });
  }
  const deduped = order
    .map((key) => chosen.get(key))
    .filter((tab): tab is ExplorerTab => Boolean(tab));
  return [
    ...deduped.filter((tab) => tab.pinned),
    ...deduped.filter((tab) => !tab.pinned),
  ];
}
