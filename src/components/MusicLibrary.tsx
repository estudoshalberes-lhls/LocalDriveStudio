import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Clock,
  Disc3,
  Download,
  FileUp,
  Heart,
  History,
  Library,
  ListEnd,
  ListMusic,
  ListPlus,
  Loader2,
  Maximize2,
  Mic2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import type { LocalEntry, MusicPlaylist } from '../types/files';
import { useMusicLibrary } from '../hooks/useMusicLibrary';
import { readEntryFile } from '../services/fileSystem';
import {
  buildSmartPlaylists,
  foldText,
  formatTotalDuration,
  groupByAlbum,
  groupByArtist,
  groupByGenre,
  searchLibrary,
  sortTracksByTitle,
  type LibraryGroup,
  type LibraryTrack,
} from '../utils/musicLibrary';
import { buildM3u, parseM3u, resolvePlaylistLocations } from '../utils/playlistFormats';
import { useAudioFavoritesAndStats } from './editors/MediaPlayerProTools';
import {
  formatPlayerTime,
  type PersistentMusicControls,
  type PersistentMusicState,
} from './PersistentMediaPlayer';

type LibraryView = 'home' | 'songs' | 'artists' | 'albums' | 'genres' | 'playlists';

type Detail =
  | { kind: 'group'; group: LibraryGroup; type: 'artist' | 'album' | 'genre' }
  | { kind: 'list'; title: string; subtitle: string; tracks: LibraryTrack[]; playlist?: MusicPlaylist };

export interface MusicLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  /** Every audio file of the connected folder. */
  entries: LocalEntry[];
  /** .m3u / .m3u8 files found in the connected folder. */
  playlistFiles: LocalEntry[];
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  onNotify: (toast: { type: 'success' | 'error' | 'warning' | 'info'; title: string; description?: string }) => void;
  /** Opens the full-screen "Tocando agora" view. */
  onOpenNowPlaying?: () => void;
}

const NAV: { id: LibraryView; label: string; icon: typeof Music2 }[] = [
  { id: 'home', label: 'Início', icon: Sparkles },
  { id: 'songs', label: 'Músicas', icon: Music2 },
  { id: 'artists', label: 'Artistas', icon: Mic2 },
  { id: 'albums', label: 'Álbuns', icon: Disc3 },
  { id: 'genres', label: 'Gêneros', icon: Tags },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
];

const PAGE = 200;

function shuffled<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function hueOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

function Cover({ src, label, className = '', round = false }: { src: string | null; label: string; className?: string; round?: boolean }) {
  const shape = round ? 'rounded-full' : 'rounded-lg';
  if (src) {
    return <img src={src} alt="" className={`${className} ${shape} object-cover bg-slate-200 dark:bg-slate-800`} loading="lazy" />;
  }
  const hue = hueOf(label);
  const initials = label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  return (
    <div
      aria-hidden="true"
      className={`${className} ${shape} flex items-center justify-center font-semibold text-white/90 select-none`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 32% 38%), hsl(${(hue + 40) % 360} 30% 26%))`,
        containerType: 'inline-size',
      }}
    >
      <span style={{ fontSize: 'clamp(11px, 30cqw, 44px)' }}>{initials || '♪'}</span>
    </div>
  );
}

function downloadText(name: string, text: string) {
  const blob = new Blob([text], { type: 'audio/x-mpegurl;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'playlist';

export function MusicLibrary({
  open,
  onClose,
  workspaceKey,
  entries,
  playlistFiles,
  musicState,
  musicControls,
  onNotify,
  onOpenNowPlaying,
}: MusicLibraryProps) {
  const library = useMusicLibrary(entries, workspaceKey, open);
  const { likedPaths, playStats, toggleLikeTrack } = useAudioFavoritesAndStats();
  const [view, setView] = useState<LibraryView>('home');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const entryByPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const trackByPath = useMemo(() => new Map(library.tracks.map((t) => [t.path, t])), [library.tracks]);
  const albums = useMemo(() => groupByAlbum(library.tracks), [library.tracks]);
  const artists = useMemo(() => groupByArtist(library.tracks), [library.tracks]);
  const genres = useMemo(() => groupByGenre(library.tracks), [library.tracks]);
  const songs = useMemo(() => sortTracksByTitle(library.tracks), [library.tracks]);
  const smart = useMemo(
    () => buildSmartPlaylists(library.tracks, playStats, likedPaths),
    [library.tracks, likedPaths, playStats]
  );
  const results = useMemo(() => (query.trim() ? searchLibrary(library.tracks, query) : []), [library.tracks, query]);

  useEffect(() => {
    setLimit(PAGE);
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, detail, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuFor) setMenuFor(null);
        else if (detail) setDetail(null);
        else onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail, menuFor, onClose, open]);

  if (!open) return null;

  const toEntries = (tracks: LibraryTrack[]) =>
    tracks.map((t) => entryByPath.get(t.path)).filter((e): e is LocalEntry => Boolean(e));

  const playList = (tracks: LibraryTrack[], start?: LibraryTrack, shuffle = false) => {
    const list = toEntries(shuffle ? shuffled(tracks) : tracks);
    if (list.length === 0) return;
    const first = start ? entryByPath.get(start.path) ?? list[0] : list[0];
    musicControls.playTrack(first, list, { autoPlay: true });
  };
  const enqueue = (tracks: LibraryTrack[], position: 'next' | 'end') => {
    const list = toEntries(tracks);
    if (list.length === 0) return;
    if (!musicState.activeTrack) {
      musicControls.playTrack(list[0], list, { autoPlay: true });
      return;
    }
    musicControls.enqueueTracks(list, { position });
  };

  const exportM3u = (name: string, tracks: LibraryTrack[]) => {
    const text = buildM3u(tracks.map((t) => ({ path: t.path, title: t.title, artist: t.artist, durationSec: t.durationSec })));
    downloadText(`${safeFileName(name)}.m3u8`, text);
    onNotify({
      type: 'success',
      title: 'Playlist exportada',
      description: 'Guarde o arquivo .m3u8 na pasta principal conectada para que VLC, celular e outros players encontrem as músicas.',
    });
  };

  const importM3uText = async (text: string, fileName: string, playlistDir: string, play: boolean) => {
    const items = parseM3u(text);
    const { found, missing } = resolvePlaylistLocations(
      items.map((i) => i.location),
      library.tracks,
      playlistDir
    );
    const name = fileName.replace(/\.m3u8?$/i, '');
    if (found.length === 0) {
      onNotify({ type: 'warning', title: 'Nenhuma música encontrada', description: `"${name}" aponta para arquivos que não estão nesta pasta.` });
      return;
    }
    if (play) playList(found);
    else await musicControls.createPlaylist(name, found.map((t) => t.path));
    onNotify({
      type: missing.length ? 'info' : 'success',
      title: play ? `Tocando "${name}"` : `Playlist "${name}" importada`,
      description: missing.length
        ? `${found.length} de ${items.length} músicas encontradas.`
        : `${found.length} ${found.length === 1 ? 'música' : 'músicas'}.`,
    });
  };

  const openPlaylistFile = async (entry: LocalEntry, play: boolean) => {
    try {
      const file = await readEntryFile(entry);
      await importM3uText(await file.text(), entry.name, entry.parentPath, play);
    } catch {
      onNotify({ type: 'error', title: 'Não foi possível ler a playlist', description: entry.name });
    }
  };

  const openGroup = (group: LibraryGroup, type: 'artist' | 'album' | 'genre') => setDetail({ kind: 'group', group, type });
  const openList = (title: string, subtitle: string, tracks: LibraryTrack[], playlist?: MusicPlaylist) =>
    setDetail({ kind: 'list', title, subtitle, tracks, playlist });

  const activePath = musicState.activeTrack?.path ?? null;

  // ---------------------------------------------------------------------
  const trackRow = (t: LibraryTrack, idx: number, list: LibraryTrack[], opts: { showCover?: boolean; showNo?: boolean } = {}) => {
    const active = t.path === activePath;
    const liked = likedPaths.has(t.path);
    return (
      <li key={t.path} className="relative group">
        <div
          className={`flex items-center gap-3 px-2 sm:px-3 py-1.5 rounded-lg ${
            active ? 'bg-emerald-50 dark:bg-emerald-950/30' : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <button
            type="button"
            onClick={() => (active ? musicControls.togglePlay() : playList(list, t))}
            className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-10"
            aria-label={active && musicState.isPlaying ? `Pausar ${t.title}` : `Tocar ${t.title}`}
          >
            {opts.showNo ? (
              <span className="w-7 shrink-0 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {active && musicState.isPlaying ? <Pause className="w-3.5 h-3.5 ml-auto text-emerald-700 dark:text-emerald-400" /> : t.trackNo || idx + 1}
              </span>
            ) : opts.showCover !== false ? (
              <span className="relative shrink-0">
                <Cover src={t.cover} label={t.album} className="w-10 h-10" />
                {active && (
                  <span className="absolute inset-0 rounded-lg bg-black/45 flex items-center justify-center">
                    {musicState.isPlaying ? <Pause className="w-4 h-4 text-white" /> : <Play className="w-4 h-4 text-white" />}
                  </span>
                )}
              </span>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-sm font-medium ${active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'}`}>
                {t.title}
              </span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                {t.artist} · {t.album}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => toggleLikeTrack(t.path)}
            aria-pressed={liked}
            aria-label={liked ? `Descurtir ${t.title}` : `Curtir ${t.title}`}
            className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${
              liked ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500 opacity-60 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
            } hover:bg-slate-200/70 dark:hover:bg-slate-700`}
          >
            <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
          </button>
          <span className="hidden sm:block w-12 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {t.durationSec ? formatPlayerTime(t.durationSec) : ''}
          </span>
          <button
            type="button"
            onClick={() => setMenuFor(menuFor === t.path ? null : t.path)}
            aria-label={`Mais opções para ${t.title}`}
            aria-haspopup="menu"
            aria-expanded={menuFor === t.path}
            className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
        {menuFor === t.path && (
          <TrackMenu
            onClose={() => setMenuFor(null)}
            items={[
              { label: 'Tocar a seguir', icon: <ListPlus className="w-4 h-4" />, run: () => enqueue([t], 'next') },
              { label: 'Adicionar ao fim da fila', icon: <ListEnd className="w-4 h-4" />, run: () => enqueue([t], 'end') },
              ...musicState.playlists.slice(0, 6).map((pl) => ({
                label: `Adicionar a "${pl.name}"`,
                icon: <ListMusic className="w-4 h-4" />,
                run: () => {
                  const e = entryByPath.get(t.path);
                  if (e) void musicControls.addTrackToPlaylist(pl.id, e);
                },
              })),
              {
                label: 'Ir para o álbum',
                icon: <Disc3 className="w-4 h-4" />,
                run: () => {
                  const g = albums.find((a) => a.tracks.some((x) => x.path === t.path));
                  if (g) openGroup(g, 'album');
                },
              },
              {
                label: 'Ir para o artista',
                icon: <Mic2 className="w-4 h-4" />,
                run: () => {
                  const g = artists.find((a) => foldText(a.name) === foldText(t.artist));
                  if (g) openGroup(g, 'artist');
                },
              },
            ]}
          />
        )}
      </li>
    );
  };

  const trackList = (list: LibraryTrack[], opts?: { showNo?: boolean }) => (
    <>
      <ul className="flex flex-col">{list.slice(0, limit).map((t, i) => trackRow(t, i, list, opts))}</ul>
      {list.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="mt-2 mx-auto block px-4 py-2 rounded-full text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          Mostrar mais ({list.length - limit})
        </button>
      )}
    </>
  );

  const groupGrid = (groups: LibraryGroup[], type: 'artist' | 'album' | 'genre') => (
    <>
      <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3 sm:gap-4">
        {groups.slice(0, limit).map((g) => (
          <li key={g.key}>
            <button
              type="button"
              onClick={() => openGroup(g, type)}
              className="w-full text-left p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60 group"
            >
              <span className="relative block">
                <Cover src={g.cover} label={g.name} className="w-full aspect-square" round={type === 'artist'} />
                <span
                  role="presentation"
                  onClick={(e) => {
                    e.stopPropagation();
                    playList(g.tracks);
                  }}
                  className="absolute right-2 bottom-2 w-10 h-10 rounded-full bg-emerald-600 text-white shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </span>
              </span>
              <span className="block mt-2 truncate text-sm font-medium text-slate-900 dark:text-slate-100">{g.name}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{g.subtitle}</span>
            </button>
          </li>
        ))}
      </ul>
      {groups.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="mt-3 mx-auto block px-4 py-2 rounded-full text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          Mostrar mais ({groups.length - limit})
        </button>
      )}
    </>
  );

  const actionBar = (name: string, tracks: LibraryTrack[], extra?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => playList(tracks)}
        disabled={tracks.length === 0}
        className="inline-flex items-center gap-2 h-10 px-5 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold"
      >
        <Play className="w-4 h-4 fill-current" /> Tocar
      </button>
      <button
        type="button"
        onClick={() => playList(tracks, undefined, true)}
        disabled={tracks.length === 0}
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
      >
        <Shuffle className="w-4 h-4" /> Aleatório
      </button>
      <IconAction label="Tocar a seguir" onClick={() => enqueue(tracks, 'next')} disabled={tracks.length === 0}>
        <ListPlus className="w-4 h-4" />
      </IconAction>
      <IconAction label="Adicionar ao fim da fila" onClick={() => enqueue(tracks, 'end')} disabled={tracks.length === 0}>
        <ListEnd className="w-4 h-4" />
      </IconAction>
      <IconAction label="Exportar como .m3u8" onClick={() => exportM3u(name, tracks)} disabled={tracks.length === 0}>
        <Download className="w-4 h-4" />
      </IconAction>
      {extra}
    </div>
  );

  const renderDetail = (d: Detail) => {
    const tracks = d.kind === 'group' ? d.group.tracks : d.tracks;
    const title = d.kind === 'group' ? d.group.name : d.title;
    const subtitle = d.kind === 'group' ? d.group.subtitle : d.subtitle;
    const cover = d.kind === 'group' ? d.group.cover : tracks.find((t) => t.cover)?.cover ?? null;
    const total = formatTotalDuration(tracks);
    const isAlbum = d.kind === 'group' && d.type === 'album';
    return (
      <div>
        <button
          type="button"
          onClick={() => setDetail(null)}
          className="inline-flex items-center gap-1.5 mb-4 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" /> Voltar
        </button>
        <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6 mb-6">
          <Cover src={cover} label={title} className="w-36 h-36 sm:w-44 sm:h-44 shadow-md" round={d.kind === 'group' && d.type === 'artist'} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {d.kind === 'group' ? { artist: 'Artista', album: 'Álbum', genre: 'Gênero' }[d.type] : 'Playlist'}
            </p>
            <h2 className="mt-1 text-2xl sm:text-3xl font-semibold text-slate-900 dark:text-white break-words">{title}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {[subtitle, `${tracks.length} ${tracks.length === 1 ? 'música' : 'músicas'}`, total].filter(Boolean).join(' · ')}
            </p>
            <div className="mt-4">
              {actionBar(
                title,
                tracks,
                d.kind === 'list' && d.playlist ? (
                  <IconAction
                    label="Excluir playlist"
                    onClick={() => {
                      void musicControls.deletePlaylist(d.playlist!.id);
                      setDetail(null);
                    }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </IconAction>
                ) : undefined
              )}
            </div>
          </div>
        </div>
        {tracks.length === 0 ? (
          <EmptyState icon={<Music2 className="w-6 h-6" />} title="Nada aqui ainda" text="Esta lista vai se preenchendo conforme você ouve." />
        ) : (
          trackList(tracks, { showNo: isAlbum })
        )}
      </div>
    );
  };

  const renderHome = () => {
    const recentAlbums: LibraryGroup[] = [];
    const seen = new Set<string>();
    for (const t of smart.find((s) => s.id === 'recent')?.tracks ?? []) {
      const g = albums.find((a) => a.tracks.some((x) => x.path === t.path));
      if (g && !seen.has(g.key)) {
        seen.add(g.key);
        recentAlbums.push(g);
      }
      if (recentAlbums.length >= 6) break;
    }
    const icons: Record<string, ReactNode> = {
      'most-played': <Sparkles className="w-5 h-5" />,
      recent: <History className="w-5 h-5" />,
      liked: <Heart className="w-5 h-5" />,
      forgotten: <Clock className="w-5 h-5" />,
      never: <Music2 className="w-5 h-5" />,
      new: <Library className="w-5 h-5" />,
    };
    return (
      <div className="flex flex-col gap-8">
        <section>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-3">Playlists automáticas</h2>
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {smart.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => openList(p.name, p.description, p.tracks)}
                  className="w-full flex items-center gap-3 p-3 rounded-xl bg-slate-100/70 dark:bg-slate-800/50 hover:bg-slate-200/70 dark:hover:bg-slate-800 text-left"
                >
                  <span className="w-11 h-11 shrink-0 rounded-lg bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                    {icons[p.id]}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white truncate">{p.name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                      {p.tracks.length} {p.tracks.length === 1 ? 'música' : 'músicas'} · {p.description}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        {recentAlbums.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-3">Ouvidos recentemente</h2>
            {groupGrid(recentAlbums, 'album')}
          </section>
        )}
        <section>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-3">Álbuns</h2>
          {groupGrid(albums.slice(0, 12), 'album')}
          {albums.length > 12 && (
            <button type="button" onClick={() => setView('albums')} className="mt-2 text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline">
              Ver todos os {albums.length} álbuns
            </button>
          )}
        </section>
      </div>
    );
  };

  const renderPlaylists = () => (
    <div className="flex flex-col gap-8">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Suas playlists</h2>
          <div className="flex gap-2">
            {musicState.queue.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const name = window.prompt('Nome da playlist', 'Minha playlist');
                  if (name) void musicControls.saveCurrentQueueAsPlaylist(name);
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ListPlus className="w-4 h-4" /> Salvar fila atual
              </button>
            )}
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FileUp className="w-4 h-4" /> Importar .m3u
            </button>
          </div>
        </div>
        {musicState.playlists.length === 0 ? (
          <EmptyState
            icon={<ListMusic className="w-6 h-6" />}
            title="Nenhuma playlist salva"
            text="Salve a fila atual ou importe um arquivo .m3u de outro player."
          />
        ) : (
          <ul className="flex flex-col gap-1">
            {musicState.playlists.map((pl) => {
              const tracks = pl.trackPaths.map((p) => trackByPath.get(p)).filter((t): t is LibraryTrack => Boolean(t));
              return (
                <li key={pl.id} className="flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/60">
                  <button
                    type="button"
                    onClick={() => openList(pl.name, 'Playlist salva', tracks, pl)}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-10"
                  >
                    <Cover src={tracks.find((t) => t.cover)?.cover ?? null} label={pl.name} className="w-11 h-11" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{pl.name}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                        {tracks.length} {tracks.length === 1 ? 'música' : 'músicas'}
                        {tracks.length < pl.trackPaths.length ? ` · ${pl.trackPaths.length - tracks.length} não encontradas` : ''}
                      </span>
                    </span>
                  </button>
                  <IconAction label={`Tocar ${pl.name}`} onClick={() => playList(tracks)} disabled={tracks.length === 0}>
                    <Play className="w-4 h-4" />
                  </IconAction>
                  <IconAction label={`Exportar ${pl.name} como .m3u8`} onClick={() => exportM3u(pl.name, tracks)} disabled={tracks.length === 0}>
                    <Download className="w-4 h-4" />
                  </IconAction>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {playlistFiles.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-1">Playlists na pasta</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">Arquivos .m3u e .m3u8 encontrados no HD conectado.</p>
          <ul className="flex flex-col gap-1">
            {playlistFiles.map((f) => (
              <li key={f.path} className="flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/60">
                <span className="w-11 h-11 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                  <ListMusic className="w-5 h-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">{f.name}</span>
                  <span className="block truncate text-xs font-mono text-slate-500 dark:text-slate-400">{f.parentPath || '/'}</span>
                </span>
                <IconAction label={`Tocar ${f.name}`} onClick={() => void openPlaylistFile(f, true)}>
                  <Play className="w-4 h-4" />
                </IconAction>
                <IconAction label={`Salvar ${f.name} nas suas playlists`} onClick={() => void openPlaylistFile(f, false)}>
                  <ListPlus className="w-4 h-4" />
                </IconAction>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );

  const renderSearch = () => {
    const q = foldText(query.trim());
    const matchArtists = artists.filter((a) => foldText(a.name).includes(q)).slice(0, 6);
    const matchAlbums = albums.filter((a) => foldText(`${a.name} ${a.subtitle}`).includes(q)).slice(0, 6);
    if (results.length === 0 && matchArtists.length === 0 && matchAlbums.length === 0) {
      return <EmptyState icon={<Search className="w-6 h-6" />} title="Nada encontrado" text={`Nenhuma música, artista ou álbum com "${query.trim()}".`} />;
    }
    return (
      <div className="flex flex-col gap-8">
        {matchArtists.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-3">Artistas</h2>
            {groupGrid(matchArtists, 'artist')}
          </section>
        )}
        {matchAlbums.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-3">Álbuns</h2>
            {groupGrid(matchAlbums, 'album')}
          </section>
        )}
        {results.length > 0 && (
          <section>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Músicas ({results.length})</h2>
              <button type="button" onClick={() => playList(results)} className="text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline">
                Tocar todas
              </button>
            </div>
            {trackList(results)}
          </section>
        )}
      </div>
    );
  };

  const renderView = () => {
    if (detail) return renderDetail(detail);
    if (query.trim()) return renderSearch();
    switch (view) {
      case 'home':
        return renderHome();
      case 'songs':
        return (
          <section>
            <div className="mb-4">{actionBar('Todas as músicas', songs)}</div>
            {trackList(songs)}
          </section>
        );
      case 'artists':
        return groupGrid(artists, 'artist');
      case 'albums':
        return groupGrid(albums, 'album');
      case 'genres':
        return groupGrid(genres, 'genre');
      case 'playlists':
        return renderPlaylists();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de músicas"
      className="fixed inset-0 z-[70] flex flex-col bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
    >
      <header className="shrink-0 flex items-center gap-2 sm:gap-3 px-3 sm:px-5 h-14 border-b border-slate-200 dark:border-slate-800">
        <Library className="hidden sm:block w-5 h-5 text-emerald-700 dark:text-emerald-400" />
        <h1 className="hidden sm:block text-base font-semibold whitespace-nowrap">Músicas</h1>
        <div className="relative flex-1 max-w-xl sm:ml-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 dark:text-slate-400" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setDetail(null);
            }}
            placeholder="Buscar música, artista ou álbum"
            aria-label="Buscar na biblioteca"
            className="w-full h-10 pl-9 pr-3 rounded-full bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-emerald-600 focus:outline-none text-sm placeholder:text-slate-500 dark:placeholder:text-slate-400"
          />
        </div>
        {library.scanning && (
          <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap" aria-live="polite">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Lendo tags {library.scanned}/{library.total}
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar biblioteca"
          className="ml-auto w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <nav aria-label="Seções da biblioteca" className="shrink-0 md:w-52 md:border-r border-b md:border-b-0 border-slate-200 dark:border-slate-800">
          <ul className="flex md:flex-col gap-1 p-2 overflow-x-auto no-scrollbar">
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = view === item.id && !detail && !query.trim();
              const count =
                item.id === 'songs' ? songs.length : item.id === 'artists' ? artists.length : item.id === 'albums' ? albums.length : item.id === 'genres' ? genres.length : item.id === 'playlists' ? musicState.playlists.length : null;
              return (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      setDetail(null);
                      setQuery('');
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 h-10 px-3 rounded-lg text-sm font-medium whitespace-nowrap ${
                      active
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="flex-1 text-left">{item.label}</span>
                    {count !== null && count > 0 && (
                      <span className="hidden md:inline text-xs tabular-nums text-slate-500 dark:text-slate-400">{count}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-5 pb-10" tabIndex={-1}>
          {entries.length === 0 ? (
            <EmptyState
              icon={<Music2 className="w-6 h-6" />}
              title="Nenhuma música na pasta conectada"
              text="Conecte uma pasta com arquivos MP3, FLAC, M4A, OGG, Opus ou WAV para montar sua biblioteca."
            />
          ) : (
            renderView()
          )}
        </main>
      </div>

      {musicState.activeTrack && (
        <MiniNowPlaying
          musicState={musicState}
          musicControls={musicControls}
          cover={trackByPath.get(musicState.activeTrack.path)?.cover ?? musicState.activeTrackMeta?.coverDataUrl ?? null}
          title={musicState.activeTrackMeta?.title || trackByPath.get(musicState.activeTrack.path)?.title || musicState.activeTrack.name}
          artist={musicState.activeTrackMeta?.artist || trackByPath.get(musicState.activeTrack.path)?.artist || ''}
          onOpenNowPlaying={onOpenNowPlaying}
        />
      )}

      <input
        ref={importRef}
        type="file"
        accept=".m3u,.m3u8,audio/x-mpegurl,audio/mpegurl"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          await importM3uText(await file.text(), file.name, '', false);
        }}
      />
    </div>
  );
}

function MiniNowPlaying({
  musicState,
  musicControls,
  cover,
  title,
  artist,
  onOpenNowPlaying,
}: {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  cover: string | null;
  title: string;
  artist: string;
  onOpenNowPlaying?: () => void;
}) {
  const pct = musicState.duration > 0 ? (musicState.currentTime / musicState.duration) * 100 : 0;
  return (
    <footer className="shrink-0 relative border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 sm:px-5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="absolute left-0 right-0 top-0 h-0.5 bg-slate-200 dark:bg-slate-800">
        <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenNowPlaying}
          disabled={!onOpenNowPlaying}
          className="flex items-center gap-3 flex-1 min-w-0 text-left"
          aria-label="Abrir tela Tocando agora"
        >
          <Cover src={cover} label={title} className="w-11 h-11" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{title}</span>
            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
              {artist}
              {artist ? ' · ' : ''}
              <span className="tabular-nums">
                {formatPlayerTime(musicState.currentTime)} / {formatPlayerTime(musicState.duration)}
              </span>
            </span>
          </span>
        </button>
        <IconAction label="Anterior" onClick={musicControls.playPrev}>
          <SkipBack className="w-4 h-4 fill-current" />
        </IconAction>
        <button
          type="button"
          onClick={musicControls.togglePlay}
          aria-label={musicState.isPlaying ? 'Pausar' : 'Tocar'}
          className="w-11 h-11 shrink-0 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center"
        >
          {musicState.isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
        </button>
        <IconAction label="Próxima" onClick={musicControls.playNext}>
          <SkipForward className="w-4 h-4 fill-current" />
        </IconAction>
        {onOpenNowPlaying && (
          <span className="hidden sm:block">
            <IconAction label="Tela cheia" onClick={onOpenNowPlaying}>
              <Maximize2 className="w-4 h-4" />
            </IconAction>
          </span>
        )}
      </div>
    </footer>
  );
}

function IconAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="max-w-sm mx-auto py-16 text-center">
      <div className="w-12 h-12 mx-auto rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center">{icon}</div>
      <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{text}</p>
    </div>
  );
}

function TrackMenu({ items, onClose }: { items: { label: string; icon: ReactNode; run: () => void }[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLButtonElement>('button');
    first?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={(e) => {
        const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          buttons[(idx + 1) % buttons.length]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
        } else if (e.key === 'Tab') {
          onClose();
        }
      }}
      className="absolute right-2 top-full z-10 mt-1 w-64 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl"
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          onClick={() => {
            item.run();
            onClose();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-slate-100 dark:focus:bg-slate-800 focus:outline-none"
        >
          <span className="text-slate-500 dark:text-slate-400">{item.icon}</span>
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
