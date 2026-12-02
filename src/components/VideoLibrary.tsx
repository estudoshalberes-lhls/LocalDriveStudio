import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Clapperboard, Clock, Film, History, Play, Search, Tv, X } from 'lucide-react';
import type { LocalEntry, MediaResumeRecord } from '../types/files';
import {
  buildContinueWatching,
  buildVideoItem,
  formatEpisodeCode,
  groupSeries,
  searchVideos,
  type SeriesGroup,
  type VideoItem,
} from '../utils/videoLibrary';
import { GridVideoThumbnail } from './FileExplorerItem';

type View = 'home' | 'movies' | 'series';

export interface VideoLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  entries: LocalEntry[];
  resumeMap: Record<string, MediaResumeRecord>;
  watched: Record<string, number>;
  onPlay: (entry: LocalEntry) => void;
  onSetWatched: (path: string, watched: boolean) => void;
}

const PAGE = 120;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

function formatRemaining(item: VideoItem): string {
  if (!item.duration || item.watched || item.progress <= 0) return '';
  const left = Math.max(0, item.duration - item.position);
  const m = Math.round(left / 60);
  return m >= 60 ? `Faltam ${Math.floor(m / 60)} h ${m % 60} min` : `Faltam ${m} min`;
}

export function VideoLibrary({ open, onClose, workspaceKey, entries, resumeMap, watched, onPlay, onSetWatched }: VideoLibraryProps) {
  const [view, setView] = useState<View>('home');
  const [query, setQuery] = useState('');
  const [seriesOpen, setSeriesOpen] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const entryByPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const items = useMemo(
    () => entries.map((e) => buildVideoItem(e, resumeMap[e.path], watched[e.path])),
    [entries, resumeMap, watched]
  );
  const series = useMemo(() => groupSeries(items), [items]);
  const movies = useMemo(
    () => items.filter((i) => !i.episode).sort((a, b) => collator.compare(a.title, b.title)),
    [items]
  );
  const continueWatching = useMemo(() => buildContinueWatching(items, series), [items, series]);
  const recent = useMemo(() => [...items].sort((a, b) => b.lastModified - a.lastModified).slice(0, 18), [items]);
  const results = useMemo(() => (query.trim() ? searchVideos(items, query) : []), [items, query]);
  const openSeries = series.find((s) => s.key === seriesOpen) ?? null;

  useEffect(() => {
    setLimit(PAGE);
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, seriesOpen, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (seriesOpen) setSeriesOpen(null);
        else onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open, seriesOpen]);

  if (!open) return null;

  const play = (item: VideoItem) => {
    const entry = entryByPath.get(item.path);
    if (entry) onPlay(entry);
  };

  const card = (item: VideoItem, opts: { showSeries?: boolean; wide?: boolean } = {}) => {
    const entry = entryByPath.get(item.path);
    if (!entry) return null;
    const heading = item.episode && opts.showSeries ? item.episode.series : item.title;
    const sub = item.episode
      ? `${formatEpisodeCode(item.episode)}${opts.showSeries && item.episode.title ? ` · ${item.episode.title}` : ''}`
      : item.year;
    return (
      <li key={item.path} className="group relative">
        <button type="button" onClick={() => play(item)} className="w-full text-left rounded-xl p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800/60" aria-label={`Assistir ${heading}${sub ? `, ${sub}` : ''}`}>
          <span className="relative block">
            <GridVideoThumbnail
              entry={entry}
              workspaceKey={workspaceKey}
              compact={false}
              className="aspect-video"
              progress={{ ratio: item.progress, watched: item.watched }}
            />
            <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <span className="w-11 h-11 rounded-full bg-black/65 text-white flex items-center justify-center">
                <Play className="w-5 h-5 fill-current ml-0.5" />
              </span>
            </span>
          </span>
          <span className="block mt-2 px-0.5 truncate text-sm font-medium text-slate-900 dark:text-slate-100">{heading}</span>
          <span className="block px-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            {[sub, formatRemaining(item)].filter(Boolean).join(' · ') || ' '}
          </span>
        </button>
      </li>
    );
  };

  const grid = (list: VideoItem[], opts?: { showSeries?: boolean }) => (
    <>
      <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3">
        {list.slice(0, limit).map((i) => card(i, opts))}
      </ul>
      {list.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="mt-3 mx-auto block px-4 py-2 rounded-full text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          Mostrar mais ({list.length - limit})
        </button>
      )}
    </>
  );

  const seriesCard = (g: SeriesGroup) => {
    const cover = g.upNext ?? g.episodes[0];
    const entry = entryByPath.get(cover.path);
    if (!entry) return null;
    return (
      <li key={g.key}>
        <button
          type="button"
          onClick={() => {
            setSeriesOpen(g.key);
            setSeason(g.upNext?.episode?.season ?? g.seasons[0]?.season ?? null);
          }}
          className="w-full text-left rounded-xl p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800/60"
        >
          <GridVideoThumbnail entry={entry} workspaceKey={workspaceKey} compact={false} className="aspect-video" />
          <span className="block mt-2 px-0.5 truncate text-sm font-medium text-slate-900 dark:text-slate-100">{g.name}</span>
          <span className="block px-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            {g.seasons.length} {g.seasons.length === 1 ? 'temporada' : 'temporadas'} · {g.watchedCount}/{g.episodes.length} assistidos
          </span>
        </button>
      </li>
    );
  };

  const section = (title: string, icon: ReactNode, body: ReactNode, action?: ReactNode) => (
    <section>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-white">
          <span className="text-slate-500 dark:text-slate-400">{icon}</span>
          {title}
        </h2>
        {action}
      </div>
      {body}
    </section>
  );

  const renderSeries = (g: SeriesGroup) => {
    const current = g.seasons.find((s) => s.season === season) ?? g.seasons[0];
    return (
      <div>
        <button
          type="button"
          onClick={() => setSeriesOpen(null)}
          className="inline-flex items-center gap-1.5 mb-4 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" /> Voltar
        </button>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Série</p>
            <h2 className="text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white">{g.name}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {g.episodes.length} episódios · {g.watchedCount} assistidos
            </p>
          </div>
          {g.upNext && (
            <button
              type="button"
              onClick={() => play(g.upNext!)}
              className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
            >
              <Play className="w-4 h-4 fill-current" />
              {g.upNext.progress > 0 ? 'Continuar' : 'Assistir'} {formatEpisodeCode(g.upNext.episode!)}
            </button>
          )}
        </div>
        {g.seasons.length > 1 && (
          <div role="tablist" aria-label="Temporadas" className="flex gap-1.5 mb-4 overflow-x-auto no-scrollbar">
            {g.seasons.map((s) => (
              <button
                key={s.season}
                type="button"
                role="tab"
                aria-selected={current.season === s.season}
                onClick={() => setSeason(s.season)}
                className={`shrink-0 h-9 px-4 rounded-full text-sm font-medium ${
                  current.season === s.season
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Temporada {s.season}
              </button>
            ))}
          </div>
        )}
        <ol className="flex flex-col gap-1">
          {current.episodes.map((ep) => {
            const entry = entryByPath.get(ep.path);
            if (!entry) return null;
            return (
              <li key={ep.path} className="flex items-center gap-3 p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60">
                <button type="button" onClick={() => play(ep)} className="flex items-center gap-3 flex-1 min-w-0 text-left" aria-label={`Assistir ${formatEpisodeCode(ep.episode!)} ${ep.title}`}>
                  <span className="w-36 sm:w-44 shrink-0">
                    <GridVideoThumbnail entry={entry} workspaceKey={workspaceKey} compact={false} className="aspect-video" progress={{ ratio: ep.progress, watched: ep.watched }} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-500 dark:text-slate-400">{formatEpisodeCode(ep.episode!)}</span>
                    <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{ep.title}</span>
                    <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{formatRemaining(ep) || ep.name}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onSetWatched(ep.path, !ep.watched)}
                  aria-pressed={ep.watched}
                  aria-label={ep.watched ? `Marcar ${formatEpisodeCode(ep.episode!)} como não assistido` : `Marcar ${formatEpisodeCode(ep.episode!)} como assistido`}
                  title={ep.watched ? 'Marcar como não assistido' : 'Marcar como assistido'}
                  className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center border ${
                    ep.watched
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Check className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    );
  };

  const renderHome = () => (
    <div className="flex flex-col gap-8">
      {continueWatching.length > 0 && section('Continuar assistindo', <History className="w-5 h-5" />, grid(continueWatching, { showSeries: true }))}
      {series.length > 0 &&
        section(
          'Séries',
          <Tv className="w-5 h-5" />,
          <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3">{series.slice(0, 10).map(seriesCard)}</ul>,
          series.length > 10 ? (
            <button type="button" onClick={() => setView('series')} className="text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline">
              Ver todas ({series.length})
            </button>
          ) : undefined
        )}
      {section('Adicionados recentemente', <Clock className="w-5 h-5" />, grid(recent, { showSeries: true }))}
      {movies.length > 0 &&
        section(
          'Filmes e outros vídeos',
          <Film className="w-5 h-5" />,
          grid(movies.slice(0, 15)),
          movies.length > 15 ? (
            <button type="button" onClick={() => setView('movies')} className="text-sm font-medium text-blue-700 dark:text-blue-400 hover:underline">
              Ver todos ({movies.length})
            </button>
          ) : undefined
        )}
    </div>
  );

  const renderBody = () => {
    if (entries.length === 0) {
      return (
        <div className="max-w-sm mx-auto py-16 text-center">
          <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center">
            <Clapperboard className="w-6 h-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Nenhum vídeo na pasta conectada</p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Conecte uma pasta com filmes, séries ou aulas em MP4, MKV, WebM, AVI e outros.</p>
        </div>
      );
    }
    if (openSeries) return renderSeries(openSeries);
    if (query.trim()) {
      return results.length > 0 ? (
        section(`Resultados (${results.length})`, <Search className="w-5 h-5" />, grid(results, { showSeries: true }))
      ) : (
        <p className="py-16 text-center text-sm text-slate-600 dark:text-slate-400">Nenhum vídeo com “{query.trim()}”.</p>
      );
    }
    if (view === 'movies') return grid(movies);
    if (view === 'series') {
      return <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3">{series.map(seriesCard)}</ul>;
    }
    return renderHome();
  };

  const nav: { id: View; label: string; icon: typeof Film; count?: number }[] = [
    { id: 'home', label: 'Início', icon: Clapperboard },
    { id: 'series', label: 'Séries', icon: Tv, count: series.length },
    { id: 'movies', label: 'Filmes e outros', icon: Film, count: movies.length },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label="Biblioteca de vídeos" className="fixed inset-0 z-[70] flex flex-col bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="shrink-0 flex items-center gap-2 sm:gap-3 px-3 sm:px-5 h-14 border-b border-slate-200 dark:border-slate-800">
        <Clapperboard className="hidden sm:block w-5 h-5 text-blue-700 dark:text-blue-400" />
        <h1 className="hidden sm:block text-base font-semibold whitespace-nowrap">Vídeos</h1>
        <div className="relative flex-1 max-w-xl sm:ml-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 dark:text-slate-400" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSeriesOpen(null);
            }}
            placeholder="Buscar filme, série, episódio ou pasta"
            aria-label="Buscar vídeos"
            className="w-full h-10 pl-9 pr-3 rounded-full bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-blue-600 focus:outline-none text-sm placeholder:text-slate-500 dark:placeholder:text-slate-400"
          />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar biblioteca de vídeos"
          className="ml-auto w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </header>
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <nav aria-label="Seções de vídeos" className="shrink-0 md:w-52 md:border-r border-b md:border-b-0 border-slate-200 dark:border-slate-800">
          <ul className="flex md:flex-col gap-1 p-2 overflow-x-auto no-scrollbar">
            {nav.map((n) => {
              const Icon = n.icon;
              const active = view === n.id && !seriesOpen && !query.trim();
              return (
                <li key={n.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setView(n.id);
                      setSeriesOpen(null);
                      setQuery('');
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 h-10 px-3 rounded-lg text-sm font-medium whitespace-nowrap ${
                      active ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="flex-1 text-left">{n.label}</span>
                    {n.count ? <span className="hidden md:inline text-xs tabular-nums text-slate-500 dark:text-slate-400">{n.count}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <main ref={mainRef} tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-5 pb-10">
          {renderBody()}
        </main>
      </div>
    </div>
  );
}
