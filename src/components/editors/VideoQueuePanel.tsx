import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  CornerLeftUp,
  Film,
  FolderOpen,
  ListVideo,
  Loader2,
  Play,
  Search,
  Shuffle,
  X,
} from 'lucide-react';
import { readEntryFile } from '../../services/fileSystem';
import { loadCachedThumbnail, saveCachedThumbnail } from '../../services/storage';
import { enqueueThumbnailTask } from '../../services/thumbnailQueue';
import type { LocalEntry, MediaResumeRecord } from '../../types/files';
import {
  formatBytes,
  isTranscodeRecommendedVideoExtension,
  isVideoExtension,
} from '../../utils/fileHelpers';
import { formatMediaTime } from './mediaViewerHelpers';

const QUEUE_THUMB_MAX_DIM = 220;

export const VideoQueueThumbnail = memo(function VideoQueueThumbnail({
  item,
  workspaceKey,
  isCurrent,
  progressPct,
  thumbRefreshTick = 0,
}: {
  item: LocalEntry;
  workspaceKey?: string;
  isCurrent?: boolean;
  progressPct?: number;
  thumbRefreshTick?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ac = new AbortController();
    let cancelled = false;
    let loaded = false;

    const loadThumb = async () => {
      if (loaded || cancelled) return;
      loaded = true;
      const current = itemRef.current;
      try {
        if (workspaceKey) {
          const cached = await loadCachedThumbnail(
            workspaceKey,
            `vid:${current.path}`,
            current.size,
            current.lastModified
          );
          if (cancelled) return;
          if (cached) {
            setThumbUrl(cached);
            return;
          }
        }

        // Evita decodificação pesada (FFmpeg/WASM) para gerar miniaturas de formatos legados (.flv, .mkv, .avi)
        if (isTranscodeRecommendedVideoExtension(current.extension)) {
          return;
        }

        await enqueueThumbnailTask(async () => {
          if (cancelled || ac.signal.aborted) return;
          const file = await readEntryFile(current);
          if (cancelled || ac.signal.aborted) return;
          const tempUrl = URL.createObjectURL(file);
          try {
            const vid = document.createElement('video');
            vid.muted = true;
            vid.playsInline = true;
            vid.preload = 'metadata';
            vid.src = tempUrl;

            await new Promise<void>((resolve, reject) => {
              const timeout = window.setTimeout(
                () => reject(new Error('timeout')),
                3200
              );
              vid.onloadedmetadata = () => {
                if (Number.isFinite(vid.duration) && vid.duration > 0) {
                  setDurationSec(vid.duration);
                }
                vid.currentTime = Math.min(
                  1.5,
                  Math.max(0.1, (vid.duration || 2) * 0.15)
                );
              };
              vid.onseeked = () => {
                window.clearTimeout(timeout);
                resolve();
              };
              vid.onerror = () => {
                window.clearTimeout(timeout);
                reject(new Error('video decode err'));
              };
            });

            if (cancelled) return;
            if (vid.videoWidth > 0 && vid.videoHeight > 0) {
              const scale = Math.min(
                1,
                QUEUE_THUMB_MAX_DIM / Math.max(vid.videoWidth, vid.videoHeight)
              );
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
              canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
                setThumbUrl(dataUrl);
                if (workspaceKey) {
                  void saveCachedThumbnail(
                    workspaceKey,
                    `vid:${current.path}`,
                    current.size,
                    current.lastModified,
                    dataUrl
                  );
                }
              }
            }
          } finally {
            URL.revokeObjectURL(tempUrl);
          }
        }, ac.signal);
      } catch {
        // Mantém fallback visual com ícone de vídeo + extensão
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      void loadThumb();
      return () => {
        cancelled = true;
        ac.abort();
      };
    }

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadThumb();
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);

    return () => {
      cancelled = true;
      ac.abort();
      observer.disconnect();
    };
  }, [item.path, item.size, item.lastModified, workspaceKey, thumbRefreshTick]);

  const extLabel = item.extension.toUpperCase();

  return (
    <div
      ref={containerRef}
      className="relative w-24 aspect-video rounded-md overflow-hidden bg-slate-900 border border-slate-200/70 dark:border-slate-700/80 flex items-center justify-center shrink-0"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-0.5 text-slate-400">
          <Film className="w-4 h-4 text-blue-400/90" />
          {extLabel && (
            <span className="text-[9px] font-mono font-semibold uppercase tracking-wide text-slate-300">
              {extLabel}
            </span>
          )}
        </div>
      )}

      {isCurrent ? (
        <span className="absolute inset-0 bg-blue-950/35 flex items-center justify-center">
          <span className="w-6 h-6 rounded-full bg-blue-600/95 text-white flex items-center justify-center shadow">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
        </span>
      ) : (
        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute inset-0 bg-black/35 flex items-center justify-center">
          <span className="w-6 h-6 rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow">
            <Play className="w-3 h-3 fill-current ml-0.5" />
          </span>
        </span>
      )}

      {durationSec !== null && durationSec > 0 && (
        <span className="absolute bottom-1 right-1 px-1 py-px rounded bg-black/80 text-[9px] font-mono tabular-nums text-white leading-tight">
          {formatMediaTime(durationSec)}
        </span>
      )}

      {typeof progressPct === 'number' && progressPct > 1 && (
        <span className="absolute bottom-0 inset-x-0 h-0.5 bg-black/50">
          <span
            className="block h-full bg-blue-500"
            style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }}
          />
        </span>
      )}
    </div>
  );
});

export interface VideoQueuePanelProps {
  entry: LocalEntry;
  videoQueue: LocalEntry[];
  currentVideoIndex: number;
  nextVideoEntry: LocalEntry | null;
  upcomingVideos: { item: LocalEntry; folderIndex: number }[];
  previousVideos: { item: LocalEntry; folderIndex: number }[];
  queueSearchQuery: string;
  onQueueSearchQueryChange: (query: string) => void;
  currentTime: number;
  duration: number;
  progressPct: number;
  workspaceKey?: string;
  thumbRefreshTick?: number;
  mediaResumeMap: Record<string, MediaResumeRecord>;
  autoPlayNextVideo: boolean;
  onToggleAutoPlayNextVideo?: () => void;
  shuffleQueue: boolean;
  onToggleShuffleQueue: () => void;
  onToggleQueuePanel: () => void;
  onSelectVideo?: (entry: LocalEntry) => void;
  rootName?: string | null;
  browseFolderPaths?: string[];
  allVideoEntries?: LocalEntry[];
  onBrowseDirectory?: (dirPath: string) => Promise<LocalEntry[]>;
}

export function VideoQueuePanel({
  entry,
  videoQueue,
  currentVideoIndex,
  nextVideoEntry,
  upcomingVideos,
  previousVideos,
  queueSearchQuery,
  onQueueSearchQueryChange,
  currentTime,
  duration,
  progressPct,
  workspaceKey,
  thumbRefreshTick = 0,
  mediaResumeMap,
  autoPlayNextVideo,
  onToggleAutoPlayNextVideo,
  shuffleQueue,
  onToggleShuffleQueue,
  onToggleQueuePanel,
  onSelectVideo,
  rootName = null,
  browseFolderPaths = [],
  allVideoEntries = [],
  onBrowseDirectory,
}: VideoQueuePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [activeTab, setActiveTab] = useState<'queue' | 'folders'>('queue');
  const [browserDirPath, setBrowserDirPath] = useState<string>(
    () => entry.parentPath || ''
  );
  const [browserEntries, setBrowserEntries] = useState<LocalEntry[]>([]);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserSearch, setBrowserSearch] = useState('');
  const [showAllWorkspaceVideos, setShowAllWorkspaceVideos] = useState(false);

  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [entry.path]);

  useEffect(() => {
    if (activeTab !== 'folders' || !onBrowseDirectory) return;
    let cancelled = false;
    setBrowserLoading(true);
    void onBrowseDirectory(browserDirPath)
      .then((items) => {
        if (!cancelled) {
          setBrowserEntries(items);
          setBrowserLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBrowserEntries([]);
          setBrowserLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, browserDirPath, onBrowseDirectory]);

  const browserFolders = useMemo(() => {
    const q = browserSearch.trim().toLowerCase();
    return browserEntries.filter(
      (item) =>
        item.kind === 'directory' &&
        (!q || item.name.toLowerCase().includes(q))
    );
  }, [browserEntries, browserSearch]);

  const browserVideos = useMemo(() => {
    const q = browserSearch.trim().toLowerCase();
    const source = showAllWorkspaceVideos
      ? allVideoEntries
      : browserEntries.filter(
          (item) => item.kind === 'file' && isVideoExtension(item.extension)
        );
    if (!q) return source;
    return source.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q)
    );
  }, [allVideoEntries, browserEntries, browserSearch, showAllWorkspaceVideos]);

  return (
    <aside
      aria-label="Fila e navegador de vídeos"
      className="w-full lg:w-80 xl:w-[22rem] shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden flex flex-col max-h-[420px] lg:max-h-[calc(70vh+58px)]"
    >
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/90 shrink-0">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'queue'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ListVideo className="w-3.5 h-3.5" />
            <span>Fila</span>
            <span className="font-mono tabular-nums text-[10px] opacity-80">
              {currentVideoIndex >= 0 ? currentVideoIndex + 1 : 1}/{videoQueue.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('folders')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'folders'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Pastas</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleShuffleQueue}
            className={`p-1 rounded transition-colors ${
              shuffleQueue
                ? 'bg-violet-600 text-white'
                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
            }`}
            title={
              shuffleQueue
                ? 'Modo aleatório ativado (clique para desativar)'
                : 'Ativar ordem aleatória na fila'
            }
            aria-label="Modo aleatório"
            aria-pressed={shuffleQueue}
          >
            <Shuffle className="w-3 h-3" />
          </button>

          {onToggleAutoPlayNextVideo && (
            <button
              type="button"
              onClick={onToggleAutoPlayNextVideo}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                autoPlayNextVideo
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700'
              }`}
              title={
                autoPlayNextVideo
                  ? 'Reprodução automática ativada'
                  : 'Reprodução automática desativada'
              }
              aria-pressed={autoPlayNextVideo}
            >
              Auto {autoPlayNextVideo ? 'ON' : 'OFF'}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleQueuePanel}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Ocultar fila de vídeos"
            aria-label="Ocultar fila de vídeos"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {activeTab === 'folders' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0 bg-slate-50/50 dark:bg-slate-900/50">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!browserDirPath || showAllWorkspaceVideos}
                onClick={() => {
                  const parts = browserDirPath.split('/').filter(Boolean);
                  parts.pop();
                  setBrowserDirPath(parts.join('/'));
                }}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                title="Subir uma pasta"
              >
                <CornerLeftUp className="w-3.5 h-3.5" />
              </button>

              <select
                value={showAllWorkspaceVideos ? '__all__' : browserDirPath}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__all__') {
                    setShowAllWorkspaceVideos(true);
                  } else {
                    setShowAllWorkspaceVideos(false);
                    setBrowserDirPath(val);
                  }
                }}
                className="flex-1 h-7 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 truncate"
                aria-label="Selecionar pasta de vídeos"
              >
                <option value="">
                  📁 {rootName || 'Pasta Raiz'}
                </option>
                {browseFolderPaths
                  .filter((p) => p !== '')
                  .map((p) => (
                    <option key={p} value={p}>
                      📁 {p}
                    </option>
                  ))}
                {allVideoEntries.length > 0 && (
                  <option value="__all__">
                    🎬 Todos os vídeos do HD ({allVideoEntries.length})
                  </option>
                )}
              </select>
            </div>

            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={browserSearch}
                onChange={(e) => setBrowserSearch(e.target.value)}
                placeholder="Buscar vídeo ou subpasta..."
                className="w-full h-7 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {browserSearch && (
                <button
                  type="button"
                  onClick={() => setBrowserSearch('')}
                  className="absolute right-1.5 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {browserLoading ? (
              <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                <span>Lendo pasta...</span>
              </div>
            ) : (
              <>
                {!showAllWorkspaceVideos &&
                  browserFolders.map((folder) => (
                    <button
                      key={folder.path}
                      type="button"
                      onClick={() => setBrowserDirPath(folder.path)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FolderOpen className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                          {folder.name}
                        </span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                  ))}

                {browserVideos.map((vid) => {
                  const isCurrent = vid.path === entry.path;
                  const savedResume = mediaResumeMap[vid.path];
                  const savedPct =
                    savedResume && savedResume.duration > 0
                      ? (savedResume.position / savedResume.duration) * 100
                      : 0;
                  return (
                    <button
                      key={vid.path}
                      type="button"
                      onClick={() => onSelectVideo?.(vid)}
                      className={`group w-full text-left p-2.5 flex items-start gap-2.5 transition-colors ${
                        isCurrent
                          ? 'bg-blue-50/80 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <VideoQueueThumbnail
                        item={vid}
                        workspaceKey={workspaceKey}
                        isCurrent={isCurrent}
                        progressPct={savedPct}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 line-clamp-2 leading-snug">
                          {vid.name}
                        </p>
                        {showAllWorkspaceVideos && vid.parentPath && (
                          <p className="text-[10px] text-slate-400 truncate mt-0.5">
                            📁 {vid.parentPath}
                          </p>
                        )}
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="font-mono uppercase">
                            {vid.extension}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(vid.size)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}

                {browserFolders.length === 0 && browserVideos.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                    <p>Nenhum vídeo nesta pasta.</p>
                    {!showAllWorkspaceVideos && allVideoEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAllWorkspaceVideos(true)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700"
                      >
                        Ver todos os vídeos do HD ({allVideoEntries.length})
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          {videoQueue.length > 6 && (
            <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={queueSearchQuery}
                  onChange={(e) => onQueueSearchQueryChange(e.target.value)}
                  placeholder="Filtrar vídeos na pasta..."
                  className="w-full h-7 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
                {queueSearchQuery && (
                  <button
                    type="button"
                    onClick={() => onQueueSearchQueryChange('')}
                    className="absolute right-1.5 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label="Limpar filtro"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          <div
            ref={scrollContainerRef}
            className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70"
          >
        {/* Vídeo atual */}
        <div className="p-2.5 bg-blue-50/75 dark:bg-blue-950/35 border-l-2 border-l-blue-600">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
              Reproduzindo agora
            </span>
            <span className="text-[10px] font-mono tabular-nums text-blue-700/80 dark:text-blue-300/80">
              {formatMediaTime(currentTime)}
              {duration > 0 ? ` / ${formatMediaTime(duration)}` : ''}
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <VideoQueueThumbnail
              item={entry}
              workspaceKey={workspaceKey}
              isCurrent
              progressPct={progressPct}
              thumbRefreshTick={thumbRefreshTick}
            />
            <div className="min-w-0 flex-1">
              <p
                className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug"
                title={entry.name}
              >
                {entry.name}
              </p>
              <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="px-1 py-px rounded bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-mono font-medium uppercase">
                  {entry.extension}
                </span>
                <span>{formatBytes(entry.size)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Próximos vídeos na pasta */}
        {upcomingVideos.length > 0 ? (
          <div>
            <div className="px-3 py-1.5 bg-slate-50/80 dark:bg-slate-800/40 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>A seguir na pasta ({upcomingVideos.length})</span>
              {shuffleQueue && (
                <span className="text-violet-600 dark:text-violet-400 font-medium normal-case">
                  Aleatório ativo
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {upcomingVideos.map(({ item, folderIndex }, idx) => {
                const savedResume = mediaResumeMap[item.path];
                const savedPct =
                  savedResume && savedResume.duration > 0
                    ? (savedResume.position / savedResume.duration) * 100
                    : 0;
                const isImmediateNext =
                  !shuffleQueue && nextVideoEntry?.path === item.path && idx === 0;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => onSelectVideo?.(item)}
                    className="group w-full text-left p-2.5 flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                    title={`Reproduzir ${item.name}`}
                  >
                    <VideoQueueThumbnail
                      item={item}
                      workspaceKey={workspaceKey}
                      progressPct={savedPct}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className="text-[10px] font-mono tabular-nums text-slate-400">
                          #{folderIndex + 1}
                        </span>
                        {isImmediateNext && (
                          <span className="px-1.5 py-px rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[9px] font-semibold uppercase">
                            Próximo
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 line-clamp-2 leading-snug transition-colors">
                        {item.name}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-mono uppercase">{item.extension}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(item.size)}</span>
                        {savedResume && savedResume.duration > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-blue-600 dark:text-blue-400">
                              {formatMediaTime(savedResume.position)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          !queueSearchQuery.trim() && (
            <div className="px-3.5 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-800/30">
              {shuffleQueue
                ? 'Modo aleatório ativado: ao terminar, um vídeo diferente da pasta será sorteado se o modo Auto estiver ativo.'
                : 'Último vídeo da pasta. Ao terminar, reinicia do primeiro vídeo se o modo Auto estiver ativo.'}
            </div>
          )
        )}

        {/* Vídeos anteriores na pasta */}
        {previousVideos.length > 0 && (
          <div>
            <div className="px-3 py-1.5 bg-slate-50/80 dark:bg-slate-800/40 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Anteriores na pasta ({previousVideos.length})
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {previousVideos.map(({ item, folderIndex }) => {
                const savedResume = mediaResumeMap[item.path];
                const savedPct =
                  savedResume && savedResume.duration > 0
                    ? (savedResume.position / savedResume.duration) * 100
                    : 0;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => onSelectVideo?.(item)}
                    className="group w-full text-left p-2.5 flex items-start gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                    title={`Reproduzir ${item.name}`}
                  >
                    <VideoQueueThumbnail
                      item={item}
                      workspaceKey={workspaceKey}
                      progressPct={savedPct}
                    />
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        #{folderIndex + 1}
                      </span>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-200 group-hover:text-blue-600 dark:group-hover:text-blue-400 line-clamp-2 leading-snug transition-colors">
                        {item.name}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="font-mono uppercase">{item.extension}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(item.size)}</span>
                        {savedResume && savedResume.duration > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-blue-600 dark:text-blue-400">
                              {formatMediaTime(savedResume.position)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {queueSearchQuery.trim() &&
          upcomingVideos.length === 0 &&
          previousVideos.length === 0 && (
            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum vídeo encontrado para “{queueSearchQuery}”.
            </div>
          )}
          </div>
        </>
      )}
    </aside>
  );
}
