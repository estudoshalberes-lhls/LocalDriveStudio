import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Film,
  History,
  Info,
  Layers,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import type { LocalEntry, MediaResumeRecord } from '../types/files';
import {
  buildVideoCatalog,
  buildVideoItem,
  findNextEpisode,
  formatEpisodeCode,
  formatSeasonLabel,
  formatVideoKindLabel,
  searchVideos,
  seriesKey,
  type SeriesGroup,
  type VideoItem,
  type VideoKind,
} from '../utils/videoLibrary';
import { GridVideoThumbnail } from './FileExplorerItem';
import { StreamingVideoPlayer } from './StreamingVideoPlayer';

type View = 'home' | 'series' | 'animes' | 'movies';
type WatchFilter = 'all' | 'in-progress' | 'unwatched' | 'watched';
type SortMode = 'alpha' | 'recent' | 'last-watched';

export interface VideoLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  entries: LocalEntry[];
  allWorkspaceFiles?: LocalEntry[];
  resumeMap: Record<string, MediaResumeRecord>;
  watched: Record<string, number>;
  onSaveMediaResume?: (
    payload: MediaResumeRecord | { path: string; remove: true }
  ) => void;
  onPlay?: (entry: LocalEntry) => void;
  onSetWatched: (path: string, watched: boolean) => void;
}

const PAGE = 120;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

function formatRemaining(item: VideoItem): string {
  if (!item.duration || item.watched || item.progress <= 0) return '';
  const left = Math.max(0, item.duration - item.position);
  const m = Math.round(left / 60);
  if (m <= 0) return 'Quase no fim';
  return m >= 60 ? `Faltam ${Math.floor(m / 60)}h ${m % 60}min` : `Faltam ${m} min`;
}

function formatDurationShort(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}min`;
}

function kindBadgeClasses(kind: VideoKind): string {
  if (kind === 'anime') {
    return 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/35';
  }
  if (kind === 'series') {
    return 'bg-sky-500/20 text-sky-200 border-sky-400/35';
  }
  return 'bg-red-500/20 text-red-200 border-red-400/35';
}

function StreamingRow({
  title,
  icon,
  count,
  action,
  children,
}: {
  title: string;
  icon: ReactNode;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);

  const scrollByDir = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(320, Math.round(el.clientWidth * 0.82));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  return (
    <section className="relative group/row">
      <div className="flex items-center justify-between gap-2 mb-3 px-1">
        <h2 className="inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-white">
          <span className="text-red-500">{icon}</span>
          <span>{title}</span>
          {typeof count === 'number' && count > 0 && (
            <span className="text-xs font-medium text-zinc-400 tabular-nums">
              ({count})
            </span>
          )}
        </h2>
        {action}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => scrollByDir(-1)}
          aria-label={`Rolar ${title} para a esquerda`}
          className="hidden sm:flex absolute left-0 top-0 bottom-6 z-20 w-10 items-center justify-center rounded-r-xl bg-gradient-to-r from-[#0b0c10]/95 to-transparent text-white/80 hover:text-white opacity-0 group-hover/row:opacity-100 transition-opacity"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>

        <div
          ref={scrollerRef}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2 px-1 snap-x"
        >
          {children}
        </div>

        <button
          type="button"
          onClick={() => scrollByDir(1)}
          aria-label={`Rolar ${title} para a direita`}
          className="hidden sm:flex absolute right-0 top-0 bottom-6 z-20 w-10 items-center justify-center rounded-l-xl bg-gradient-to-l from-[#0b0c10]/95 to-transparent text-white/80 hover:text-white opacity-0 group-hover/row:opacity-100 transition-opacity"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      </div>
    </section>
  );
}

export function VideoLibrary({
  open,
  onClose,
  workspaceKey,
  entries,
  allWorkspaceFiles,
  resumeMap,
  watched,
  onSaveMediaResume,
  onSetWatched,
}: VideoLibraryProps) {
  const [view, setView] = useState<View>('home');
  const [query, setQuery] = useState('');
  const [searchKindFilter, setSearchKindFilter] = useState<'all' | VideoKind>('all');
  const [watchFilter, setWatchFilter] = useState<WatchFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('alpha');
  const [seriesOpen, setSeriesOpen] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [playingPath, setPlayingPath] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const entryByPath = useMemo(
    () => new Map(entries.map((e) => [e.path, e])),
    [entries]
  );

  const items = useMemo(
    () =>
      entries.map((e) => buildVideoItem(e, resumeMap[e.path], watched[e.path])),
    [entries, resumeMap, watched]
  );

  const catalog = useMemo(() => buildVideoCatalog(items), [items]);
  const showByKey = useMemo(
    () => new Map(catalog.allShows.map((g) => [g.key, g])),
    [catalog.allShows]
  );

  const openSeries = seriesOpen ? (showByKey.get(seriesOpen) ?? null) : null;

  const searchResults = useMemo(() => {
    if (!query.trim()) return { shows: [] as SeriesGroup[], items: [] as VideoItem[] };
    const matchedItems = searchVideos(items, query).filter(
      (i) => searchKindFilter === 'all' || i.kind === searchKindFilter
    );
    const matchedShowKeys = new Set<string>();
    for (const it of matchedItems) {
      if (it.episode) matchedShowKeys.add(seriesKey(it.episode.series));
    }
    const matchedShows = catalog.allShows.filter(
      (g) =>
        matchedShowKeys.has(g.key) &&
        (searchKindFilter === 'all' || g.kind === searchKindFilter)
    );
    return { shows: matchedShows, items: matchedItems };
  }, [catalog.allShows, items, query, searchKindFilter]);

  useEffect(() => {
    setLimit(PAGE);
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, seriesOpen, query, watchFilter, sortMode]);

  useEffect(() => {
    if (!open || playingPath) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (seriesOpen) setSeriesOpen(null);
        else if (query) setQuery('');
        else onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open, playingPath, query, seriesOpen]);

  if (!open) return null;

  const play = (item: VideoItem) => {
    if (entryByPath.has(item.path)) {
      setPlayingPath(item.path);
    }
  };

  const playingItem = playingPath
    ? (items.find((i) => i.path === playingPath) ?? null)
    : null;
  const playingEntry = playingPath ? (entryByPath.get(playingPath) ?? null) : null;
  const playingShow = playingItem?.episode
    ? (showByKey.get(seriesKey(playingItem.episode.series)) ?? null)
    : null;
  const playingNextEpisode = playingItem
    ? findNextEpisode(items, playingItem.path)
    : null;

  const openShowDetail = (g: SeriesGroup, preferredSeason?: number) => {
    setSeriesOpen(g.key);
    setSeason(
      preferredSeason ??
        g.upNext?.episode?.season ??
        g.seasons[0]?.season ??
        null
    );
  };

  const filterAndSortShows = (list: SeriesGroup[]) => {
    const filtered = list.filter((g) => {
      if (watchFilter === 'in-progress') {
        return g.watchedCount > 0 && g.watchedCount < g.episodes.length ||
          g.episodes.some((e) => !e.watched && e.progress > 0.01);
      }
      if (watchFilter === 'watched') {
        return g.episodes.length > 0 && g.watchedCount === g.episodes.length;
      }
      if (watchFilter === 'unwatched') {
        return g.watchedCount < g.episodes.length;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortMode === 'recent') return b.lastModified - a.lastModified;
      if (sortMode === 'last-watched') return b.lastWatchedAt - a.lastWatchedAt;
      return collator.compare(a.name, b.name);
    });
  };

  const filterAndSortVideos = (list: VideoItem[]) => {
    const filtered = list.filter((i) => {
      if (watchFilter === 'in-progress') return !i.watched && i.progress > 0.01;
      if (watchFilter === 'watched') return i.watched;
      if (watchFilter === 'unwatched') return !i.watched;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortMode === 'recent') return b.lastModified - a.lastModified;
      if (sortMode === 'last-watched') return b.lastWatchedAt - a.lastWatchedAt;
      return collator.compare(a.title, b.title);
    });
  };

  const renderVideoCard = (
    item: VideoItem,
    opts: { showSeries?: boolean; carousel?: boolean; showKindBadge?: boolean } = {}
  ) => {
    const entry = entryByPath.get(item.path);
    if (!entry) return null;
    const heading =
      item.episode && opts.showSeries ? item.episode.series : item.title;
    const subParts: string[] = [];
    if (item.episode) {
      subParts.push(formatEpisodeCode(item.episode));
      if (opts.showSeries && item.episode.title) {
        subParts.push(item.episode.title);
      }
    } else if (item.year) {
      subParts.push(item.year);
    }
    const rem = formatRemaining(item);
    if (rem) subParts.push(rem);
    else if (!item.episode && item.quality) subParts.push(item.quality);

    const parentShow = item.episode
      ? showByKey.get(seriesKey(item.episode.series))
      : null;

    return (
      <div
        key={item.path}
        className={`group relative rounded-xl bg-[#14161d] border border-white/[0.07] hover:border-white/25 overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-black/60 ${
          opts.carousel ? 'w-56 sm:w-64 shrink-0 snap-start' : 'w-full'
        }`}
      >
        <button
          type="button"
          onClick={() => play(item)}
          className="w-full text-left block focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          aria-label={`Assistir ${heading}${subParts.length ? `, ${subParts.join(', ')}` : ''}`}
        >
          <div className="relative overflow-hidden bg-zinc-900">
            <GridVideoThumbnail
              entry={entry}
              workspaceKey={workspaceKey}
              compact={false}
              className="aspect-video group-hover:scale-[1.03] transition-transform duration-300"
              progress={{ ratio: item.progress, watched: item.watched }}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent pointer-events-none" />

            {/* Top badges */}
            <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
              {opts.showKindBadge !== false ? (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border backdrop-blur-sm ${kindBadgeClasses(item.kind)}`}
                >
                  {formatVideoKindLabel(item.kind)}
                </span>
              ) : (
                <span />
              )}
              {item.quality && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-black/70 text-zinc-200 border border-white/15">
                  {item.quality}
                </span>
              )}
            </div>

            {/* Play hover button */}
            <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="w-12 h-12 rounded-full bg-white text-black shadow-lg flex items-center justify-center">
                <Play className="w-5 h-5 fill-current ml-0.5" />
              </span>
            </span>

            {/* Netflix red progress bar */}
            {item.progress > 0.01 && !item.watched && (
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                <div
                  className="h-full bg-red-600"
                  style={{ width: `${Math.min(100, Math.round(item.progress * 100))}%` }}
                />
              </div>
            )}
          </div>

          <div className="p-2.5 sm:p-3">
            <p className="truncate text-sm font-semibold text-white group-hover:text-red-400 transition-colors">
              {heading}
            </p>
            <p className="mt-0.5 truncate text-xs text-zinc-400">
              {subParts.join(' · ') || item.audio || '\u00a0'}
            </p>
          </div>
        </button>

        {/* Quick-open episodes button on Continue Watching / Recent series cards */}
        {parentShow && opts.showSeries && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openShowDetail(parentShow, item.episode?.season);
            }}
            title="Ver temporadas e episódios"
            aria-label={`Ver temporadas de ${parentShow.name}`}
            className="absolute bottom-2.5 right-2.5 w-7 h-7 rounded-full bg-white/10 hover:bg-white/25 text-zinc-200 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
          >
            <Layers className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  };

  const renderShowCard = (g: SeriesGroup, opts: { carousel?: boolean } = {}) => {
    const cover = g.upNext ?? g.episodes[0];
    const entry = cover ? entryByPath.get(cover.path) : null;
    if (!entry) return null;
    const pct =
      g.episodes.length > 0
        ? Math.round((g.watchedCount / g.episodes.length) * 100)
        : 0;
    const regularSeasons = g.seasons.filter((s) => s.season > 0).length;
    const hasSpecials = g.seasons.some((s) => s.season === 0);
    const seasonText =
      regularSeasons > 0
        ? `${regularSeasons} ${regularSeasons === 1 ? 'temporada' : 'temporadas'}${hasSpecials ? ' + Esp.' : ''}`
        : 'Especiais / OVAs';

    return (
      <div
        key={g.key}
        className={`group relative rounded-xl bg-[#14161d] border border-white/[0.07] hover:border-white/25 overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-black/60 ${
          opts.carousel ? 'w-56 sm:w-64 shrink-0 snap-start' : 'w-full'
        }`}
      >
        <button
          type="button"
          onClick={() => openShowDetail(g)}
          className="w-full text-left block focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          aria-label={`Abrir ${formatVideoKindLabel(g.kind)} ${g.name}, ${seasonText}`}
        >
          <div className="relative overflow-hidden bg-zinc-900">
            <GridVideoThumbnail
              entry={entry}
              workspaceKey={workspaceKey}
              compact={false}
              className="aspect-video group-hover:scale-[1.04] transition-transform duration-300"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent pointer-events-none" />

            <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border backdrop-blur-sm ${kindBadgeClasses(g.kind)}`}
              >
                {formatVideoKindLabel(g.kind)}
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-black/75 text-zinc-100 border border-white/15">
                {seasonText}
              </span>
            </div>

            <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
              <span className="text-[11px] font-medium text-zinc-200 drop-shadow">
                {g.episodes.length}{' '}
                {g.episodes.length === 1 ? 'episódio' : 'episódios'}
              </span>
              {g.quality && (
                <span className="text-[10px] font-semibold text-zinc-300 bg-black/60 px-1.5 py-0.5 rounded">
                  {g.quality}
                </span>
              )}
            </div>

            {pct > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/15">
                <div
                  className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-red-600'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
          </div>

          <div className="p-2.5 sm:p-3">
            <p className="truncate text-sm font-semibold text-white group-hover:text-red-400 transition-colors">
              {g.name}
            </p>
            <p className="mt-0.5 truncate text-xs text-zinc-400">
              {g.watchedCount}/{g.episodes.length} assistidos
              {g.upNext?.episode ? ` · Próx: ${formatEpisodeCode(g.upNext.episode)}` : ''}
            </p>
          </div>
        </button>

        {/* Quick-play upNext episode button */}
        {g.upNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              play(g.upNext!);
            }}
            title={`Assistir ${formatEpisodeCode(g.upNext.episode!)}`}
            aria-label={`Assistir ${g.name} ${formatEpisodeCode(g.upNext.episode!)}`}
            className="absolute top-[30%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white text-black shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:scale-105"
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        )}
      </div>
    );
  };

  const renderHero = () => {
    const feat = catalog.featured;
    if (!feat) return null;
    const item = feat.item;
    const entry = entryByPath.get(item.path);
    if (!entry) return null;

    const show = feat.type === 'show' ? feat.show : null;
    const kind: VideoKind = show ? show.kind : item.kind;
    const title = show ? show.name : item.title;
    const isResuming = !item.watched && item.progress > 0.01;
    const metaParts: string[] = [];
    if (show?.year || item.year) metaParts.push(show?.year || item.year);
    if (show) {
      const reg = show.seasons.filter((s) => s.season > 0).length;
      metaParts.push(
        reg > 0
          ? `${reg} ${reg === 1 ? 'temporada' : 'temporadas'}`
          : 'Especiais'
      );
      metaParts.push(`${show.episodes.length} episódios`);
    } else if (item.duration > 0) {
      metaParts.push(formatDurationShort(item.duration));
    }
    const quality = show?.quality || item.quality;
    const audio = show?.audio || item.audio;

    return (
      <section className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#14161d] min-h-[260px] sm:min-h-[340px] flex items-end shadow-2xl shadow-black/50">
        {/* Backdrop thumbnail */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
          <div className="w-full h-full scale-105 opacity-55">
            <GridVideoThumbnail
              entry={entry}
              workspaceKey={workspaceKey}
              compact={false}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="absolute inset-0 bg-gradient-to-r from-[#0b0c10] via-[#0b0c10]/80 to-[#0b0c10]/20" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0c10] via-transparent to-black/30" />
        </div>

        <div className="relative z-10 w-full max-w-2xl p-5 sm:p-8">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${kindBadgeClasses(kind)}`}
            >
              {kind === 'anime' && <Sparkles className="w-3 h-3" />}
              {kind === 'series' && <Tv className="w-3 h-3" />}
              {kind === 'movie' && <Film className="w-3 h-3" />}
              {formatVideoKindLabel(kind)}
            </span>
            {quality && (
              <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-white/10 text-zinc-100 border border-white/15">
                {quality}
              </span>
            )}
            {audio && (
              <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-white/10 text-zinc-200 border border-white/15">
                {audio}
              </span>
            )}
            {metaParts.length > 0 && (
              <span className="text-xs font-medium text-zinc-300">
                {metaParts.join(' · ')}
              </span>
            )}
          </div>

          <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white drop-shadow">
            {title}
          </h2>

          <p className="mt-2 text-sm text-zinc-300 line-clamp-2">
            {item.episode
              ? `${isResuming ? 'Continuar' : 'Próximo'}: ${formatEpisodeCode(item.episode)}${item.episode.title ? ` — ${item.episode.title}` : ''}${formatRemaining(item) ? ` · ${formatRemaining(item)}` : ''}`
              : isResuming
                ? `Continuar de onde parou · ${formatRemaining(item)}`
                : item.name}
          </p>

          {isResuming && (
            <div className="mt-3 max-w-xs h-1.5 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full bg-red-600 rounded-full"
                style={{ width: `${Math.min(100, Math.round(item.progress * 100))}%` }}
              />
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => play(item)}
              className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-white hover:bg-zinc-200 text-black text-sm font-bold shadow-lg transition-colors"
            >
              <Play className="w-4 h-4 fill-current" />
              {isResuming ? 'Continuar' : 'Assistir'}
              {item.episode ? ` ${formatEpisodeCode(item.episode)}` : ''}
            </button>

            {show && (
              <button
                type="button"
                onClick={() => openShowDetail(show, item.episode?.season)}
                className="inline-flex items-center gap-2 h-11 px-5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-sm font-semibold backdrop-blur-sm border border-white/15 transition-colors"
              >
                <Info className="w-4 h-4" />
                Temporadas e episódios
              </button>
            )}
          </div>
        </div>
      </section>
    );
  };

  const renderShowDetail = (g: SeriesGroup) => {
    const currentSeason =
      g.seasons.find((s) => s.season === season) ?? g.seasons[0];
    const cover = g.upNext ?? g.episodes[0];
    const coverEntry = cover ? entryByPath.get(cover.path) : null;
    const totalPct =
      g.episodes.length > 0
        ? Math.round((g.watchedCount / g.episodes.length) * 100)
        : 0;
    const seasonAllWatched =
      currentSeason &&
      currentSeason.episodes.length > 0 &&
      currentSeason.watchedCount === currentSeason.episodes.length;

    const toggleEntireSeasonWatched = () => {
      if (!currentSeason) return;
      const targetWatched = !seasonAllWatched;
      for (const ep of currentSeason.episodes) {
        if (ep.watched !== targetWatched) {
          onSetWatched(ep.path, targetWatched);
        }
      }
    };

    return (
      <div className="max-w-6xl mx-auto">
        <button
          type="button"
          onClick={() => setSeriesOpen(null)}
          className="inline-flex items-center gap-1.5 mb-4 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-sm font-medium text-zinc-200 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Voltar ao catálogo
        </button>

        {/* Show Hero Banner */}
        <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#14161d] min-h-[220px] sm:min-h-[270px] flex items-end mb-6">
          {coverEntry && (
            <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
              <div className="w-full h-full scale-105 opacity-45">
                <GridVideoThumbnail
                  entry={coverEntry}
                  workspaceKey={workspaceKey}
                  compact={false}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="absolute inset-0 bg-gradient-to-r from-[#0b0c10] via-[#0b0c10]/85 to-[#0b0c10]/30" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0b0c10] via-transparent to-black/25" />
            </div>
          )}

          <div className="relative z-10 w-full p-5 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${kindBadgeClasses(g.kind)}`}
                >
                  {g.kind === 'anime' ? (
                    <Sparkles className="w-3 h-3" />
                  ) : (
                    <Tv className="w-3 h-3" />
                  )}
                  {formatVideoKindLabel(g.kind)}
                </span>
                {g.year && (
                  <span className="text-xs font-medium text-zinc-300">
                    {g.year}
                  </span>
                )}
                {g.quality && (
                  <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-white/10 text-zinc-100 border border-white/15">
                    {g.quality}
                  </span>
                )}
                {g.audio && (
                  <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-white/10 text-zinc-200 border border-white/15">
                    {g.audio}
                  </span>
                )}
              </div>

              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                {g.name}
              </h2>

              <p className="mt-1.5 text-sm text-zinc-300">
                {g.seasons.length}{' '}
                {g.seasons.length === 1 ? 'temporada' : 'temporadas'} ·{' '}
                {g.episodes.length}{' '}
                {g.episodes.length === 1 ? 'episódio' : 'episódios'} ·{' '}
                {g.watchedCount} assistidos ({totalPct}%)
              </p>

              <div className="mt-3 max-w-sm h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className={`h-full rounded-full ${totalPct >= 100 ? 'bg-emerald-500' : 'bg-red-600'}`}
                  style={{ width: `${totalPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {g.upNext && (
                <button
                  type="button"
                  onClick={() => play(g.upNext!)}
                  className="inline-flex items-center gap-2 h-11 px-6 rounded-lg bg-white hover:bg-zinc-200 text-black text-sm font-bold shadow-lg transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {g.upNext.progress > 0 ? 'Continuar' : 'Assistir'}{' '}
                  {formatEpisodeCode(g.upNext.episode!)}
                </button>
              )}
              {g.episodes[0] && g.upNext && g.upNext.path !== g.episodes[0].path && (
                <button
                  type="button"
                  onClick={() => play(g.episodes[0])}
                  className="inline-flex items-center gap-1.5 h-11 px-4 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100 text-sm font-medium border border-white/15 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  Do início
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Season Selector Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-lg font-bold text-white mr-1">Episódios</h3>
            {g.seasons.length > 1 && g.seasons.length <= 6 && (
              <div
                role="tablist"
                aria-label="Temporadas"
                className="flex gap-1.5 flex-wrap"
              >
                {g.seasons.map((s) => {
                  const active = currentSeason.season === s.season;
                  return (
                    <button
                      key={s.season}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSeason(s.season)}
                      className={`h-9 px-3.5 rounded-lg text-sm font-semibold border transition-colors ${
                        active
                          ? 'bg-red-600 border-red-500 text-white shadow'
                          : 'bg-[#181b24] border-white/10 text-zinc-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {formatSeasonLabel(s.season)}
                      <span className="ml-1.5 text-xs opacity-80 tabular-nums">
                        ({s.episodes.length})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {g.seasons.length > 6 && (
              <select
                aria-label="Selecionar temporada"
                value={currentSeason.season}
                onChange={(e) => setSeason(Number(e.target.value))}
                className="h-10 px-3.5 rounded-lg bg-[#181b24] border border-white/15 text-sm font-semibold text-white focus:outline-none focus:border-red-500"
              >
                {g.seasons.map((s) => (
                  <option key={s.season} value={s.season} className="bg-[#181b24]">
                    {formatSeasonLabel(s.season)} ({s.watchedCount}/
                    {s.episodes.length} assistidos)
                  </option>
                ))}
              </select>
            )}
          </div>

          {currentSeason && (
            <button
              type="button"
              onClick={toggleEntireSeasonWatched}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-medium text-zinc-200 transition-colors"
            >
              <CheckCheck className="w-4 h-4 text-emerald-400" />
              {seasonAllWatched
                ? 'Desmarcar temporada'
                : 'Marcar temporada como assistida'}
            </button>
          )}
        </div>

        {/* Episode List */}
        {currentSeason && (
          <ol className="flex flex-col gap-2">
            {currentSeason.episodes.map((ep, idx) => {
              const entry = entryByPath.get(ep.path);
              if (!entry) return null;
              const isUpNext = g.upNext?.path === ep.path;
              return (
                <li
                  key={ep.path}
                  className={`group flex items-center gap-3 sm:gap-4 p-2.5 sm:p-3 rounded-xl border transition-colors ${
                    isUpNext
                      ? 'bg-white/[0.08] border-red-500/40'
                      : 'bg-[#14161d] border-white/[0.06] hover:bg-white/[0.06] hover:border-white/15'
                  }`}
                >
                  <span className="hidden sm:flex w-8 shrink-0 items-center justify-center text-lg font-bold tabular-nums text-zinc-500 group-hover:text-zinc-200">
                    {ep.episode?.episode ?? idx + 1}
                  </span>

                  <button
                    type="button"
                    onClick={() => play(ep)}
                    className="flex items-center gap-3 sm:gap-4 flex-1 min-w-0 text-left"
                    aria-label={`Assistir ${formatEpisodeCode(ep.episode!)} ${ep.title}`}
                  >
                    <span className="relative w-32 sm:w-48 shrink-0 rounded-lg overflow-hidden bg-zinc-900">
                      <GridVideoThumbnail
                        entry={entry}
                        workspaceKey={workspaceKey}
                        compact={false}
                        className="aspect-video group-hover:scale-[1.03] transition-transform duration-200"
                        progress={{ ratio: ep.progress, watched: ep.watched }}
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity">
                        <span className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </span>
                      {ep.progress > 0.01 && !ep.watched && (
                        <span className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                          <span
                            className="block h-full bg-red-600"
                            style={{
                              width: `${Math.min(100, Math.round(ep.progress * 100))}%`,
                            }}
                          />
                        </span>
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center flex-wrap gap-1.5">
                        <span className="text-xs font-bold text-zinc-400">
                          {formatEpisodeCode(ep.episode!)}
                        </span>
                        {isUpNext && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-red-600 text-white">
                            {ep.progress > 0 ? 'Continuar' : 'A seguir'}
                          </span>
                        )}
                        {ep.quality && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-white/10 text-zinc-300">
                            {ep.quality}
                          </span>
                        )}
                        {ep.audio && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/10 text-zinc-300">
                            {ep.audio}
                          </span>
                        )}
                      </span>
                      <span className="block mt-1 truncate text-sm sm:text-base font-semibold text-white group-hover:text-red-400 transition-colors">
                        {ep.title}
                      </span>
                      <span className="block mt-0.5 truncate text-xs text-zinc-400">
                        {formatRemaining(ep) ||
                          (ep.watched ? 'Assistido' : ep.name)}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSetWatched(ep.path, !ep.watched)}
                    aria-pressed={ep.watched}
                    aria-label={
                      ep.watched
                        ? `Marcar ${formatEpisodeCode(ep.episode!)} como não assistido`
                        : `Marcar ${formatEpisodeCode(ep.episode!)} como assistido`
                    }
                    title={
                      ep.watched
                        ? 'Marcar como não assistido'
                        : 'Marcar como assistido'
                    }
                    className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center border transition-colors ${
                      ep.watched
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'border-white/15 bg-white/5 text-zinc-400 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    );
  };

  const renderFilterToolbar = (title: string, icon: ReactNode, total: number) => (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div className="flex items-center gap-2.5">
        <span className="text-red-500">{icon}</span>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">
          {title}
        </h2>
        <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-white/10 text-zinc-300 tabular-nums">
          {total}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg bg-[#14161d] border border-white/10 p-0.5">
          {(
            [
              ['all', 'Todos'],
              ['in-progress', 'Em andamento'],
              ['unwatched', 'Não assistidos'],
              ['watched', 'Assistidos'],
            ] as [WatchFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setWatchFilter(id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                watchFilter === id
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          aria-label="Ordenar"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as SortMode)}
          className="h-8 px-2.5 rounded-lg bg-[#14161d] border border-white/10 text-xs font-medium text-zinc-200 focus:outline-none focus:border-red-500"
        >
          <option value="alpha" className="bg-[#14161d]">
            Ordem A–Z
          </option>
          <option value="recent" className="bg-[#14161d]">
            Mais recentes
          </option>
          <option value="last-watched" className="bg-[#14161d]">
            Últimos assistidos
          </option>
        </select>
      </div>
    </div>
  );

  const renderHome = () => (
    <div className="flex flex-col gap-8">
      {renderHero()}

      {catalog.continueWatching.length > 0 && (
        <StreamingRow
          title="Continuar assistindo"
          icon={<History className="w-5 h-5" />}
          count={catalog.continueWatching.length}
        >
          {catalog.continueWatching.map((item) =>
            renderVideoCard(item, { showSeries: true, carousel: true })
          )}
        </StreamingRow>
      )}

      {catalog.series.length > 0 && (
        <StreamingRow
          title="Séries"
          icon={<Tv className="w-5 h-5" />}
          count={catalog.series.length}
          action={
            <button
              type="button"
              onClick={() => setView('series')}
              className="text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white transition-colors"
            >
              Ver todas →
            </button>
          }
        >
          {catalog.series
            .slice(0, 20)
            .map((g) => renderShowCard(g, { carousel: true }))}
        </StreamingRow>
      )}

      {(catalog.animes.length > 0 || catalog.animeMovies.length > 0) && (
        <StreamingRow
          title="Animes"
          icon={<Sparkles className="w-5 h-5" />}
          count={catalog.animes.length + catalog.animeMovies.length}
          action={
            <button
              type="button"
              onClick={() => setView('animes')}
              className="text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white transition-colors"
            >
              Ver todos →
            </button>
          }
        >
          {catalog.animes
            .slice(0, 18)
            .map((g) => renderShowCard(g, { carousel: true }))}
          {catalog.animeMovies
            .slice(0, 8)
            .map((m) => renderVideoCard(m, { carousel: true }))}
        </StreamingRow>
      )}

      {catalog.movies.length > 0 && (
        <StreamingRow
          title="Filmes"
          icon={<Film className="w-5 h-5" />}
          count={catalog.movies.length}
          action={
            <button
              type="button"
              onClick={() => setView('movies')}
              className="text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white transition-colors"
            >
              Ver todos →
            </button>
          }
        >
          {catalog.movies
            .slice(0, 20)
            .map((m) => renderVideoCard(m, { carousel: true }))}
        </StreamingRow>
      )}

      {catalog.recent.length > 0 && (
        <StreamingRow
          title="Adicionados recentemente"
          icon={<Clock className="w-5 h-5" />}
          count={catalog.recent.length}
        >
          {catalog.recent.map((item) =>
            renderVideoCard(item, { showSeries: true, carousel: true })
          )}
        </StreamingRow>
      )}
    </div>
  );

  const renderCategoryView = () => {
    if (view === 'series') {
      const list = filterAndSortShows(catalog.series);
      return (
        <div>
          {renderFilterToolbar('Séries', <Tv className="w-5 h-5" />, list.length)}
          {list.length === 0 ? (
            <p className="py-16 text-center text-sm text-zinc-400">
              Nenhuma série encontrada com este filtro.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {list.slice(0, limit).map((g) => renderShowCard(g))}
            </div>
          )}
        </div>
      );
    }

    if (view === 'animes') {
      const shows = filterAndSortShows(catalog.animes);
      const animeFilms = filterAndSortVideos(catalog.animeMovies);
      return (
        <div className="flex flex-col gap-8">
          <div>
            {renderFilterToolbar(
              'Animes',
              <Sparkles className="w-5 h-5" />,
              shows.length + animeFilms.length
            )}
            {shows.length === 0 && animeFilms.length === 0 ? (
              <p className="py-16 text-center text-sm text-zinc-400">
                Nenhum anime encontrado com este filtro.
              </p>
            ) : (
              <>
                {shows.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                    {shows.slice(0, limit).map((g) => renderShowCard(g))}
                  </div>
                )}
              </>
            )}
          </div>

          {animeFilms.length > 0 && (
            <section>
              <h3 className="text-base sm:text-lg font-bold text-white mb-3">
                Filmes de Anime &amp; OVAs ({animeFilms.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {animeFilms.slice(0, limit).map((m) => renderVideoCard(m))}
              </div>
            </section>
          )}
        </div>
      );
    }

    // Movies view
    const list = filterAndSortVideos(catalog.movies);
    return (
      <div>
        {renderFilterToolbar('Filmes', <Film className="w-5 h-5" />, list.length)}
        {list.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-400">
            Nenhum filme encontrado com este filtro.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {list.slice(0, limit).map((m) => renderVideoCard(m))}
            </div>
            {list.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((l) => l + PAGE)}
                className="mt-6 mx-auto block px-5 py-2.5 rounded-full text-sm font-semibold text-white bg-white/10 hover:bg-white/20"
              >
                Mostrar mais ({list.length - limit})
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  const renderSearch = () => (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-white">
          Resultados para “{query.trim()}” ({searchResults.items.length})
        </h2>
        <div className="inline-flex rounded-lg bg-[#14161d] border border-white/10 p-0.5">
          {(
            [
              ['all', 'Todos'],
              ['series', 'Séries'],
              ['anime', 'Animes'],
              ['movie', 'Filmes'],
            ] as ['all' | VideoKind, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSearchKindFilter(id)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                searchKindFilter === id
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {searchResults.shows.length === 0 && searchResults.items.length === 0 ? (
        <p className="py-16 text-center text-sm text-zinc-400">
          Nenhum vídeo encontrado com “{query.trim()}”.
        </p>
      ) : (
        <>
          {searchResults.shows.length > 0 && (
            <section>
              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400 mb-3">
                Séries e Animes ({searchResults.shows.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {searchResults.shows.map((g) => renderShowCard(g))}
              </div>
            </section>
          )}

          {searchResults.items.length > 0 && (
            <section>
              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400 mb-3">
                Episódios e Filmes ({searchResults.items.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {searchResults.items
                  .slice(0, limit)
                  .map((i) => renderVideoCard(i, { showSeries: true }))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );

  const renderBody = () => {
    if (entries.length === 0) {
      return (
        <div className="max-w-md mx-auto py-20 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-red-600/15 border border-red-500/30 text-red-400 flex items-center justify-center">
            <Clapperboard className="w-7 h-7" />
          </div>
          <p className="mt-4 text-base font-bold text-white">
            Nenhum vídeo na pasta conectada
          </p>
          <p className="mt-1.5 text-sm text-zinc-400">
            Conecte uma pasta com filmes, séries ou animes em MP4, MKV, WebM,
            MOV ou AVI para organizar tudo automaticamente em estilo streaming.
          </p>
        </div>
      );
    }
    if (openSeries) return renderShowDetail(openSeries);
    if (query.trim()) return renderSearch();
    if (view === 'home') return renderHome();
    return renderCategoryView();
  };

  const animeTotalCount = catalog.animes.length + catalog.animeMovies.length;

  const navItems: {
    id: View;
    label: string;
    icon: typeof Film;
    count?: number;
  }[] = [
    { id: 'home', label: 'Início', icon: Clapperboard },
    { id: 'series', label: 'Séries', icon: Tv, count: catalog.series.length },
    { id: 'animes', label: 'Animes', icon: Sparkles, count: animeTotalCount },
    { id: 'movies', label: 'Filmes', icon: Film, count: catalog.movies.length },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de vídeos"
      className="fixed inset-0 z-[70] flex flex-col bg-[#0b0c10] text-zinc-100"
    >
      {/* Top Streaming Navbar */}
      <header className="shrink-0 bg-[#0b0c10]/95 backdrop-blur-md border-b border-white/10">
        <div className="flex items-center gap-3 px-4 sm:px-6 h-16">
          <button
            type="button"
            onClick={() => {
              setView('home');
              setSeriesOpen(null);
              setQuery('');
            }}
            className="inline-flex items-center gap-2 shrink-0 focus:outline-none"
          >
            <span className="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shadow-md shadow-red-900/40">
              <Play className="w-4 h-4 fill-current ml-0.5" />
            </span>
            <span className="hidden sm:inline text-base font-extrabold tracking-tight text-white">
              LocalDrive{' '}
              <span className="text-red-500 font-black">STREAM</span>
            </span>
          </button>

          {/* Desktop horizontal tabs */}
          <nav
            aria-label="Categorias de vídeo"
            className="hidden md:flex items-center gap-1 ml-3"
          >
            {navItems.map((n) => {
              const Icon = n.icon;
              const active = view === n.id && !seriesOpen && !query.trim();
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setView(n.id);
                    setSeriesOpen(null);
                    setQuery('');
                    setWatchFilter('all');
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-white/12 text-white'
                      : 'text-zinc-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{n.label}</span>
                  {typeof n.count === 'number' && n.count > 0 && (
                    <span className="text-[11px] tabular-nums text-zinc-400">
                      {n.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Search input */}
          <div className="relative flex-1 max-w-md ml-auto">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSeriesOpen(null);
              }}
              placeholder="Buscar filme, série, anime ou temporada..."
              aria-label="Buscar vídeos"
              className="w-full h-9 pl-9 pr-3 rounded-full bg-white/10 border border-white/10 focus:border-red-500 focus:bg-white/15 focus:outline-none text-sm text-white placeholder:text-zinc-400"
            />
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar biblioteca de vídeos"
            className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Compact tabs on narrower screens */}
        <nav
          aria-label="Categorias de vídeo (compacto)"
          className="flex md:hidden items-center gap-1.5 px-3 pb-2.5 overflow-x-auto no-scrollbar"
        >
          {navItems.map((n) => {
            const Icon = n.icon;
            const active = view === n.id && !seriesOpen && !query.trim();
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setView(n.id);
                  setSeriesOpen(null);
                  setQuery('');
                  setWatchFilter('all');
                }}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-red-600 text-white'
                    : 'bg-white/8 text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{n.label}</span>
                {typeof n.count === 'number' && n.count > 0 && (
                  <span className="opacity-80 tabular-nums">({n.count})</span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main
        ref={mainRef}
        tabIndex={-1}
        className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-6 pb-12"
      >
        {renderBody()}
      </main>

      {/* Dedicated Netflix-style Streaming Video Player (isolated inside VideoLibrary) */}
      {playingItem && playingEntry && (
        <StreamingVideoPlayer
          item={playingItem}
          entry={playingEntry}
          show={playingShow}
          nextEpisode={playingNextEpisode}
          workspaceKey={workspaceKey}
          allWorkspaceFiles={allWorkspaceFiles ?? entries}
          entryByPath={entryByPath}
          resumeRecord={resumeMap[playingEntry.path]}
          onSelectVideo={(next) => setPlayingPath(next.path)}
          onSaveMediaResume={(payload) => onSaveMediaResume?.(payload)}
          onSetWatched={onSetWatched}
          onBack={() => setPlayingPath(null)}
        />
      )}
    </div>
  );
}
