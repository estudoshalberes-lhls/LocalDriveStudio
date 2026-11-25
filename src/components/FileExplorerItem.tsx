import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Eye,
  Loader2,
  Lock,
  MoreVertical,
  Star,
  StickyNote,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import type {
  ContentSearchHit,
  FileAnnotationMeta,
  FileTag,
  ListDensity,
  LocalEntry,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  getCategoryLabel,
  isImageExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

const GridImageThumbnail = memo(function GridImageThumbnail({
  entry,
  compact,
}: {
  entry: LocalEntry;
  compact: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    let loaded = false;
    setFailed(false);

    const loadThumb = async () => {
      if (loaded) return;
      loaded = true;
      try {
        const file = await readEntryFile(entryRef.current);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(file);
        setThumbUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      void loadThumb();
      return () => {
        cancelled = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadThumb();
          observer.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry.path, entry.size, entry.lastModified]);

  return (
    <div
      ref={containerRef}
      className={`${compact ? 'mt-2 h-24' : 'mt-2.5 h-28'} w-full rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center shrink-0`}
    >
      {thumbUrl && !failed ? (
        <img
          src={thumbUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <FileTypeIcon
          category={entry.category}
          extension={entry.extension}
          className="w-7 h-7 opacity-60"
        />
      )}
    </div>
  );
});

export interface FileExplorerItemProps {
  entry: LocalEntry;
  variant: 'list' | 'grid-folder' | 'grid-file';
  density: ListDensity;
  isFavorite: boolean;
  isSelected: boolean;
  isFocused: boolean;
  isDragging: boolean;
  isTransferring: boolean;
  isDropTarget: boolean;
  isCopyDrag: boolean;
  canMutate: boolean;
  isGlobalQuery: boolean;
  isMenuOpen: boolean;
  entryMeta?: FileAnnotationMeta;
  tagById: Map<string, FileTag>;
  contentHit?: ContentSearchHit;
  onItemClick: (e: React.MouseEvent, entry: LocalEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: LocalEntry) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onToggleSelect: (
    entry: LocalEntry,
    opts: { shiftKey: boolean; ctrlOrMeta: boolean }
  ) => void;
  onFocusEntry: (entry: LocalEntry, openPanel?: boolean) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onOpenMenu: (entry: LocalEntry, buttonEl: HTMLButtonElement) => void;
  onDragStart: (e: React.DragEvent<HTMLElement>, entry: LocalEntry) => void;
  onDragEnd: () => void;
  onTargetDragOver: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string,
    targetLabel: string
  ) => void;
  onTargetDragLeave: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string
  ) => void;
  onTargetDrop: (e: React.DragEvent<HTMLElement>, targetDirPath: string) => void;
}

export const FileExplorerItem = memo(function FileExplorerItem({
  entry,
  variant,
  density,
  isFavorite,
  isSelected,
  isFocused,
  isDragging,
  isTransferring,
  isDropTarget,
  isCopyDrag,
  canMutate,
  isGlobalQuery,
  isMenuOpen,
  entryMeta,
  tagById,
  contentHit,
  onItemClick,
  onContextMenu,
  onOpenEntry,
  onToggleSelect,
  onFocusEntry,
  onToggleFavorite,
  onOpenMenu,
  onDragStart,
  onDragEnd,
  onTargetDragOver,
  onTargetDragLeave,
  onTargetDrop,
}: FileExplorerItemProps) {
  const isCompact = density === 'compact';

  const entryTags = useMemo(() => {
    const tagIds = entryMeta?.tags;
    if (!tagIds || tagIds.length === 0) return [];
    const resolved: FileTag[] = [];
    for (const id of tagIds) {
      const found = tagById.get(id);
      if (found) resolved.push(found);
    }
    return resolved;
  }, [entryMeta?.tags, tagById]);

  const lowerExt = useMemo(() => entry.extension.toLowerCase(), [entry.extension]);
  const isEncrypted = lowerExt === 'ldenc';
  const isImgFile = useMemo(() => isImageExtension(lowerExt), [lowerExt]);
  const categoryLabel = useMemo(
    () => getCategoryLabel(entry.category, entry.extension),
    [entry.category, entry.extension]
  );
  const formattedDate = useMemo(
    () => (entry.kind === 'directory' ? '—' : formatDate(entry.lastModified)),
    [entry.kind, entry.lastModified]
  );
  const formattedSize = useMemo(
    () => (entry.kind === 'directory' ? '—' : formatBytes(entry.size)),
    [entry.kind, entry.size]
  );

  const hasNote = Boolean(entryMeta?.note?.trim());

  const menuButton = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenMenu(entry, e.currentTarget);
      }}
      className={`${isCompact ? 'p-1' : 'p-1.5'} rounded-md transition-colors ${
        isMenuOpen
          ? 'text-slate-900 dark:text-slate-100 bg-slate-200/80 dark:bg-slate-700'
          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`}
      aria-label={`Ações para ${entry.name}`}
      aria-expanded={isMenuOpen}
    >
      <MoreVertical className="w-4 h-4" />
    </button>
  );

  if (variant === 'list') {
    return (
      <div
        data-entry-path={entry.path}
        draggable={canMutate && !isTransferring}
        onDragStart={(e) => onDragStart(e, entry)}
        onDragEnd={onDragEnd}
        onDragOver={
          entry.kind === 'directory'
            ? (e) => onTargetDragOver(e, entry.path, entry.name)
            : undefined
        }
        onDragLeave={
          entry.kind === 'directory'
            ? (e) => onTargetDragLeave(e, entry.path)
            : undefined
        }
        onDrop={
          entry.kind === 'directory'
            ? (e) => onTargetDrop(e, entry.path)
            : undefined
        }
        onClick={(e) => onItemClick(e, entry)}
        onContextMenu={(e) => onContextMenu(e, entry)}
        onDoubleClick={() => onOpenEntry(entry)}
        className={`group flex items-center h-full w-full border-b border-slate-100 dark:border-slate-800/70 cursor-pointer transition-colors select-none rounded-md ${
          isDropTarget
            ? 'bg-blue-50 dark:bg-blue-950/60 ring-2 ring-inset ring-blue-500'
            : isSelected
              ? 'bg-blue-50/80 dark:bg-blue-950/45'
              : isFocused
                ? 'bg-slate-100/85 dark:bg-slate-800/70 ring-1 ring-inset ring-blue-500/35'
                : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/50'
        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
      >
        {/* Checkbox */}
        <div
          className="pl-2 pr-1 w-9 shrink-0 flex items-center"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(entry, {
              shiftKey: e.shiftKey,
              ctrlOrMeta: true,
            });
          }}
        >
          <button
            type="button"
            className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
            }`}
            aria-label={`Selecionar ${entry.name}`}
          >
            {isSelected && <Check className="w-3 h-3" />}
          </button>
        </div>

        {/* Name + Icon + Tags + Snippet */}
        <div className="flex-1 min-w-0 pl-2 pr-4 flex items-center gap-2.5">
          {isTransferring ? (
            <Loader2
              className={`${isCompact ? 'w-4 h-4' : 'w-5 h-5'} text-blue-600 dark:text-blue-400 animate-spin shrink-0`}
            />
          ) : isEncrypted ? (
            <Lock
              className={`${isCompact ? 'w-4 h-4' : 'w-5 h-5'} text-amber-500 shrink-0`}
            />
          ) : (
            <FileTypeIcon
              category={entry.category}
              extension={entry.extension}
              className={isCompact ? 'w-4 h-4' : 'w-5 h-5'}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`${isCompact ? 'text-[13px]' : 'text-sm'} font-medium text-slate-900 dark:text-slate-100 truncate`}
              >
                {entry.name}
              </span>
              {entryTags.length > 0 && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  {entryTags.map((t) => (
                    <span
                      key={t.id}
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: t.color }}
                      title={`Etiqueta: ${t.name}`}
                    />
                  ))}
                </span>
              )}
              {hasNote && (
                <span
                  title={`Nota: ${entryMeta?.note}`}
                  className="text-amber-500 shrink-0"
                >
                  <StickyNote className="w-3.5 h-3.5" />
                </span>
              )}
              {isDropTarget && (
                <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                  · {isCopyDrag ? 'Copiar aqui' : 'Mover aqui'}
                </span>
              )}
            </div>
            {contentHit ? (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                  {contentHit.matchCount}{' '}
                  {contentHit.matchCount === 1 ? 'ocorrência' : 'ocorrências'}
                </span>
                {' · '}
                <span>{contentHit.snippet}</span>
              </div>
            ) : (
              isGlobalQuery &&
              entry.parentPath && (
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {entry.parentPath}
                </div>
              )
            )}
          </div>
        </div>

        {/* Category */}
        <div className="w-36 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap truncate hidden md:block shrink-0">
          {categoryLabel}
        </div>

        {/* Last Modified */}
        <div className="w-40 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums hidden sm:block shrink-0">
          {formattedDate}
        </div>

        {/* Size */}
        <div className="w-24 px-3 text-xs text-slate-500 dark:text-slate-400 text-right whitespace-nowrap font-mono tabular-nums hidden sm:block shrink-0">
          {formattedSize}
        </div>

        {/* Actions */}
        <div className="pl-2 pr-1 w-28 shrink-0">
          <div className="flex items-center justify-end gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFocusEntry(entry, true);
              }}
              className={`${isCompact ? 'p-1' : 'p-1.5'} rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
              title="Prévia rápida e detalhes"
              aria-label={`Ver detalhes de ${entry.name}`}
            >
              <Eye className="w-4 h-4" />
            </button>
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(entry);
                }}
                className={`${isCompact ? 'p-1' : 'p-1.5'} rounded-md transition-colors ${
                  isFavorite
                    ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                    : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title={
                  isFavorite
                    ? 'Remover dos favoritos'
                    : 'Adicionar aos favoritos'
                }
                aria-label={
                  isFavorite
                    ? `Remover ${entry.name} dos favoritos`
                    : `Favoritar ${entry.name}`
                }
              >
                <Star
                  className={`w-4 h-4 ${isFavorite ? 'fill-amber-500' : ''}`}
                />
              </button>
            )}
            {menuButton}
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'grid-folder') {
    return (
      <div
        data-entry-path={entry.path}
        draggable={canMutate && !isTransferring}
        onDragStart={(e) => onDragStart(e, entry)}
        onDragEnd={onDragEnd}
        onDragOver={(e) => onTargetDragOver(e, entry.path, entry.name)}
        onDragLeave={(e) => onTargetDragLeave(e, entry.path)}
        onDrop={(e) => onTargetDrop(e, entry.path)}
        onClick={(e) => onItemClick(e, entry)}
        onContextMenu={(e) => onContextMenu(e, entry)}
        onDoubleClick={() => onOpenEntry(entry)}
        className={`group flex items-center justify-between gap-2 ${isCompact ? 'px-3 py-2' : 'px-3.5 py-2.5'} rounded-xl border cursor-pointer transition-colors h-full select-none ${
          isDropTarget
            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 ring-2 ring-blue-500/40'
            : isSelected || isFocused
              ? 'border-blue-400 dark:border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
              : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(entry, {
                shiftKey: e.shiftKey,
                ctrlOrMeta: true,
              });
            }}
            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
              isSelected
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
            }`}
            aria-label={`Selecionar ${entry.name}`}
          >
            {isSelected && <Check className="w-3 h-3" />}
          </button>
          {isTransferring ? (
            <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
          ) : (
            <FileTypeIcon category="folder" className="w-5 h-5" />
          )}
          <div className="min-w-0">
            <span
              className={`${isCompact ? 'text-[13px]' : 'text-sm'} font-medium text-slate-900 dark:text-slate-100 truncate block`}
            >
              {entry.name}
            </span>
            {isDropTarget && (
              <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block">
                {isCopyDrag ? 'Solte para copiar' : 'Solte para mover'}
              </span>
            )}
          </div>
        </div>
        {menuButton}
      </div>
    );
  }

  // variant === 'grid-file'
  return (
    <div
      data-entry-path={entry.path}
      draggable={canMutate && !isTransferring}
      onDragStart={(e) => onDragStart(e, entry)}
      onDragEnd={onDragEnd}
      onClick={(e) => onItemClick(e, entry)}
      onContextMenu={(e) => onContextMenu(e, entry)}
      onDoubleClick={() => onOpenEntry(entry)}
      className={`group flex flex-col justify-between ${isCompact ? 'p-3' : 'p-3.5'} rounded-xl border cursor-pointer transition-colors h-full select-none ${
        isSelected || isFocused
          ? 'border-blue-400 dark:border-blue-600 bg-blue-50/60 dark:bg-blue-950/35'
          : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
      } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(entry, {
                shiftKey: e.shiftKey,
                ctrlOrMeta: true,
              });
            }}
            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
              isSelected
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
            }`}
            aria-label={`Selecionar ${entry.name}`}
          >
            {isSelected && <Check className="w-3 h-3" />}
          </button>
          <div
            className={`${isCompact ? 'w-8 h-8' : 'w-9 h-9'} rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0`}
          >
            {isTransferring ? (
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
            ) : isEncrypted ? (
              <Lock className="w-4 h-4 text-amber-500" />
            ) : (
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className="w-4 h-4"
              />
            )}
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFocusEntry(entry, true);
            }}
            className="p-1.5 rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            title="Detalhes e prévia"
            aria-label={`Ver detalhes de ${entry.name}`}
          >
            <Eye className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(entry);
            }}
            className={`p-1.5 rounded-md transition-colors ${
              isFavorite
                ? 'text-amber-500'
                : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500'
            }`}
            aria-label={`Favoritar ${entry.name}`}
          >
            <Star
              className={`w-4 h-4 ${isFavorite ? 'fill-amber-500' : ''}`}
            />
          </button>
          {menuButton}
        </div>
      </div>

      {isImgFile && <GridImageThumbnail entry={entry} compact={isCompact} />}

      <div className={`${isCompact ? 'mt-2' : 'mt-2.5'} min-w-0`}>
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`${isCompact ? 'text-[13px]' : 'text-sm'} font-medium text-slate-900 dark:text-slate-100 truncate`}
            title={entry.name}
          >
            {entry.name}
          </span>
          {hasNote && (
            <span
              title={`Nota: ${entryMeta?.note}`}
              className="text-amber-500 shrink-0"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="truncate">
            {entry.extension ? entry.extension.toUpperCase() : 'ARQ'} ·{' '}
            {formattedSize}
          </span>
          {entryTags.length > 0 && (
            <span className="inline-flex items-center gap-1 shrink-0">
              {entryTags.map((t) => (
                <span
                  key={t.id}
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: t.color }}
                  title={`Etiqueta: ${t.name}`}
                />
              ))}
            </span>
          )}
        </div>
        {contentHit && (
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
            <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
              {contentHit.matchCount}x
            </span>{' '}
            {contentHit.snippet}
          </p>
        )}
      </div>
    </div>
  );
});
