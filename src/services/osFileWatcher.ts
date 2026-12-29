import type {
  ExtendedFileSystemDirectoryHandle,
  LocalEntry,
} from '../types/files';
import {
  isIgnoredSystemEntry,
  listDirectoryEntries,
  resolveDirectoryByPath,
  TRASH_DIR_NAME,
} from './fileSystem';

export type OsWatcherMode = 'observer-recursive' | 'observer-dir' | 'poll-focus';

export type OsChangeSource = 'observer' | 'poll' | 'focus' | 'manual';

export interface OsExternalChangeItem {
  id: string;
  name: string;
  path: string;
  kind: 'file' | 'directory';
  changeType: 'added' | 'removed' | 'modified';
  timestamp: number;
  source: OsChangeSource;
}

export interface OsDirectoryDiff {
  hasChanges: boolean;
  added: LocalEntry[];
  removed: LocalEntry[];
  modified: LocalEntry[];
  items: OsExternalChangeItem[];
}

interface NativeFileSystemChangeRecord {
  type?: 'appeared' | 'disappeared' | 'modified' | 'moved' | 'unknown' | 'errored';
  relativePathComponents?: string[];
  changedHandle?: FileSystemHandle | null;
}

interface NativeFileSystemObserver {
  observe: (
    handle: FileSystemHandle,
    options?: { recursive?: boolean }
  ) => Promise<void>;
  disconnect: () => void;
}

type NativeFileSystemObserverCtor = new (
  callback: (records: NativeFileSystemChangeRecord[]) => void
) => NativeFileSystemObserver;

function getNativeObserverCtor(): NativeFileSystemObserverCtor | null {
  if (typeof window === 'undefined') return null;
  const ctor = (
    window as unknown as {
      FileSystemObserver?: NativeFileSystemObserverCtor;
    }
  ).FileSystemObserver;
  return typeof ctor === 'function' ? ctor : null;
}

export function isFileSystemObserverSupported(): boolean {
  return getNativeObserverCtor() !== null;
}

export function diffDirectorySnapshots(
  prevEntries: LocalEntry[],
  nextEntries: LocalEntry[],
  source: OsChangeSource
): OsDirectoryDiff {
  const prevMap = new Map<string, LocalEntry>();
  for (const e of prevEntries) {
    if (e.name === TRASH_DIR_NAME || isIgnoredSystemEntry(e.name)) continue;
    prevMap.set(e.path, e);
  }

  const nextMap = new Map<string, LocalEntry>();
  for (const e of nextEntries) {
    if (e.name === TRASH_DIR_NAME || isIgnoredSystemEntry(e.name)) continue;
    nextMap.set(e.path, e);
  }

  const added: LocalEntry[] = [];
  const removed: LocalEntry[] = [];
  const modified: LocalEntry[] = [];
  const now = Date.now();

  for (const [path, next] of nextMap) {
    const prev = prevMap.get(path);
    if (!prev) {
      added.push(next);
    } else if (
      prev.kind !== next.kind ||
      prev.size !== next.size ||
      (next.kind === 'file' && prev.lastModified !== next.lastModified)
    ) {
      modified.push(next);
    }
  }

  for (const [path, prev] of prevMap) {
    if (!nextMap.has(path)) {
      removed.push(prev);
    }
  }

  const items: OsExternalChangeItem[] = [
    ...added.map((e) => ({
      id: `ext-add-${e.path}-${now}-${Math.random().toString(36).slice(2, 5)}`,
      name: e.name,
      path: e.path,
      kind: e.kind,
      changeType: 'added' as const,
      timestamp: now,
      source,
    })),
    ...modified.map((e) => ({
      id: `ext-mod-${e.path}-${now}-${Math.random().toString(36).slice(2, 5)}`,
      name: e.name,
      path: e.path,
      kind: e.kind,
      changeType: 'modified' as const,
      timestamp: now,
      source,
    })),
    ...removed.map((e) => ({
      id: `ext-rem-${e.path}-${now}-${Math.random().toString(36).slice(2, 5)}`,
      name: e.name,
      path: e.path,
      kind: e.kind,
      changeType: 'removed' as const,
      timestamp: now,
      source,
    })),
  ];

  return {
    hasChanges: added.length > 0 || removed.length > 0 || modified.length > 0,
    added,
    removed,
    modified,
    items,
  };
}

export interface OsDirectoryWatcherOptions {
  rootHandle: ExtendedFileSystemDirectoryHandle;
  getCurrentPath: () => string;
  getCurrentEntries: () => LocalEntry[];
  /** Suppress notifications briefly right after an internal mutation triggered by this app */
  isInternalMutationSuppressed?: () => boolean;
  pollIntervalMs?: number;
  onModeChange?: (mode: OsWatcherMode) => void;
  onExternalChanges: (diff: OsDirectoryDiff, dirPath: string) => void | Promise<void>;
  onExternalSubtreeActivity?: (relativePaths: string[]) => void | Promise<void>;
}

export interface OsDirectoryWatcherController {
  stop: () => void;
  triggerCheck: (source?: OsChangeSource) => Promise<boolean>;
}

export function startOsDirectoryWatcher(
  options: OsDirectoryWatcherOptions
): OsDirectoryWatcherController {
  const {
    rootHandle,
    getCurrentPath,
    getCurrentEntries,
    isInternalMutationSuppressed,
    pollIntervalMs = 3000,
    onModeChange,
    onExternalChanges,
    onExternalSubtreeActivity,
  } = options;

  let stopped = false;
  let checking = false;
  let lastCheckAt = 0;
  let observer: NativeFileSystemObserver | null = null;
  let observerDebounce: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let activeMode: OsWatcherMode = 'poll-focus';

  const setMode = (mode: OsWatcherMode) => {
    activeMode = mode;
    onModeChange?.(mode);
  };

  const checkActiveDirectory = async (
    source: OsChangeSource,
    force = false
  ): Promise<boolean> => {
    if (stopped) return false;
    const now = Date.now();
    if (checking) return false;
    if (!force && now - lastCheckAt < 900) return false;
    if (!force && isInternalMutationSuppressed?.()) return false;

    checking = true;
    lastCheckAt = now;
    try {
      const dirPath = getCurrentPath();
      const dirHandle = await resolveDirectoryByPath(rootHandle, dirPath);
      if (stopped) return false;
      const liveEntries = await listDirectoryEntries(dirHandle, dirPath, {
        skipMagicSniff: true,
      });
      if (stopped) return false;
      // Ensure user didn't navigate away while reading the directory
      if (dirPath !== getCurrentPath()) return false;

      const diff = diffDirectorySnapshots(
        getCurrentEntries(),
        liveEntries,
        source
      );
      if (diff.hasChanges) {
        await onExternalChanges(diff, dirPath);
        return true;
      }
      return false;
    } catch {
      // Directory might have been renamed/deleted externally or permission revoked
      return false;
    } finally {
      checking = false;
    }
  };

  const onWindowFocus = () => {
    void checkActiveDirectory('focus');
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void checkActiveDirectory('focus');
    }
  };

  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Attempt native FileSystemObserver first (recursive, falling back to non-recursive)
  const setupObserver = async () => {
    const ObserverCtor = getNativeObserverCtor();
    if (!ObserverCtor || stopped) {
      setMode('poll-focus');
      return;
    }

    try {
      const pendingRelPaths = new Set<string>();
      const inst = new ObserverCtor((records) => {
        if (stopped) return;
        for (const rec of records) {
          const rel = Array.isArray(rec.relativePathComponents)
            ? rec.relativePathComponents.filter(Boolean).join('/')
            : '';
          const leaf = rel.split('/').pop() ?? '';
          if (rel && !rel.startsWith(TRASH_DIR_NAME) && !isIgnoredSystemEntry(leaf)) {
            pendingRelPaths.add(rel);
          }
        }
        if (observerDebounce) clearTimeout(observerDebounce);
        observerDebounce = setTimeout(() => {
          const captured = Array.from(pendingRelPaths);
          pendingRelPaths.clear();
          void (async () => {
            const changedCurrent = await checkActiveDirectory('observer', true);
            if (
              !changedCurrent &&
              captured.length > 0 &&
              !isInternalMutationSuppressed?.()
            ) {
              await onExternalSubtreeActivity?.(captured);
            }
          })();
        }, 350);
      });

      observer = inst;

      try {
        await inst.observe(rootHandle, { recursive: true });
        if (!stopped) setMode('observer-recursive');
        return;
      } catch {
        // Fallback to non-recursive observation on root handle
      }

      try {
        await inst.observe(rootHandle, { recursive: false });
        if (!stopped) setMode('observer-dir');
        return;
      } catch {
        try {
          inst.disconnect();
        } catch {
          // ignore
        }
        observer = null;
        if (!stopped) setMode('poll-focus');
      }
    } catch {
      if (!stopped) setMode('poll-focus');
    }
  };

  void setupObserver();

  // Adaptive lightweight polling: scales interval by folder size so large folders never stutter
  const startPolling = () => {
    pollTimer = setInterval(() => {
      if (stopped || document.visibilityState !== 'visible') return;
      const elapsed = Date.now() - lastCheckAt;
      if (activeMode === 'observer-recursive') {
        if (elapsed < 30_000) return;
      } else {
        const entryCount = getCurrentEntries().length;
        const adaptiveMinMs =
          entryCount > 500
            ? 25_000
            : entryCount > 120
              ? 12_000
              : Math.max(4500, pollIntervalMs);
        if (elapsed < adaptiveMinMs) return;
      }
      void checkActiveDirectory('poll');
    }, Math.max(2500, pollIntervalMs));
  };
  startPolling();

  return {
    stop: () => {
      stopped = true;
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (observerDebounce) {
        clearTimeout(observerDebounce);
        observerDebounce = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (observer) {
        try {
          observer.disconnect();
        } catch {
          // ignore
        }
        observer = null;
      }
    },
    triggerCheck: (source: OsChangeSource = 'manual') =>
      checkActiveDirectory(source, true),
  };
}

export interface OpenFileExternalWatcherOptions {
  fileHandle: FileSystemFileHandle;
  getLastKnownModified: () => number;
  getLastKnownSize: () => number;
  isSaving: () => boolean;
  onExternalModify: (meta: { lastModified: number; size: number }) => void;
  onExternalDelete: () => void;
}

export function startOpenFileExternalWatcher(
  options: OpenFileExternalWatcherOptions
): { stop: () => void } {
  const {
    fileHandle,
    getLastKnownModified,
    getLastKnownSize,
    isSaving,
    onExternalModify,
    onExternalDelete,
  } = options;

  let stopped = false;
  let checking = false;
  let observer: NativeFileSystemObserver | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const checkFile = async () => {
    if (stopped || checking || isSaving()) return;
    checking = true;
    try {
      const file = await fileHandle.getFile();
      if (stopped || isSaving()) return;
      const knownMod = getLastKnownModified();
      const knownSize = getLastKnownSize();
      if (
        (knownMod > 0 && file.lastModified > knownMod + 500) ||
        (knownSize >= 0 && file.size !== knownSize && file.lastModified !== knownMod)
      ) {
        onExternalModify({
          lastModified: file.lastModified,
          size: file.size,
        });
      }
    } catch (err) {
      if (
        !stopped &&
        err instanceof DOMException &&
        err.name === 'NotFoundError'
      ) {
        onExternalDelete();
      }
    } finally {
      checking = false;
    }
  };

  const scheduleCheck = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      void checkFile();
    }, 300);
  };

  const onFocus = () => void checkFile();
  const onVis = () => {
    if (document.visibilityState === 'visible') void checkFile();
  };

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVis);

  const ObserverCtor = getNativeObserverCtor();
  if (ObserverCtor) {
    try {
      const inst = new ObserverCtor(() => {
        scheduleCheck();
      });
      observer = inst;
      void inst.observe(fileHandle).catch(() => {
        try {
          inst.disconnect();
        } catch {
          // ignore
        }
        observer = null;
      });
    } catch {
      observer = null;
    }
  }

  const timer = setInterval(() => {
    if (stopped || document.visibilityState !== 'visible') return;
    void checkFile();
  }, 2800);

  return {
    stop: () => {
      stopped = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
      if (debounceTimer) clearTimeout(debounceTimer);
      if (observer) {
        try {
          observer.disconnect();
        } catch {
          // ignore
        }
        observer = null;
      }
    },
  };
}
