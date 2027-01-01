import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Download,
  Eye,
  FolderOpen,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { FileTypeIcon } from './FileTypeIcon';
import {
  formatBytes,
  formatDate,
  isImageExtension,
} from '../utils/fileHelpers';
import {
  getFolderColorPreset,
  makeLocalFolderColorKey,
  type FolderColorId,
} from '../utils/folderVisuals';
import type { FolderSizeInfo } from '../utils/folderSizeCalc';
import { compareNames } from '../utils/compareNames';

interface MillerColumnsViewProps {
  rootName: string | null;
  currentPath: string;
  currentEntries: LocalEntry[];
  indexedEntries: LocalEntry[];
  workspaceKey?: string;
  folderColors: Record<string, FolderColorId>;
  folderSizeMap: Map<string, FolderSizeInfo>;
  focusedEntryPath: string | null;
  selectedPaths: Set<string>;
  canMutate: boolean;
  onNavigatePath: (path: string) => void;
  onFocusEntry: (entry: LocalEntry) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onQuickLookEntry?: (entry: LocalEntry) => void;
  onDownloadEntry: (entry: LocalEntry) => void;
  onRenameEntry?: (entry: LocalEntry) => void;
  onDeleteEntry?: (entry: LocalEntry) => void;
  onContextMenuEntry?: (e: React.MouseEvent, entry: LocalEntry) => void;
  onBrowseZipEntry?: (entry: LocalEntry) => void;
  /** Drag between columns: onto a folder, or onto a column (its folder). */
  dropTargetPath: string | null;
  onDragStart: (e: React.DragEvent<HTMLElement>, entry: LocalEntry) => void;
  onDragEnd: () => void;
  onTargetDragOver: (e: React.DragEvent<HTMLElement>, path: string, label: string) => void;
  onTargetDragLeave: (e: React.DragEvent<HTMLElement>, path: string) => void;
  onTargetDrop: (e: React.DragEvent<HTMLElement>, path: string) => void;
}

function ImageColumnPreview({ entry }: { entry: LocalEntry }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    const load = async () => {
      try {
        let blob: Blob | null = null;
        if (entry.fallbackFile) {
          blob = entry.fallbackFile;
        } else if (entry.handle && entry.handle.kind === 'file') {
          blob = await (entry.handle as FileSystemFileHandle).getFile();
        } else if (entry.externalFileLoader) {
          blob = await entry.externalFileLoader();
        }
        if (!blob || !active) return;
        objectUrl = URL.createObjectURL(blob);
        setThumbUrl(objectUrl);
      } catch {
        // fallback to icon
      }
    };

    void load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry]);

  if (!thumbUrl) {
    return (
      <div className="w-full h-40 rounded-lg bg-slate-100/90 dark:bg-slate-800/70 flex items-center justify-center">
        <FileTypeIcon
          category={entry.category}
          extension={entry.extension}
          className="w-12 h-12"
        />
      </div>
    );
  }

  return (
    <div className="w-full h-44 rounded-lg bg-slate-100/80 dark:bg-slate-900/90 border border-slate-200/70 dark:border-white/[0.06] overflow-hidden flex items-center justify-center">
      <img
        src={thumbUrl}
        alt={entry.name}
        referrerPolicy="no-referrer"
        className="max-w-full max-h-full object-contain"
      />
    </div>
  );
}

/**
 * macOS Finder / RustyFiles style Miller Columns browser.
 * Renders ancestor folders side-by-side from root down to `currentPath`,
 * with an instant inspector preview column when a file is focused.
 */
export function MillerColumnsView({
  rootName,
  currentPath,
  currentEntries,
  indexedEntries,
  workspaceKey,
  folderColors,
  folderSizeMap,
  focusedEntryPath,
  selectedPaths,
  canMutate,
  onNavigatePath,
  onFocusEntry,
  onOpenEntry,
  onQuickLookEntry,
  onDownloadEntry,
  onRenameEntry,
  onDeleteEntry,
  onContextMenuEntry,
  onBrowseZipEntry,
  dropTargetPath,
  onDragStart,
  onDragEnd,
  onTargetDragOver,
  onTargetDragLeave,
  onTargetDrop,
}: MillerColumnsViewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  // Build fast lookup parentPath -> sorted children from indexedEntries,
  // overriding currentPath with live `currentEntries` for immediate freshness.
  const childrenByParent = useMemo(() => {
    const map = new Map<string, LocalEntry[]>();
    for (const entry of indexedEntries) {
      const parent = entry.parentPath.replace(/^\/+|\/+$/g, '');
      const list = map.get(parent) ?? [];
      list.push(entry);
      map.set(parent, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return compareNames(a.name, b.name);
      });
    }
    const cleanCurrent = currentPath.replace(/^\/+|\/+$/g, '');
    map.set(cleanCurrent, currentEntries);
    return map;
  }, [indexedEntries, currentPath, currentEntries]);

  // Column chain: [""] -> ["Seg1"] -> ["Seg1/Seg2"] -> ...
  const columns = useMemo(() => {
    const clean = currentPath.replace(/^\/+|\/+$/g, '');
    const segments = clean ? clean.split('/').filter(Boolean) : [];
    const chain: Array<{
      path: string;
      title: string;
      activeChildPath: string | null;
      items: LocalEntry[];
    }> = [];

    let acc = '';
    for (let i = 0; i <= segments.length; i += 1) {
      const nextSeg = segments[i];
      const activeChildPath = nextSeg ? (acc ? `${acc}/${nextSeg}` : nextSeg) : null;
      const items = childrenByParent.get(acc) ?? [];
      chain.push({
        path: acc,
        title: i === 0 ? rootName || 'Raiz' : segments[i - 1],
        activeChildPath,
        items,
      });
      if (nextSeg) {
        acc = activeChildPath!;
      }
    }
    return chain;
  }, [childrenByParent, currentPath, rootName]);

  const focusedFile = useMemo(() => {
    if (!focusedEntryPath) return null;
    const hit =
      currentEntries.find((e) => e.path === focusedEntryPath) ??
      indexedEntries.find((e) => e.path === focusedEntryPath) ??
      null;
    return hit && hit.kind === 'file' ? hit : null;
  }, [currentEntries, focusedEntryPath, indexedEntries]);

  // Smoothly keep the rightmost active column in view as the user drills deeper
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  }, [columns.length, focusedFile?.path]);

  return (
    <div
      ref={scrollerRef}
      className="flex-1 min-h-0 flex overflow-x-auto overflow-y-hidden divide-x divide-slate-200/80 dark:divide-white/[0.07] bg-white/50 dark:bg-transparent"
      role="treegrid"
      aria-label="Visualização em colunas"
    >
      {columns.map((col, colIndex) => {
        const isLastCol = colIndex === columns.length - 1;
        return (
          <section
            key={col.path || '__root'}
            data-column-path={col.path}
            onDragOver={(e) => onTargetDragOver(e, col.path, col.title)}
            onDragLeave={(e) => onTargetDragLeave(e, col.path)}
            onDrop={(e) => onTargetDrop(e, col.path)}
            className={`w-60 sm:w-64 shrink-0 flex flex-col min-h-0 bg-white/40 dark:bg-white/[0.01] ${
              dropTargetPath === col.path ? 'ring-2 ring-inset ring-blue-500/50' : ''
            }`}
          >
            <header className="h-8 px-3 border-b border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              <span className="truncate">{col.title}</span>
              <span className="tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                {col.items.length}
              </span>
            </header>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {col.items.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-slate-400 dark:text-slate-500">
                  Pasta vazia
                </div>
              ) : (
                col.items.map((entry) => {
                  const isDir = entry.kind === 'directory';
                  const isActiveBranch = col.activeChildPath === entry.path;
                  const isFocused = focusedEntryPath === entry.path;
                  const isSelected = selectedPaths.has(entry.path);
                  const colorId = isDir
                    ? folderColors[makeLocalFolderColorKey(workspaceKey, entry.path)]
                    : undefined;
                  const preset = isDir ? getFolderColorPreset(colorId) : null;
                  const folderStats = isDir ? folderSizeMap.get(entry.path) : undefined;

                  return (
                    <button
                      key={entry.path}
                      type="button"
                      data-entry-path={entry.path}
                      draggable={canMutate}
                      onDragStart={(e) => onDragStart(e, entry)}
                      onDragEnd={onDragEnd}
                      onDragOver={isDir ? (e) => onTargetDragOver(e, entry.path, entry.name) : undefined}
                      onDragLeave={isDir ? (e) => onTargetDragLeave(e, entry.path) : undefined}
                      onDrop={isDir ? (e) => onTargetDrop(e, entry.path) : undefined}
                      onClick={() => {
                        onFocusEntry(entry);
                        if (isDir) {
                          onNavigatePath(entry.path);
                        } else if (!isLastCol) {
                          onNavigatePath(col.path);
                        }
                      }}
                      onDoubleClick={() => {
                        if (!isDir) {
                          onOpenEntry(entry);
                        }
                      }}
                      onContextMenu={(e) => onContextMenuEntry?.(e, entry)}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-[13px] transition-colors group ${
                        isDir && dropTargetPath === entry.path ? 'ring-2 ring-blue-500 ' : ''
                      }${
                        isActiveBranch || isFocused || isSelected
                          ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-900 dark:text-blue-100 font-medium'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      {isDir && preset ? (
                        <span
                          className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${preset.tileClass}`}
                        >
                          <FileTypeIcon
                            category="folder"
                            name={entry.name}
                            folderColor={colorId}
                            className="w-3.5 h-3.5"
                          />
                        </span>
                      ) : (
                        <span className="w-6 h-6 flex items-center justify-center shrink-0">
                          <FileTypeIcon
                            category={entry.category}
                            extension={entry.extension}
                            className="w-4 h-4"
                          />
                        </span>
                      )}

                      <div className="min-w-0 flex-1">
                        <span className="block truncate leading-tight">
                          {entry.name}
                        </span>
                        {isDir && folderStats && (
                          <span className="block text-[10px] text-slate-400 dark:text-slate-500 tabular-nums leading-tight">
                            {formatBytes(folderStats.bytes)}
                          </span>
                        )}
                      </div>

                      {isDir && (
                        <ChevronRight
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActiveBranch
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-400/70 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                          }`}
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </section>
        );
      })}

      {/* Rightmost instant file inspector / preview column */}
      {focusedFile && (
        <aside className="w-72 sm:w-80 shrink-0 flex flex-col min-h-0 p-4 overflow-y-auto bg-slate-50/50 dark:bg-white/[0.015]">
          {isImageExtension(focusedFile.extension) ? (
            <ImageColumnPreview entry={focusedFile} />
          ) : (
            <div className="w-full h-36 rounded-lg bg-slate-100/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex items-center justify-center">
              <FileTypeIcon
                category={focusedFile.category}
                extension={focusedFile.extension}
                className="w-12 h-12"
              />
            </div>
          )}

          <div className="mt-3.5 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words leading-snug">
              {focusedFile.name}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {focusedFile.extension ? `.${focusedFile.extension.toUpperCase()}` : 'Arquivo'} ·{' '}
              {formatBytes(focusedFile.size)}
            </p>
          </div>

          <dl className="mt-4 pt-3 border-t border-slate-200/70 dark:border-white/[0.07] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Modificado</dt>
              <dd className="text-slate-800 dark:text-slate-200 tabular-nums">
                {formatDate(focusedFile.lastModified)}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400 shrink-0">Caminho</dt>
              <dd className="text-slate-700 dark:text-slate-300 font-mono text-[11px] text-right break-all">
                {focusedFile.parentPath || '/'}
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => onOpenEntry(focusedFile)}
              className="w-full h-8 px-3 rounded-lg ld-btn-primary text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Abrir arquivo</span>
            </button>

            {focusedFile.extension.toLowerCase() === 'zip' && onBrowseZipEntry && (
              <button
                type="button"
                onClick={() => onBrowseZipEntry(focusedFile)}
                className="w-full h-8 px-3 rounded-lg border border-amber-300/80 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-500/20 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Explorar ZIP como pasta</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              {onQuickLookEntry && (
                <button
                  type="button"
                  onClick={() => onQuickLookEntry(focusedFile)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Quick Look</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onDownloadEntry(focusedFile)}
                className="h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar</span>
              </button>
            </div>

            {canMutate && (onRenameEntry || onDeleteEntry) && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {onRenameEntry && (
                  <button
                    type="button"
                    onClick={() => onRenameEntry(focusedFile)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-white/[0.06] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Renomear</span>
                  </button>
                )}
                {onDeleteEntry && (
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(focusedFile)}
                    className="h-8 px-2.5 rounded-lg border border-red-200/70 dark:border-red-500/25 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
