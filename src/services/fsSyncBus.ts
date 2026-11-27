export interface RenamedSyncItem {
  oldPath: string;
  newPath: string;
  oldName: string;
  newName: string;
  parentPath: string;
  kind: 'file' | 'directory';
}

export interface DeletedSyncItem {
  path: string;
  name: string;
  parentPath: string;
  kind: 'file' | 'directory';
}

export interface MovedSyncItem {
  oldPath: string;
  newPath: string;
  kind: 'file' | 'directory';
}

interface FsSyncBaseEvent {
  instanceId: string;
  sourceTabId?: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  timestamp: number;
}

export interface FsRenamedEvent extends FsSyncBaseEvent {
  type: 'renamed';
  items: RenamedSyncItem[];
}

export interface FsDeletedEvent extends FsSyncBaseEvent {
  type: 'deleted';
  mode: 'trash' | 'permanent';
  items: DeletedSyncItem[];
}

export interface FsMutatedEvent extends FsSyncBaseEvent {
  type: 'mutated';
  action:
    | 'created'
    | 'moved'
    | 'copied'
    | 'restored'
    | 'modified'
    | 'trash-updated';
  affectedParentPaths: string[];
  movedItems?: MovedSyncItem[];
}

export interface FsWorkspaceConnectedEvent extends FsSyncBaseEvent {
  type: 'workspace-connected';
  workspaceId: string;
  workspaceName: string;
}

export type FsSyncEvent =
  | FsRenamedEvent
  | FsDeletedEvent
  | FsMutatedEvent
  | FsWorkspaceConnectedEvent;

export type FsSyncPublishInput =
  | Omit<FsRenamedEvent, 'instanceId' | 'timestamp'>
  | Omit<FsDeletedEvent, 'instanceId' | 'timestamp'>
  | Omit<FsMutatedEvent, 'instanceId' | 'timestamp'>
  | Omit<FsWorkspaceConnectedEvent, 'instanceId' | 'timestamp'>;

export type FsSyncListener = (
  event: FsSyncEvent,
  origin: 'local' | 'remote'
) => void;

const CHANNEL_NAME = 'localdrive_fs_sync_v1';
const STORAGE_FALLBACK_KEY = 'localdrive_fs_sync_fallback_v1';

const INSTANCE_ID = `win-${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 8)}`;

const listeners = new Set<FsSyncListener>();
let channel: BroadcastChannel | null = null;
let initialized = false;

function isValidFsSyncEvent(value: unknown): value is FsSyncEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.type !== 'string') return false;
  if (typeof candidate.instanceId !== 'string') return false;
  if (typeof candidate.timestamp !== 'number') return false;
  return (
    candidate.type === 'renamed' ||
    candidate.type === 'deleted' ||
    candidate.type === 'mutated' ||
    candidate.type === 'workspace-connected'
  );
}

function notifyListeners(event: FsSyncEvent, origin: 'local' | 'remote'): void {
  for (const listener of listeners) {
    try {
      listener(event, origin);
    } catch {
      // Isolate individual listener errors so other views still sync
    }
  }
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (msg: MessageEvent) => {
        if (!isValidFsSyncEvent(msg.data)) return;
        if (msg.data.instanceId === INSTANCE_ID) return;
        notifyListeners(msg.data, 'remote');
      };
    } catch {
      channel = null;
    }
  }

  // Fallback cross-tab transport when BroadcastChannel is unavailable
  if (!channel) {
    window.addEventListener('storage', (ev: StorageEvent) => {
      if (ev.key !== STORAGE_FALLBACK_KEY || !ev.newValue) return;
      try {
        const parsed: unknown = JSON.parse(ev.newValue);
        if (!isValidFsSyncEvent(parsed)) return;
        if (parsed.instanceId === INSTANCE_ID) return;
        notifyListeners(parsed, 'remote');
      } catch {
        // Ignore malformed cross-tab payloads
      }
    });
  }
}

export function getFsSyncInstanceId(): string {
  return INSTANCE_ID;
}

export function publishFsSyncEvent(input: FsSyncPublishInput): FsSyncEvent {
  ensureInitialized();
  const event: FsSyncEvent = {
    ...input,
    instanceId: INSTANCE_ID,
    timestamp: Date.now(),
  } as FsSyncEvent;

  // 1. Immediately notify all subscribers in the current window (internal tabs, SplitPaneExplorer, etc.)
  notifyListeners(event, 'local');

  // 2. Broadcast to other browser tabs/windows sharing the same origin
  if (channel) {
    try {
      channel.postMessage(event);
    } catch {
      // Ignore postMessage failures (e.g. closed channel during unload)
    }
  } else if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_FALLBACK_KEY, JSON.stringify(event));
    } catch {
      // Ignore storage quota/privacy restrictions
    }
  }

  return event;
}

export function subscribeFsSync(listener: FsSyncListener): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isMatchingWorkspace(
  event: { workspaceId: string | null; workspaceName: string | null },
  target: { workspaceId: string | null; workspaceName: string | null }
): boolean {
  if (event.workspaceId && target.workspaceId) {
    return event.workspaceId === target.workspaceId;
  }
  if (event.workspaceName && target.workspaceName) {
    return event.workspaceName === target.workspaceName;
  }
  return false;
}

export function remapPathForRenames(
  path: string,
  items: RenamedSyncItem[]
): string {
  if (!path) return path;
  let next = path;
  for (const item of items) {
    if (next === item.oldPath) {
      next = item.newPath;
    } else if (
      item.kind === 'directory' &&
      next.startsWith(`${item.oldPath}/`)
    ) {
      next = `${item.newPath}/${next.slice(item.oldPath.length + 1)}`;
    }
  }
  return next;
}

export function remapPathForMoves(
  path: string,
  items: MovedSyncItem[]
): string {
  if (!path) return path;
  let next = path;
  for (const item of items) {
    if (next === item.oldPath) {
      next = item.newPath;
    } else if (
      item.kind === 'directory' &&
      next.startsWith(`${item.oldPath}/`)
    ) {
      next = `${item.newPath}/${next.slice(item.oldPath.length + 1)}`;
    }
  }
  return next;
}

export function isPathAffectedByDeletes(
  path: string,
  items: DeletedSyncItem[]
): { affected: boolean; fallbackParentPath: string } {
  if (!path) return { affected: false, fallbackParentPath: '' };
  for (const item of items) {
    if (
      path === item.path ||
      (item.kind === 'directory' && path.startsWith(`${item.path}/`))
    ) {
      return { affected: true, fallbackParentPath: item.parentPath };
    }
  }
  return { affected: false, fallbackParentPath: path };
}

export function doesEventTouchDirectory(
  event: FsSyncEvent,
  dirPath: string
): boolean {
  if (event.type === 'renamed') {
    return event.items.some(
      (item) =>
        item.parentPath === dirPath ||
        item.oldPath === dirPath ||
        item.newPath === dirPath ||
        (item.kind === 'directory' &&
          (dirPath.startsWith(`${item.oldPath}/`) ||
            dirPath.startsWith(`${item.newPath}/`)))
    );
  }
  if (event.type === 'deleted') {
    return event.items.some(
      (item) =>
        item.parentPath === dirPath ||
        item.path === dirPath ||
        (item.kind === 'directory' && dirPath.startsWith(`${item.path}/`))
    );
  }
  if (event.type === 'mutated') {
    if (event.affectedParentPaths.includes(dirPath)) return true;
    if (event.affectedParentPaths.includes('*')) return true;
    if (event.movedItems) {
      return event.movedItems.some(
        (m) =>
          m.oldPath === dirPath ||
          m.newPath === dirPath ||
          (m.kind === 'directory' &&
            (dirPath.startsWith(`${m.oldPath}/`) ||
              dirPath.startsWith(`${m.newPath}/`)))
      );
    }
  }
  return false;
}
