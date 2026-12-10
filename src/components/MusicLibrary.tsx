import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowLeft,
  AudioLines,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Disc3,
  Download,
  FileUp,
  Heart,
  History,
  Home,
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
  Plus,
  Repeat,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Tags,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LocalEntry, MusicPlaylist } from '../types/files';
import {
  CROSSFADE_STEPS,
  useIsolatedSpotifyPlayer,
  type IsolatedSpotifyControls,
  type IsolatedSpotifyState,
  type IsolatedTrackMetadata,
} from '../hooks/useIsolatedSpotifyPlayer';
import { useMusicLibrary } from '../hooks/useMusicLibrary';
import { readEntryFile } from '../services/fileSystem';
import {
  buildDailyMixes,
  buildSmartPlaylists,
  computeMusicStats,
  filterAndSortTracks,
  foldText,
  formatTotalDuration,
  getArtistAlbums,
  getAudioFormatBadge,
  getSpotifyGreeting,
  groupByAlbum,
  groupByArtist,
  groupByGenre,
  searchLibrary,
  sortTracksByTitle,
  type AudioFormatFilter,
  type DailyMix,
  type LibraryGroup,
  type LibraryTrack,
  type TrackSortKey,
} from '../utils/musicLibrary';
import {
  extractCoverPalette,
  fallbackPaletteFromText,
  type CoverPalette,
} from '../utils/coverPalette';
import {
  AudioVisualizerCanvas,
  loadVisualizerStyle,
  saveVisualizerStyle,
  type VisualizerStyle,
} from './AudioVisualizerCanvas';
import { buildM3u, parseM3u, resolvePlaylistLocations } from '../utils/playlistFormats';
import { useAudioFavoritesAndStats } from './editors/MediaPlayerProTools';
import {
  formatPlayerTime,
  type PersistentMusicControls,
  type PersistentMusicState,
} from './PersistentMediaPlayer';
import {
  MediaFolderPicker,
  type MediaFolderOption,
} from './MediaFolderPicker';

type LibraryView = 'home' | 'songs' | 'artists' | 'albums' | 'genres' | 'playlists';

type Detail =
  | { kind: 'group'; group: LibraryGroup; type: 'artist' | 'album' | 'genre' }
  | {
      kind: 'list';
      title: string;
      subtitle: string;
      tracks: LibraryTrack[];
      playlist?: MusicPlaylist;
      accentHue?: number;
      isLiked?: boolean;
    };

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
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
  /** Opens the full-screen "Tocando agora" view. */
  onOpenNowPlaying?: () => void;
  // Fixed folder picker props
  pinnedFolderPath?: string;
  dedicatedFolderName?: string | null;
  driveFolderName?: string | null;
  driveLoading?: boolean;
  folderOptions?: MediaFolderOption[];
  totalHdAudioCount?: number;
  rootName?: string | null;
  onSelectPinnedFolder?: (folderPath: string) => void;
  onPickDedicatedOsFolder?: () => void;
  onClearDedicatedOsFolder?: () => void;
  onPickDriveFolder?: () => void;
  onClearDriveFolder?: () => void;
  onRefreshDriveFolder?: () => void;
}

const NAV: { id: LibraryView; label: string; icon: typeof Music2 }[] = [
  { id: 'home', label: 'Início', icon: Home },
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

function Cover({
  src,
  label,
  className = '',
  round = false,
  hueOverride,
  icon,
}: {
  src: string | null;
  label: string;
  className?: string;
  round?: boolean;
  hueOverride?: number;
  icon?: ReactNode;
}) {
  const shape = round ? 'rounded-full' : 'rounded-md';
  if (src) {
    return (
      <img
        src={src}
        alt=""
        className={`${className} ${shape} object-cover bg-zinc-800`}
        loading="lazy"
      />
    );
  }
  const hue = hueOverride ?? hueOf(label);
  const initials = label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  return (
    <div
      aria-hidden="true"
      className={`${className} ${shape} flex items-center justify-center font-bold text-white/95 select-none`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 58% 42%), hsl(${(hue + 48) % 360} 54% 24%))`,
        containerType: 'inline-size',
      }}
    >
      {icon ?? (
        <span style={{ fontSize: 'clamp(11px, 30cqw, 44px)' }}>
          {initials || '♪'}
        </span>
      )}
    </div>
  );
}

function EqualizerBars() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-end justify-center gap-[2px] w-4 h-3.5"
    >
      <span className="w-[3px] h-2 bg-[#1DB954] rounded-sm animate-pulse" />
      <span className="w-[3px] h-3.5 bg-[#1DB954] rounded-sm animate-bounce" />
      <span className="w-[3px] h-2.5 bg-[#1DB954] rounded-sm animate-pulse" />
    </span>
  );
}

function SpotifyCarousel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(320, Math.round(el.clientWidth * 0.8)),
      behavior: 'smooth',
    });
  };
  return (
    <section className="relative group/shelf">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
          {title}
        </h2>
        {action}
      </div>
      <div className="relative">
        <button
          type="button"
          onClick={() => scrollBy(-1)}
          aria-label={`Rolar ${title} para a esquerda`}
          className="hidden sm:flex absolute -left-2 top-0 bottom-4 z-20 w-10 items-center justify-center rounded-r-xl bg-gradient-to-r from-[#121212]/95 to-transparent text-white/80 hover:text-white opacity-0 group-hover/shelf:opacity-100 transition-opacity"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
        <div
          ref={ref}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-1 snap-x"
        >
          {children}
        </div>
        <button
          type="button"
          onClick={() => scrollBy(1)}
          aria-label={`Rolar ${title} para a direita`}
          className="hidden sm:flex absolute -right-2 top-0 bottom-4 z-20 w-10 items-center justify-center rounded-l-xl bg-gradient-to-l from-[#121212]/95 to-transparent text-white/80 hover:text-white opacity-0 group-hover/shelf:opacity-100 transition-opacity"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      </div>
    </section>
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

const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'playlist';

export function MusicLibrary({
  open,
  onClose,
  workspaceKey,
  entries,
  playlistFiles,
  musicState,
  musicControls,
  onNotify,
  pinnedFolderPath = '',
  dedicatedFolderName = null,
  driveFolderName = null,
  driveLoading = false,
  folderOptions = [],
  totalHdAudioCount,
  rootName,
  onSelectPinnedFolder,
  onPickDedicatedOsFolder,
  onClearDedicatedOsFolder,
  onPickDriveFolder,
  onClearDriveFolder,
  onRefreshDriveFolder,
}: MusicLibraryProps) {
  const library = useMusicLibrary(entries, workspaceKey, open);
  const trackByPath = useMemo(
    () => new Map(library.tracks.map((t) => [t.path, t])),
    [library.tracks]
  );
  const [activeTrackPathHint, setActiveTrackPathHint] = useState<string | null>(null);
  const activeMediaMeta: IsolatedTrackMetadata | null = useMemo(() => {
    if (!activeTrackPathHint) return null;
    const t = trackByPath.get(activeTrackPathHint);
    if (!t) return null;
    return {
      title: t.title,
      artist: t.artist,
      album: t.album,
      cover: t.cover,
    };
  }, [activeTrackPathHint, trackByPath]);

  const { state: playerState, controls: playerControls } =
    useIsolatedSpotifyPlayer(open, activeMediaMeta);

  useEffect(() => {
    setActiveTrackPathHint(playerState.activeTrack?.path ?? null);
  }, [playerState.activeTrack?.path]);

  const { likedPaths, playStats, toggleLikeTrack } = useAudioFavoritesAndStats();
  const [view, setView] = useState<LibraryView>('home');
  const [homeChip, setHomeChip] = useState<'all' | 'music' | 'artists' | 'albums'>('all');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [spotifyNowPlayingOpen, setSpotifyNowPlayingOpen] = useState(false);
  const [showAllArtistPopular, setShowAllArtistPopular] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [songSortKey, setSongSortKey] = useState<TrackSortKey>('title');
  const [songSortDir, setSongSortDir] = useState<'asc' | 'desc'>('asc');
  const [songFormatFilter, setSongFormatFilter] = useState<AudioFormatFilter>('all');
  const [songLikedOnly, setSongLikedOnly] = useState(false);
  const [activePalette, setActivePalette] = useState<CoverPalette>(() =>
    fallbackPaletteFromText('LocalDrive Music')
  );
  const importRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const entryByPath = useMemo(
    () => new Map(entries.map((e) => [e.path, e])),
    [entries]
  );
  const albums = useMemo(() => groupByAlbum(library.tracks), [library.tracks]);
  const artists = useMemo(() => groupByArtist(library.tracks), [library.tracks]);
  const genres = useMemo(() => groupByGenre(library.tracks), [library.tracks]);
  const songs = useMemo(() => sortTracksByTitle(library.tracks), [library.tracks]);
  const filteredSongs = useMemo(
    () =>
      filterAndSortTracks(library.tracks, {
        format: songFormatFilter,
        likedOnly: songLikedOnly,
        sortKey: songSortKey,
        sortDir: songSortDir,
        playStats,
        likedPaths,
      }),
    [library.tracks, likedPaths, playStats, songFormatFilter, songLikedOnly, songSortDir, songSortKey]
  );
  const musicStats = useMemo(
    () => computeMusicStats(library.tracks, playStats, likedPaths),
    [library.tracks, likedPaths, playStats]
  );
  const smart = useMemo(
    () => buildSmartPlaylists(library.tracks, playStats, likedPaths),
    [library.tracks, likedPaths, playStats]
  );
  const dailyMixes = useMemo(
    () => buildDailyMixes(library.tracks, playStats, 6),
    [library.tracks, playStats]
  );
  const results = useMemo(
    () => (query.trim() ? searchLibrary(library.tracks, query) : []),
    [library.tracks, query]
  );

  // Dynamic cover palette for active track (used by bottom bar & fullscreen view)
  const activeLibTrack = playerState.activeTrack
    ? trackByPath.get(playerState.activeTrack.path) ?? null
    : null;
  const activeCoverUrl = activeLibTrack?.cover ?? null;
  const activeTrackTitle = activeLibTrack?.title || playerState.activeTrack?.name || 'LocalDrive Music';

  useEffect(() => {
    let cancelled = false;
    const fallback = fallbackPaletteFromText(activeTrackTitle);
    if (!activeCoverUrl) {
      setActivePalette(fallback);
      return;
    }
    void extractCoverPalette(activeCoverUrl).then((pal) => {
      if (!cancelled) setActivePalette(pal);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCoverUrl, activeTrackTitle]);

  useEffect(() => {
    setLimit(PAGE);
    setShowAllArtistPopular(false);
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, detail, query, songFormatFilter, songLikedOnly, songSortKey, songSortDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuFor) setMenuFor(null);
        else if (spotifyNowPlayingOpen) setSpotifyNowPlayingOpen(false);
        else if (detail) setDetail(null);
        else if (query) setQuery('');
        else onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (
        e.key === ' ' &&
        !(
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLButtonElement
        ) &&
        playerState.activeTrack
      ) {
        e.preventDefault();
        playerControls.togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    detail,
    menuFor,
    onClose,
    open,
    playerControls,
    playerState.activeTrack,
    query,
    spotifyNowPlayingOpen,
  ]);

  if (!open) return null;

  const toEntries = (tracks: LibraryTrack[]) =>
    tracks
      .map((t) => entryByPath.get(t.path))
      .filter((e): e is LocalEntry => Boolean(e));

  const playList = (
    tracks: LibraryTrack[],
    start?: LibraryTrack,
    shuffle = false
  ) => {
    const list = toEntries(shuffle ? shuffled(tracks) : tracks);
    if (list.length === 0) return;
    const first = start ? (entryByPath.get(start.path) ?? list[0]) : list[0];
    playerControls.playTrack(first, list);
  };

  const enqueue = (tracks: LibraryTrack[], position: 'next' | 'end') => {
    const list = toEntries(tracks);
    if (list.length === 0) return;
    playerControls.enqueueTracks(list, { position });
  };

  const exportM3u = (name: string, tracks: LibraryTrack[]) => {
    const text = buildM3u(
      tracks.map((t) => ({
        path: t.path,
        title: t.title,
        artist: t.artist,
        durationSec: t.durationSec,
      }))
    );
    downloadText(`${safeFileName(name)}.m3u8`, text);
    onNotify({
      type: 'success',
      title: 'Playlist exportada',
      description:
        'Guarde o arquivo .m3u8 na pasta principal conectada para que VLC, celular e outros players encontrem as músicas.',
    });
  };

  const importM3uText = async (
    text: string,
    fileName: string,
    playlistDir: string,
    play: boolean
  ) => {
    const items = parseM3u(text);
    const { found, missing } = resolvePlaylistLocations(
      items.map((i) => i.location),
      library.tracks,
      playlistDir
    );
    const name = fileName.replace(/\.m3u8?$/i, '');
    if (found.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Nenhuma música encontrada',
        description: `"${name}" aponta para arquivos que não estão nesta pasta.`,
      });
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
      onNotify({
        type: 'error',
        title: 'Não foi possível ler a playlist',
        description: entry.name,
      });
    }
  };

  const openGroup = (group: LibraryGroup, type: 'artist' | 'album' | 'genre') =>
    setDetail({ kind: 'group', group, type });

  const openList = (
    title: string,
    subtitle: string,
    tracks: LibraryTrack[],
    opts?: { playlist?: MusicPlaylist; accentHue?: number; isLiked?: boolean }
  ) =>
    setDetail({
      kind: 'list',
      title,
      subtitle,
      tracks,
      playlist: opts?.playlist,
      accentHue: opts?.accentHue,
      isLiked: opts?.isLiked,
    });

  const activePath = playerState.activeTrack?.path ?? null;
  const likedPlaylist = smart.find((s) => s.id === 'liked');
  const mostPlayedPlaylist = smart.find((s) => s.id === 'most-played');
  const recentPlaylist = smart.find((s) => s.id === 'recent');

  // ---------------------------------------------------------------------
  // Spotify Tracklist Row
  const trackRow = (
    t: LibraryTrack,
    idx: number,
    list: LibraryTrack[],
    opts: { showCover?: boolean; showAlbumCol?: boolean; showPlays?: boolean } = {}
  ) => {
    const active = t.path === activePath;
    const isPlayingHere = active && playerState.isPlaying;
    const liked = likedPaths.has(t.path);
    const fmt = getAudioFormatBadge(t.name);
    const playCount = playStats[t.path]?.count ?? 0;

    return (
      <li key={`${t.path}:${idx}`} className="relative group">
        <div
          className={`flex items-center gap-3 px-2.5 sm:px-3 py-1.5 rounded-md transition-colors ${
            active
              ? 'bg-white/[0.12]'
              : 'hover:bg-white/[0.08]'
          }`}
        >
          {/* Track index / hover play / playing equalizer */}
          <button
            type="button"
            onClick={() => (active ? playerControls.togglePlay() : playList(list, t))}
            aria-label={isPlayingHere ? `Pausar ${t.title}` : `Tocar ${t.title}`}
            className="w-7 h-7 shrink-0 flex items-center justify-center text-sm tabular-nums text-zinc-400"
          >
            {isPlayingHere ? (
              <>
                <span className="group-hover:hidden">
                  <EqualizerBars />
                </span>
                <Pause className="hidden group-hover:block w-4 h-4 fill-current text-white" />
              </>
            ) : (
              <>
                <span
                  className={`group-hover:hidden ${active ? 'text-[#1DB954] font-semibold' : ''}`}
                >
                  {t.trackNo || idx + 1}
                </span>
                <Play className="hidden group-hover:block w-4 h-4 fill-current text-white ml-0.5" />
              </>
            )}
          </button>

          {/* Cover + Title + Artist */}
          <button
            type="button"
            onClick={() => (active ? playerControls.togglePlay() : playList(list, t))}
            className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-10"
          >
            {opts.showCover !== false && (
              <Cover
                src={t.cover}
                label={t.album || t.title}
                className="w-10 h-10 shrink-0 shadow"
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span
                  className={`truncate text-sm font-medium ${
                    active ? 'text-[#1DB954]' : 'text-white'
                  }`}
                >
                  {t.title}
                </span>
                {fmt.lossless && (
                  <span className="hidden md:inline shrink-0 px-1 py-0.2 rounded text-[9px] font-bold tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                    {fmt.label}
                  </span>
                )}
              </span>
              <span className="block truncate text-xs text-zinc-400 group-hover:text-zinc-300">
                {t.artist}
                {!opts.showAlbumCol && t.album ? ` · ${t.album}` : ''}
              </span>
            </span>
          </button>

          {/* Optional Album column (Spotify desktop style) */}
          {opts.showAlbumCol && (
            <button
              type="button"
              onClick={() => {
                const g = albums.find((a) => a.tracks.some((x) => x.path === t.path));
                if (g) openGroup(g, 'album');
              }}
              className="hidden lg:block w-48 xl:w-64 truncate text-left text-xs text-zinc-400 hover:text-white hover:underline"
            >
              {t.album}
            </button>
          )}

          {/* Optional Play Count column (Artist Popular tracks) */}
          {opts.showPlays && (
            <span className="hidden md:block w-24 text-right text-xs tabular-nums text-zinc-400">
              {playCount > 0 ? `${playCount}x` : '—'}
            </span>
          )}

          {/* Like button */}
          <button
            type="button"
            onClick={() => toggleLikeTrack(t.path)}
            aria-pressed={liked}
            aria-label={liked ? `Descurtir ${t.title}` : `Curtir ${t.title}`}
            className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center transition-all ${
              liked
                ? 'text-[#1DB954] opacity-100'
                : 'text-zinc-400 opacity-50 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-white'
            }`}
          >
            <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
          </button>

          {/* Duration */}
          <span className="hidden sm:block w-12 text-right text-xs tabular-nums text-zinc-400">
            {t.durationSec ? formatPlayerTime(t.durationSec) : ''}
          </span>

          {/* Context Menu button */}
          <button
            type="button"
            onClick={() => setMenuFor(menuFor === t.path ? null : t.path)}
            aria-label={`Mais opções para ${t.title}`}
            aria-haspopup="menu"
            aria-expanded={menuFor === t.path}
            className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>

        {menuFor === t.path && (
          <TrackMenu
            onClose={() => setMenuFor(null)}
            items={[
              {
                label: 'Tocar a seguir',
                icon: <ListPlus className="w-4 h-4" />,
                run: () => enqueue([t], 'next'),
              },
              {
                label: 'Adicionar ao fim da fila',
                icon: <ListEnd className="w-4 h-4" />,
                run: () => enqueue([t], 'end'),
              },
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
                  const g = albums.find((a) =>
                    a.tracks.some((x) => x.path === t.path)
                  );
                  if (g) openGroup(g, 'album');
                },
              },
              {
                label: 'Ir para o artista',
                icon: <Mic2 className="w-4 h-4" />,
                run: () => {
                  const g = artists.find(
                    (a) => foldText(a.name) === foldText(t.artist)
                  );
                  if (g) openGroup(g, 'artist');
                },
              },
            ]}
          />
        )}
      </li>
    );
  };

  const trackTable = (
    list: LibraryTrack[],
    opts: { showCover?: boolean; showAlbumCol?: boolean; showPlays?: boolean } = {}
  ) => (
    <div>
      {/* Spotify table column header */}
      <div className="flex items-center gap-3 px-2.5 sm:px-3 pb-2 mb-2 border-b border-white/10 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        <span className="w-7 text-center">#</span>
        <span className="flex-1">Título</span>
        {opts.showAlbumCol && (
          <span className="hidden lg:block w-48 xl:w-64">Álbum</span>
        )}
        {opts.showPlays && (
          <span className="hidden md:block w-24 text-right">Reproduções</span>
        )}
        <span className="w-8" />
        <span className="hidden sm:flex w-12 justify-end">
          <Clock className="w-3.5 h-3.5" />
        </span>
        <span className="w-8" />
      </div>
      <ul className="flex flex-col">
        {list.slice(0, limit).map((t, i) => trackRow(t, i, list, opts))}
      </ul>
      {list.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="mt-4 mx-auto block px-5 py-2 rounded-full text-xs font-bold uppercase tracking-wider text-white bg-white/10 hover:bg-white/20"
        >
          Mostrar mais ({list.length - limit})
        </button>
      )}
    </div>
  );

  // Spotify Square / Circular Media Card (used in carousels & grids)
  const renderGroupCard = (
    g: LibraryGroup,
    type: 'artist' | 'album' | 'genre',
    carousel = false
  ) => {
    const isPlayingGroup =
      playerState.isPlaying &&
      Boolean(activePath && g.tracks.some((t) => t.path === activePath));

    return (
      <div
        key={g.key}
        className={`group relative rounded-lg p-3 bg-[#181818] hover:bg-[#282828] transition-colors ${
          carousel ? 'w-40 sm:w-44 shrink-0 snap-start' : 'w-full'
        }`}
      >
        {/* The whole card opens the group; the play button sits beside it (never inside it). */}
        <button
          type="button"
          onClick={() => openGroup(g, type)}
          aria-label={`${g.name}, ${type === 'artist' ? 'artista' : g.subtitle}`}
          className="absolute inset-0 z-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]"
        />
        <div className="relative mb-3 pointer-events-none">
          <Cover
            src={g.cover}
            label={g.name}
            className="w-full aspect-square shadow-lg shadow-black/50"
            round={type === 'artist'}
          />
          <button
            type="button"
            aria-label={isPlayingGroup ? `Pausar ${g.name}` : `Tocar ${g.name}`}
            onClick={() => {
              if (isPlayingGroup) playerControls.togglePlay();
              else playList(g.tracks);
            }}
            className={`pointer-events-auto absolute z-10 right-2 bottom-2 w-11 h-11 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 text-black shadow-xl shadow-black/60 flex items-center justify-center transition-all duration-200 focus-visible:opacity-100 focus-visible:translate-y-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${
              isPlayingGroup
                ? 'opacity-100 translate-y-0'
                : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0'
            }`}
          >
            {isPlayingGroup ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>
        </div>
        <p aria-hidden="true" className="pointer-events-none truncate text-sm font-bold text-white">{g.name}</p>
        <p aria-hidden="true" className="pointer-events-none mt-1 truncate text-xs text-zinc-400">
          {type === 'artist' ? 'Artista' : g.subtitle}
        </p>
      </div>
    );
  };

  const renderMixCard = (mix: DailyMix, carousel = false) => (
    <div
      key={mix.id}
      className={`group relative rounded-lg p-3 bg-[#181818] hover:bg-[#282828] transition-colors ${
        carousel ? 'w-40 sm:w-44 shrink-0 snap-start' : 'w-full'
      }`}
    >
      <button
        type="button"
        onClick={() =>
          openList(mix.title, mix.subtitle, mix.tracks, {
            accentHue: mix.accentHue,
          })
        }
        aria-label={`${mix.title}, ${mix.subtitle}`}
        className="absolute inset-0 z-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]"
      />
        <div className="relative mb-3 overflow-hidden rounded-md pointer-events-none">
          <Cover
            src={mix.cover}
            label={mix.title}
            hueOverride={mix.accentHue}
            className="w-full aspect-square shadow-lg shadow-black/50"
          />
          <span
            className="absolute bottom-0 left-0 right-0 h-1.5"
            style={{ backgroundColor: `hsl(${mix.accentHue} 75% 52%)` }}
          />
          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-black/70 text-white">
            MIX
          </span>
          <button
            type="button"
            aria-label={`Tocar ${mix.title}`}
            onClick={() => playList(mix.tracks)}
            className="pointer-events-auto absolute z-10 right-2 bottom-3 w-11 h-11 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 text-black shadow-xl shadow-black/60 flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white transition-all duration-200"
          >
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </button>
        </div>
        <p aria-hidden="true" className="pointer-events-none truncate text-sm font-bold text-white">{mix.title}</p>
        <p aria-hidden="true" className="pointer-events-none mt-1 line-clamp-2 text-xs text-zinc-400">{mix.subtitle}</p>
    </div>
  );

  // Colorful Spotify Browse Genre Card
  const renderGenreTile = (g: LibraryGroup) => {
    const hue = hueOf(g.name);
    return (
      <button
        key={g.key}
        type="button"
        onClick={() => openGroup(g, 'genre')}
        className="relative overflow-hidden rounded-xl h-28 sm:h-32 p-3.5 text-left transition-transform hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]"
        style={{
          background: `linear-gradient(135deg, hsl(${hue} 65% 38%), hsl(${(hue + 35) % 360} 60% 22%))`,
        }}
      >
        <span className="relative z-10 block text-base sm:text-lg font-extrabold text-white drop-shadow line-clamp-2 pr-12">
          {g.name}
        </span>
        <span className="relative z-10 block mt-1 text-xs font-medium text-white/80">
          {g.tracks.length} {g.tracks.length === 1 ? 'música' : 'músicas'}
        </span>
        <div className="absolute -right-3 -bottom-3 w-20 h-20 rotate-[22deg] shadow-xl opacity-90 pointer-events-none">
          <Cover src={g.cover} label={g.name} className="w-full h-full" />
        </div>
      </button>
    );
  };

  const groupGrid = (
    groups: LibraryGroup[],
    type: 'artist' | 'album' | 'genre'
  ) => (
    <>
      {type === 'genre' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
          {groups.slice(0, limit).map(renderGenreTile)}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3 sm:gap-4">
          {groups.slice(0, limit).map((g) => renderGroupCard(g, type))}
        </div>
      )}
      {groups.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="mt-5 mx-auto block px-5 py-2 rounded-full text-xs font-bold uppercase tracking-wider text-white bg-white/10 hover:bg-white/20"
        >
          Mostrar mais ({groups.length - limit})
        </button>
      )}
    </>
  );

  // Spotify Hero Action Bar (Big green play circle + shuffle + queue + export)
  const spotifyActionBar = (
    name: string,
    tracks: LibraryTrack[],
    extra?: ReactNode
  ) => {
    const isPlayingThisList =
      playerState.isPlaying &&
      Boolean(activePath && tracks.some((t) => t.path === activePath));

    return (
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() =>
            isPlayingThisList ? playerControls.togglePlay() : playList(tracks)
          }
          disabled={tracks.length === 0}
          aria-label={isPlayingThisList ? 'Pausar' : `Tocar ${name}`}
          className="w-14 h-14 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 disabled:opacity-40 text-black shadow-xl shadow-black/40 flex items-center justify-center transition-all"
        >
          {isPlayingThisList ? (
            <Pause className="w-6 h-6 fill-current" />
          ) : (
            <Play className="w-6 h-6 fill-current ml-0.5" />
          )}
        </button>

        <button
          type="button"
          onClick={() => playList(tracks, undefined, true)}
          disabled={tracks.length === 0}
          title="Ordem aleatória"
          className="inline-flex items-center gap-2 h-10 px-4 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-sm font-semibold text-white disabled:opacity-40 transition-colors"
        >
          <Shuffle className="w-4 h-4 text-[#1DB954]" /> Aleatório
        </button>

        <IconAction
          label="Tocar a seguir"
          onClick={() => enqueue(tracks, 'next')}
          disabled={tracks.length === 0}
        >
          <ListPlus className="w-5 h-5" />
        </IconAction>
        <IconAction
          label="Adicionar ao fim da fila"
          onClick={() => enqueue(tracks, 'end')}
          disabled={tracks.length === 0}
        >
          <ListEnd className="w-5 h-5" />
        </IconAction>
        <IconAction
          label="Exportar como .m3u8"
          onClick={() => exportM3u(name, tracks)}
          disabled={tracks.length === 0}
        >
          <Download className="w-5 h-5" />
        </IconAction>
        {extra}
      </div>
    );
  };

  // Spotify Detail View (Artist with Popular + Discography, Album, Genre, Playlist)
  const renderDetail = (d: Detail) => {
    const tracks = d.kind === 'group' ? d.group.tracks : d.tracks;
    const title = d.kind === 'group' ? d.group.name : d.title;
    const subtitle = d.kind === 'group' ? d.group.subtitle : d.subtitle;
    const cover =
      d.kind === 'group'
        ? d.group.cover
        : (tracks.find((t) => t.cover)?.cover ?? null);
    const total = formatTotalDuration(tracks);
    const isArtist = d.kind === 'group' && d.type === 'artist';
    const isAlbum = d.kind === 'group' && d.type === 'album';
    const isLiked = d.kind === 'list' && d.isLiked;
    const headerHue = isLiked
      ? 258
      : d.kind === 'list' && typeof d.accentHue === 'number'
        ? d.accentHue
        : hueOf(title);

    const artistAlbums = isArtist ? getArtistAlbums(title, albums) : [];
    const artistPopular = isArtist
      ? [...tracks].sort(
          (a, b) =>
            (playStats[b.path]?.count ?? 0) - (playStats[a.path]?.count ?? 0) ||
            (a.trackNo || 9999) - (b.trackNo || 9999)
        )
      : [];

    const typeLabel =
      d.kind === 'group'
        ? { artist: 'Artista', album: 'Álbum', genre: 'Gênero' }[d.type]
        : 'Playlist';

    return (
      <div className="-mx-4 sm:-mx-6 -mt-5">
        {/* Spotify Tinted Gradient Hero Header */}
        <div
          className="px-4 sm:px-7 pt-5 pb-7"
          style={{
            background: `linear-gradient(180deg, hsl(${headerHue} 48% 30% / 0.92) 0%, #121212 100%)`,
          }}
        >
          <button
            type="button"
            onClick={() => setDetail(null)}
            className="inline-flex items-center gap-1.5 mb-5 px-3 py-1.5 rounded-full bg-black/40 hover:bg-black/65 text-xs font-semibold text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Voltar
          </button>

          <div className="flex flex-col sm:flex-row sm:items-end gap-5 sm:gap-6">
            {isLiked ? (
              <div className="w-40 h-40 sm:w-52 sm:h-52 shrink-0 rounded-lg shadow-2xl shadow-black/60 flex items-center justify-center bg-gradient-to-br from-indigo-700 via-purple-600 to-teal-300">
                <Heart className="w-20 h-20 text-white fill-current drop-shadow" />
              </div>
            ) : (
              <Cover
                src={cover}
                label={title}
                hueOverride={headerHue}
                className="w-40 h-40 sm:w-52 sm:h-52 shrink-0 shadow-2xl shadow-black/60"
                round={isArtist}
              />
            )}

            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-widest text-white/90">
                {typeLabel}
              </p>
              <h2 className="mt-1.5 text-3xl sm:text-5xl font-black tracking-tight text-white break-words">
                {title}
              </h2>
              <p className="mt-3 text-sm text-zinc-200/90 font-medium">
                {[
                  subtitle,
                  `${tracks.length} ${tracks.length === 1 ? 'música' : 'músicas'}`,
                  total,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          <div className="mt-6">
            {spotifyActionBar(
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
                  <Trash2 className="w-5 h-5 text-rose-400" />
                </IconAction>
              ) : undefined
            )}
          </div>
        </div>

        <div className="px-4 sm:px-7 pt-2 pb-10">
          {tracks.length === 0 ? (
            <EmptyState
              icon={<Music2 className="w-6 h-6" />}
              title="Nada aqui ainda"
              text="Esta lista vai se preenchendo conforme você curte e ouve suas músicas."
            />
          ) : isArtist ? (
            <div className="flex flex-col gap-8">
              <section>
                <h3 className="text-lg sm:text-xl font-bold text-white mb-3">
                  Populares
                </h3>
                {trackTable(
                  showAllArtistPopular
                    ? artistPopular
                    : artistPopular.slice(0, 5),
                  { showCover: true, showAlbumCol: true, showPlays: true }
                )}
                {artistPopular.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setShowAllArtistPopular((v) => !v)}
                    className="mt-3 text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white"
                  >
                    {showAllArtistPopular
                      ? 'Mostrar menos'
                      : `Ver mais (${artistPopular.length - 5})`}
                  </button>
                )}
              </section>

              {artistAlbums.length > 0 && (
                <SpotifyCarousel title="Discografia">
                  {artistAlbums.map((alb) => renderGroupCard(alb, 'album', true))}
                </SpotifyCarousel>
              )}
            </div>
          ) : (
            trackTable(tracks, {
              showCover: !isAlbum,
              showAlbumCol: !isAlbum,
            })
          )}
        </div>
      </div>
    );
  };

  // Spotify Home View (Greeting + 2x3 Quick Picks + Daily Mixes + Carousels)
  const renderHome = () => {
    const recentAlbums: LibraryGroup[] = [];
    const seen = new Set<string>();
    for (const t of recentPlaylist?.tracks ?? []) {
      const g = albums.find((a) => a.tracks.some((x) => x.path === t.path));
      if (g && !seen.has(g.key)) {
        seen.add(g.key);
        recentAlbums.push(g);
      }
      if (recentAlbums.length >= 10) break;
    }

    // Build Spotify-style 6-item Quick-Pick Grid
    type QuickPick = {
      id: string;
      title: string;
      cover: string | null;
      tracks: LibraryTrack[];
      isLiked?: boolean;
      hue?: number;
      icon?: ReactNode;
      onOpen: () => void;
    };
    const quickPicks: QuickPick[] = [];
    if (likedPlaylist) {
      quickPicks.push({
        id: 'qp:liked',
        title: 'Músicas Curtidas',
        cover: null,
        tracks: likedPlaylist.tracks,
        isLiked: true,
        onOpen: () =>
          openList('Músicas Curtidas', likedPlaylist.description, likedPlaylist.tracks, {
            isLiked: true,
          }),
      });
    }
    if (mostPlayedPlaylist && mostPlayedPlaylist.tracks.length > 0) {
      quickPicks.push({
        id: 'qp:most',
        title: 'Mais ouvidas',
        cover: mostPlayedPlaylist.tracks.find((t) => t.cover)?.cover ?? null,
        tracks: mostPlayedPlaylist.tracks,
        hue: 145,
        icon: <Sparkles className="w-5 h-5 text-white" />,
        onOpen: () =>
          openList(
            mostPlayedPlaylist.name,
            mostPlayedPlaylist.description,
            mostPlayedPlaylist.tracks,
            { accentHue: 145 }
          ),
      });
    }
    if (recentPlaylist && recentPlaylist.tracks.length > 0) {
      quickPicks.push({
        id: 'qp:recent',
        title: 'Tocadas recentemente',
        cover: recentPlaylist.tracks.find((t) => t.cover)?.cover ?? null,
        tracks: recentPlaylist.tracks,
        hue: 28,
        icon: <History className="w-5 h-5 text-white" />,
        onOpen: () =>
          openList(
            recentPlaylist.name,
            recentPlaylist.description,
            recentPlaylist.tracks,
            { accentHue: 28 }
          ),
      });
    }
    for (const alb of recentAlbums) {
      if (quickPicks.length >= 6) break;
      quickPicks.push({
        id: `qp:${alb.key}`,
        title: alb.name,
        cover: alb.cover,
        tracks: alb.tracks,
        onOpen: () => openGroup(alb, 'album'),
      });
    }
    for (const alb of albums) {
      if (quickPicks.length >= 6) break;
      if (quickPicks.some((q) => q.id === `qp:${alb.key}`)) continue;
      quickPicks.push({
        id: `qp:${alb.key}`,
        title: alb.name,
        cover: alb.cover,
        tracks: alb.tracks,
        onOpen: () => openGroup(alb, 'album'),
      });
    }

    return (
      <div className="flex flex-col gap-8">
        {/* Greeting + Filter Pills */}
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {(
              [
                ['all', 'Tudo'],
                ['music', 'Músicas'],
                ['artists', 'Artistas'],
                ['albums', 'Álbuns'],
              ] as ['all' | 'music' | 'artists' | 'albums', string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setHomeChip(id)}
                className={`h-8 px-3.5 rounded-full text-xs font-semibold transition-colors ${
                  homeChip === id
                    ? 'bg-white text-black'
                    : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white mb-4">
            {getSpotifyGreeting()}
          </h2>

          {/* Spotify 2x3 Quick-Pick Grid */}
          {quickPicks.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {quickPicks.map((qp) => (
                <div
                  key={qp.id}
                  className="group relative flex items-center rounded-md overflow-hidden bg-white/[0.08] hover:bg-white/[0.16] transition-colors h-14 sm:h-16"
                >
                  <button
                    type="button"
                    onClick={qp.onOpen}
                    className="flex items-center gap-3 flex-1 min-w-0 h-full pr-12 text-left"
                  >
                    {qp.isLiked ? (
                      <span className="w-14 sm:w-16 h-full shrink-0 flex items-center justify-center bg-gradient-to-br from-indigo-700 via-purple-600 to-teal-300">
                        <Heart className="w-6 h-6 text-white fill-current" />
                      </span>
                    ) : (
                      <Cover
                        src={qp.cover}
                        label={qp.title}
                        hueOverride={qp.hue}
                        icon={qp.icon}
                        className="w-14 sm:w-16 h-full shrink-0 rounded-none"
                      />
                    )}
                    <span className="truncate text-sm font-bold text-white">
                      {qp.title}
                    </span>
                  </button>
                  {qp.tracks.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playList(qp.tracks);
                      }}
                      aria-label={`Tocar ${qp.title}`}
                      className="absolute right-2.5 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 text-black shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Listening Statistics & Recent Activity Summary */}
        {homeChip === 'all' && library.tracks.length > 0 && (
          <section className="rounded-xl bg-[#181818]/90 border border-white/[0.08] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#1DB954]" />
                <h3 className="text-base font-bold text-white">
                  Seu resumo musical
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400 tabular-nums">
                <span>
                  <strong className="text-white font-semibold">{musicStats.totalPlays}</strong>{' '}
                  {musicStats.totalPlays === 1 ? 'reprodução' : 'reproduções'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-white font-semibold">
                    {musicStats.estimatedMinutes >= 60
                      ? `${Math.floor(musicStats.estimatedMinutes / 60)}h ${musicStats.estimatedMinutes % 60}min`
                      : `${musicStats.estimatedMinutes} min`}
                  </strong>{' '}
                  ouvidos
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  <strong className="text-white font-semibold">{musicStats.likedCount}</strong>{' '}
                  curtidas
                </span>
                {musicStats.losslessCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="text-[#1DB954] font-semibold">
                        {musicStats.losslessCount}
                      </strong>{' '}
                      em Lossless
                    </span>
                  </>
                )}
              </div>
            </div>

            {musicStats.totalPlays === 0 ? (
              <p className="text-xs text-zinc-400">
                Comece a ouvir suas músicas para acompanhar aqui suas faixas mais tocadas, artistas favoritos e histórico recente.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-3 border-t border-white/[0.06]">
                {/* Top Tracks */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-zinc-400">
                      Mais ouvidas
                    </span>
                    {mostPlayedPlaylist && mostPlayedPlaylist.tracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => playList(mostPlayedPlaylist.tracks)}
                        className="text-xs font-semibold text-[#1DB954] hover:underline whitespace-nowrap"
                      >
                        Tocar mix
                      </button>
                    )}
                  </div>
                  <ol className="space-y-1">
                    {musicStats.topTracks.slice(0, 4).map(({ track: t, plays }, i) => (
                      <li key={t.path}>
                        <button
                          type="button"
                          onClick={() =>
                            playList(
                              musicStats.topTracks.map((x) => x.track),
                              t
                            )
                          }
                          className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.07] text-left transition-colors"
                        >
                          <span className="w-4 text-right text-xs font-semibold tabular-nums text-zinc-500">
                            {i + 1}
                          </span>
                          <Cover src={t.cover} label={t.title} className="w-8 h-8 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-white">
                              {t.title}
                            </span>
                            <span className="block truncate text-[11px] text-zinc-400">
                              {t.artist}
                            </span>
                          </span>
                          <span className="text-[11px] tabular-nums text-zinc-400 shrink-0">
                            {plays}×
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Top Artists */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-zinc-400">
                      Artistas favoritos
                    </span>
                    {recentPlaylist && recentPlaylist.tracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          openList(
                            recentPlaylist.name,
                            recentPlaylist.description,
                            recentPlaylist.tracks,
                            { accentHue: 205 }
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-white whitespace-nowrap"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Histórico recente</span>
                      </button>
                    )}
                  </div>
                  {musicStats.topArtists.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-3">
                      Adicione tags de artista às suas faixas para ver o ranking.
                    </p>
                  ) : (
                    <ol className="space-y-1">
                      {musicStats.topArtists.slice(0, 4).map((art, i) => {
                        const group = artists.find(
                          (g) => foldText(g.name) === foldText(art.name)
                        );
                        return (
                          <li key={art.name}>
                            <button
                              type="button"
                              onClick={() => group && openGroup(group, 'artist')}
                              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.07] text-left transition-colors"
                            >
                              <span className="w-4 text-right text-xs font-semibold tabular-nums text-zinc-500">
                                {i + 1}
                              </span>
                              <Cover
                                src={art.cover}
                                label={art.name}
                                round
                                className="w-8 h-8 shrink-0"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-semibold text-white">
                                  {art.name}
                                </span>
                                <span className="block truncate text-[11px] text-zinc-400 tabular-nums">
                                  {art.trackCount}{' '}
                                  {art.trackCount === 1 ? 'faixa ouvida' : 'faixas ouvidas'}
                                </span>
                              </span>
                              <span className="text-[11px] tabular-nums text-zinc-400 shrink-0">
                                {art.plays} {art.plays === 1 ? 'vez' : 'vezes'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Daily Mixes ("Feito para você") */}
        {(homeChip === 'all' || homeChip === 'music') && dailyMixes.length > 0 && (
          <SpotifyCarousel title="Feito para você">
            {dailyMixes.map((mix) => renderMixCard(mix, true))}
          </SpotifyCarousel>
        )}

        {/* Recent Albums */}
        {(homeChip === 'all' || homeChip === 'albums') &&
          recentAlbums.length > 0 && (
            <SpotifyCarousel title="Ouvidos recentemente">
              {recentAlbums.map((alb) => renderGroupCard(alb, 'album', true))}
            </SpotifyCarousel>
          )}

        {/* Artists (Circular portraits!) */}
        {(homeChip === 'all' || homeChip === 'artists') &&
          artists.length > 0 && (
            <SpotifyCarousel
              title="Seus artistas"
              action={
                <button
                  type="button"
                  onClick={() => setView('artists')}
                  className="text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white"
                >
                  Mostrar tudo
                </button>
              }
            >
              {artists
                .slice(0, 16)
                .map((a) => renderGroupCard(a, 'artist', true))}
            </SpotifyCarousel>
          )}

        {/* Albums */}
        {(homeChip === 'all' || homeChip === 'albums') && albums.length > 0 && (
          <SpotifyCarousel
            title="Álbuns da sua biblioteca"
            action={
              <button
                type="button"
                onClick={() => setView('albums')}
                className="text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white"
              >
                Mostrar tudo
              </button>
            }
          >
            {albums.slice(0, 16).map((alb) => renderGroupCard(alb, 'album', true))}
          </SpotifyCarousel>
        )}

        {/* Smart Playlists */}
        {(homeChip === 'all' || homeChip === 'music') && (
          <section>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white mb-3">
              Playlists inteligentes
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {smart.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    openList(p.name, p.description, p.tracks, {
                      isLiked: p.id === 'liked',
                      accentHue: (130 + idx * 45) % 360,
                    })
                  }
                  className="group text-left p-3 rounded-lg bg-[#181818] hover:bg-[#282828] transition-colors"
                >
                  <p className="truncate text-sm font-bold text-white">
                    {p.name}
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    {p.tracks.length}{' '}
                    {p.tracks.length === 1 ? 'música' : 'músicas'}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Genres Browse */}
        {homeChip === 'all' && genres.length > 0 && (
          <section>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                Explorar por gênero
              </h2>
              {genres.length > 8 && (
                <button
                  type="button"
                  onClick={() => setView('genres')}
                  className="text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white"
                >
                  Mostrar tudo
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {genres.slice(0, 8).map(renderGenreTile)}
            </div>
          </section>
        )}
      </div>
    );
  };

  const renderPlaylists = () => (
    <div className="flex flex-col gap-8">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Suas playlists
          </h2>
          <div className="flex gap-2">
            {playerState.queue.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const name = window.prompt(
                    'Nome da playlist',
                    'Minha playlist'
                  );
                  if (name) {
                    void musicControls.createPlaylist(
                      name,
                      playerState.queue.map((e) => e.path)
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-bold bg-[#1DB954] hover:bg-[#1ed760] text-black transition-colors"
              >
                <Plus className="w-4 h-4" /> Salvar fila atual
              </button>
            )}
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-colors"
            >
              <FileUp className="w-4 h-4" /> Importar .m3u
            </button>
          </div>
        </div>

        {musicState.playlists.length === 0 ? (
          <EmptyState
            icon={<ListMusic className="w-6 h-6" />}
            title="Nenhuma playlist salva"
            text="Salve a fila atual ou importe um arquivo .m3u/.m3u8 de outro player."
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
            {musicState.playlists.map((pl) => {
              const tracks = pl.trackPaths
                .map((p) => trackByPath.get(p))
                .filter((t): t is LibraryTrack => Boolean(t));
              return (
                <div
                  key={pl.id}
                  className="group relative rounded-lg p-3 bg-[#181818] hover:bg-[#282828] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openList(pl.name, 'Playlist salva', tracks, {
                        playlist: pl,
                      })
                    }
                    aria-label={`${pl.name}, ${tracks.length} ${tracks.length === 1 ? 'música' : 'músicas'}`}
                    className="absolute inset-0 z-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1DB954]"
                  />
                  <div className="relative mb-3 pointer-events-none">
                    <Cover
                      src={tracks.find((t) => t.cover)?.cover ?? null}
                      label={pl.name}
                      className="w-full aspect-square shadow-lg"
                    />
                    <button
                      type="button"
                      aria-label={`Tocar ${pl.name}`}
                      onClick={() => playList(tracks)}
                      className="pointer-events-auto absolute z-10 right-2 bottom-2 w-11 h-11 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 text-black shadow-xl flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white transition-all"
                    >
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </button>
                  </div>
                  <p aria-hidden="true" className="pointer-events-none truncate text-sm font-bold text-white">
                    {pl.name}
                  </p>
                  <p aria-hidden="true" className="pointer-events-none mt-1 truncate text-xs text-zinc-400">
                    {tracks.length}{' '}
                    {tracks.length === 1 ? 'música' : 'músicas'}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {playlistFiles.length > 0 && (
        <section>
          <h3 className="text-lg font-bold text-white mb-1">
            Playlists .m3u na pasta
          </h3>
          <p className="text-xs text-zinc-400 mb-3">
            Arquivos .m3u e .m3u8 encontrados no HD conectado.
          </p>
          <ul className="flex flex-col gap-1">
            {playlistFiles.map((f) => (
              <li
                key={f.path}
                className="flex items-center gap-3 px-3 py-2 rounded-lg bg-[#181818] hover:bg-[#282828] transition-colors"
              >
                <span className="w-10 h-10 shrink-0 rounded-md bg-white/10 flex items-center justify-center text-[#1DB954]">
                  <ListMusic className="w-5 h-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-white">
                    {f.name}
                  </span>
                  <span className="block truncate text-xs font-mono text-zinc-400">
                    {f.parentPath || '/'}
                  </span>
                </span>
                <IconAction
                  label={`Tocar ${f.name}`}
                  onClick={() => void openPlaylistFile(f, true)}
                >
                  <Play className="w-4 h-4 text-[#1DB954]" />
                </IconAction>
                <IconAction
                  label={`Salvar ${f.name} nas suas playlists`}
                  onClick={() => void openPlaylistFile(f, false)}
                >
                  <ListPlus className="w-4 h-4" />
                </IconAction>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );

  // Spotify Search View (Top Result card + Top 4 Songs + Artists + Albums)
  const renderSearch = () => {
    const q = foldText(query.trim());
    const matchArtists = artists
      .filter((a) => foldText(a.name).includes(q))
      .slice(0, 8);
    const matchAlbums = albums
      .filter((a) => foldText(`${a.name} ${a.subtitle}`).includes(q))
      .slice(0, 8);

    if (
      results.length === 0 &&
      matchArtists.length === 0 &&
      matchAlbums.length === 0
    ) {
      return (
        <EmptyState
          icon={<Search className="w-6 h-6" />}
          title="Nenhum resultado encontrado"
          text={`Não encontramos músicas, artistas ou álbuns com "${query.trim()}".`}
        />
      );
    }

    const topArtist = matchArtists[0] ?? null;
    const topAlbum = !topArtist ? (matchAlbums[0] ?? null) : null;
    const topTrack = !topArtist && !topAlbum ? (results[0] ?? null) : null;

    return (
      <div className="flex flex-col gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Melhor Resultado (Spotify Top Result) */}
          {(topArtist || topAlbum || topTrack) && (
            <section className="lg:col-span-5">
              <h2 className="text-lg font-bold text-white mb-3">
                Melhor resultado
              </h2>
              <div className="group relative rounded-xl p-5 bg-[#181818] hover:bg-[#282828] transition-colors h-[220px] flex flex-col justify-between">
                <button
                  type="button"
                  onClick={() => {
                    if (topArtist) openGroup(topArtist, 'artist');
                    else if (topAlbum) openGroup(topAlbum, 'album');
                    else if (topTrack) playList(results, topTrack);
                  }}
                  className="text-left focus:outline-none"
                >
                  <Cover
                    src={
                      topArtist?.cover ??
                      topAlbum?.cover ??
                      topTrack?.cover ??
                      null
                    }
                    label={
                      topArtist?.name ?? topAlbum?.name ?? topTrack?.title ?? ''
                    }
                    className="w-24 h-24 shadow-xl"
                    round={Boolean(topArtist)}
                  />
                  <p className="mt-4 truncate text-2xl font-extrabold text-white">
                    {topArtist?.name ?? topAlbum?.name ?? topTrack?.title}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-zinc-400">
                    {topArtist
                      ? `Artista · ${topArtist.subtitle}`
                      : topAlbum
                        ? `Álbum · ${topAlbum.subtitle}`
                        : `Música · ${topTrack?.artist}`}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (topArtist) playList(topArtist.tracks);
                    else if (topAlbum) playList(topAlbum.tracks);
                    else if (topTrack) playList(results, topTrack);
                  }}
                  aria-label="Tocar melhor resultado"
                  className="absolute right-5 bottom-5 w-12 h-12 rounded-full bg-[#1DB954] hover:bg-[#1ed760] hover:scale-105 text-black shadow-xl flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                >
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                </button>
              </div>
            </section>
          )}

          {/* Top 4 Songs */}
          {results.length > 0 && (
            <section className="lg:col-span-7">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-lg font-bold text-white">Músicas</h2>
                <button
                  type="button"
                  onClick={() => playList(results)}
                  className="text-xs font-bold uppercase tracking-wider text-[#1DB954] hover:underline"
                >
                  Tocar todas ({results.length})
                </button>
              </div>
              <ul className="flex flex-col">
                {results.slice(0, 4).map((t, i) => trackRow(t, i, results))}
              </ul>
            </section>
          )}
        </div>

        {matchArtists.length > 0 && (
          <SpotifyCarousel title="Artistas">
            {matchArtists.map((a) => renderGroupCard(a, 'artist', true))}
          </SpotifyCarousel>
        )}

        {matchAlbums.length > 0 && (
          <SpotifyCarousel title="Álbuns">
            {matchAlbums.map((a) => renderGroupCard(a, 'album', true))}
          </SpotifyCarousel>
        )}

        {results.length > 4 && (
          <section>
            <h2 className="text-lg font-bold text-white mb-3">
              Todas as músicas encontradas ({results.length})
            </h2>
            {trackTable(results, { showAlbumCol: true })}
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
      case 'songs': {
        const formatOptions: Array<{ id: AudioFormatFilter; label: string }> = [
          { id: 'all', label: 'Todos' },
          { id: 'lossless', label: 'Lossless' },
          { id: 'mp3', label: 'MP3' },
          { id: 'opus', label: 'OPUS' },
          { id: 'aac', label: 'M4A / AAC' },
        ];
        const sortOptions: Array<{ id: TrackSortKey; label: string }> = [
          { id: 'title', label: 'Título' },
          { id: 'artist', label: 'Artista' },
          { id: 'album', label: 'Álbum' },
          { id: 'duration', label: 'Duração' },
          { id: 'plays', label: 'Mais tocadas' },
          { id: 'recent', label: 'Adicionadas recentemente' },
        ];
        return (
          <section>
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                  Todas as músicas
                </h2>
                <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                  {filteredSongs.length}
                  {filteredSongs.length !== songs.length ? ` de ${songs.length}` : ''}{' '}
                  {filteredSongs.length === 1 ? 'música' : 'músicas'}
                  {formatTotalDuration(filteredSongs)
                    ? ` · ${formatTotalDuration(filteredSongs)}`
                    : ''}
                </p>
              </div>
              {spotifyActionBar('Todas as músicas', filteredSongs)}
            </div>

            {/* Practical Format Filter & Sorting Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Filtrar por formato de áudio"
                  className="inline-flex items-center p-0.5 rounded-lg bg-white/[0.06] border border-white/[0.08]"
                >
                  {formatOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSongFormatFilter(opt.id)}
                      aria-pressed={songFormatFilter === opt.id}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        songFormatFilter === opt.id
                          ? 'bg-[#1DB954] text-black font-semibold'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setSongLikedOnly((v) => !v)}
                  aria-pressed={songLikedOnly}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors ${
                    songLikedOnly
                      ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                      : 'bg-white/[0.06] border-white/[0.08] text-zinc-300 hover:text-white'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${songLikedOnly ? 'fill-current' : ''}`} />
                  <span>Só curtidas</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-400">
                  <span className="whitespace-nowrap">Ordenar:</span>
                  <select
                    value={songSortKey}
                    onChange={(e) => {
                      const nextKey = e.target.value as TrackSortKey;
                      setSongSortKey(nextKey);
                      setSongSortDir(
                        nextKey === 'plays' || nextKey === 'recent' || nextKey === 'duration'
                          ? 'desc'
                          : 'asc'
                      );
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[#242424] border border-white/12 text-xs font-medium text-white focus:outline-none focus:border-white/40"
                  >
                    {sortOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => setSongSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  title={songSortDir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}
                  aria-label={songSortDir === 'asc' ? 'Inverter para decrescente' : 'Inverter para crescente'}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/12 border border-white/[0.08] text-xs font-medium text-zinc-200 whitespace-nowrap transition-colors"
                >
                  <ArrowDownUp className="w-3.5 h-3.5" />
                  <span>{songSortDir === 'asc' ? 'A–Z' : 'Z–A'}</span>
                </button>
              </div>
            </div>

            {filteredSongs.length === 0 ? (
              <EmptyState
                icon={<Music2 className="w-6 h-6" />}
                title="Nenhuma música com esses filtros"
                text="Altere o formato selecionado ou desmarque 'Só curtidas' para ver todas as faixas."
              />
            ) : (
              trackTable(filteredSongs, {
                showAlbumCol: true,
                showPlays: songSortKey === 'plays',
              })
            )}
          </section>
        );
      }
      case 'artists':
        return (
          <section>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white mb-5">
              Artistas ({artists.length})
            </h2>
            {groupGrid(artists, 'artist')}
          </section>
        );
      case 'albums':
        return (
          <section>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white mb-5">
              Álbuns ({albums.length})
            </h2>
            {groupGrid(albums, 'album')}
          </section>
        );
      case 'genres':
        return (
          <section>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white mb-5">
              Gêneros ({genres.length})
            </h2>
            {groupGrid(genres, 'genre')}
          </section>
        );
      case 'playlists':
        return renderPlaylists();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de músicas"
      className="fixed inset-0 z-[70] flex flex-col bg-black text-zinc-100"
    >
      {/* Main 2-column Spotify Desktop Shell */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-2 p-2 pb-0">
        {/* Left Spotify Sidebar */}
        <aside
          aria-label="Navegação da biblioteca de músicas"
          className="hidden md:flex md:w-64 shrink-0 flex-col gap-2 min-h-0"
        >
          {/* Top Nav Card */}
          <div className="rounded-xl bg-[#121212] p-3">
            <button
              type="button"
              onClick={() => {
                setView('home');
                setDetail(null);
                setQuery('');
              }}
              className="flex items-center gap-2.5 px-2 pb-3 mb-1 border-b border-white/[0.07] w-full text-left"
            >
              <span className="w-8 h-8 rounded-full bg-[#1DB954] text-black flex items-center justify-center shadow-md">
                <Music2 className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span className="text-sm font-extrabold tracking-tight text-white">
                LocalDrive <span className="text-[#1DB954]">MUSIC</span>
              </span>
            </button>

            <ul className="flex flex-col gap-0.5 mt-1">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = view === item.id && !detail && !query.trim();
                const count =
                  item.id === 'songs'
                    ? songs.length
                    : item.id === 'artists'
                      ? artists.length
                      : item.id === 'albums'
                        ? albums.length
                        : item.id === 'genres'
                          ? genres.length
                          : item.id === 'playlists'
                            ? musicState.playlists.length
                            : null;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setView(item.id);
                        setDetail(null);
                        setQuery('');
                      }}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-bold transition-colors ${
                        active
                          ? 'bg-white/10 text-white'
                          : 'text-zinc-400 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${active ? 'text-[#1DB954]' : ''}`}
                      />
                      <span className="flex-1 text-left truncate">
                        {item.label}
                      </span>
                      {count !== null && count > 0 && (
                        <span className="text-[11px] font-medium tabular-nums text-zinc-500">
                          {count}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Bottom "Sua Biblioteca" Card */}
          <div className="rounded-xl bg-[#121212] flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
              <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-400">
                <Library className="w-4 h-4" /> Sua Biblioteca
              </span>
              <div className="flex items-center gap-1">
                {playerState.queue.length > 0 && (
                  <button
                    type="button"
                    title="Salvar fila atual como playlist"
                    aria-label="Salvar fila atual como playlist"
                    onClick={() => {
                      const name = window.prompt(
                        'Nome da playlist',
                        'Minha playlist'
                      );
                      if (name) {
                        void musicControls.createPlaylist(
                          name,
                          playerState.queue.map((e) => e.path)
                        );
                      }
                    }}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  title="Importar playlist .m3u"
                  aria-label="Importar playlist .m3u"
                  onClick={() => importRef.current?.click()}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
                >
                  <FileUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 flex flex-col gap-0.5">
              {likedPlaylist && (
                <button
                  type="button"
                  onClick={() =>
                    openList(
                      'Músicas Curtidas',
                      likedPlaylist.description,
                      likedPlaylist.tracks,
                      { isLiked: true }
                    )
                  }
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/[0.07] text-left transition-colors"
                >
                  <span className="w-10 h-10 shrink-0 rounded-md flex items-center justify-center bg-gradient-to-br from-indigo-700 via-purple-600 to-teal-300">
                    <Heart className="w-4 h-4 text-white fill-current" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">
                      Músicas Curtidas
                    </span>
                    <span className="block truncate text-xs text-zinc-400">
                      Playlist · {likedPlaylist.tracks.length}
                    </span>
                  </span>
                </button>
              )}

              {mostPlayedPlaylist && mostPlayedPlaylist.tracks.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    openList(
                      mostPlayedPlaylist.name,
                      mostPlayedPlaylist.description,
                      mostPlayedPlaylist.tracks,
                      { accentHue: 145 }
                    )
                  }
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/[0.07] text-left transition-colors"
                >
                  <Cover
                    src={
                      mostPlayedPlaylist.tracks.find((t) => t.cover)?.cover ??
                      null
                    }
                    label="Mais ouvidas"
                    hueOverride={145}
                    icon={<Sparkles className="w-4 h-4 text-white" />}
                    className="w-10 h-10 shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">
                      Mais ouvidas
                    </span>
                    <span className="block truncate text-xs text-zinc-400">
                      Mix · {mostPlayedPlaylist.tracks.length}
                    </span>
                  </span>
                </button>
              )}

              {musicState.playlists.map((pl) => {
                const plTracks = pl.trackPaths
                  .map((p) => trackByPath.get(p))
                  .filter((t): t is LibraryTrack => Boolean(t));
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() =>
                      openList(pl.name, 'Playlist salva', plTracks, {
                        playlist: pl,
                      })
                    }
                    className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/[0.07] text-left transition-colors"
                  >
                    <Cover
                      src={plTracks.find((t) => t.cover)?.cover ?? null}
                      label={pl.name}
                      className="w-10 h-10 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-white">
                        {pl.name}
                      </span>
                      <span className="block truncate text-xs text-zinc-400">
                        Playlist · {plTracks.length}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Right Main Content Panel */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col rounded-xl bg-[#121212] overflow-hidden">
          {/* Top Bar */}
          <header className="relative z-30 shrink-0 flex flex-col bg-[#121212]/90 backdrop-blur-md border-b border-white/[0.06]">
            <div className="flex items-center gap-3 px-4 sm:px-6 h-14">
              <div className="flex md:hidden items-center gap-2 shrink-0">
                <span className="w-7 h-7 rounded-full bg-[#1DB954] text-black flex items-center justify-center">
                  <Music2 className="w-4 h-4 stroke-[2.5]" />
                </span>
              </div>

              {/* Search pill */}
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setDetail(null);
                  }}
                  placeholder="O que você quer ouvir?"
                  aria-label="Buscar na biblioteca"
                  className="w-full h-9 pl-10 pr-4 rounded-full bg-[#242424] border border-transparent hover:border-white/15 focus:border-white focus:outline-none text-sm text-white placeholder:text-zinc-400"
                />
              </div>

              {library.scanning && (
                <span
                  className="hidden lg:inline-flex items-center gap-1.5 text-xs text-zinc-400 whitespace-nowrap"
                  aria-live="polite"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1DB954]" />
                  Lendo tags {library.scanned}/{library.total}
                </span>
              )}

              {(onSelectPinnedFolder || onPickDriveFolder) && (
                <div className="ml-auto flex items-center gap-2 shrink-0">
                  <MediaFolderPicker
                    kind="music"
                    pinnedFolderPath={pinnedFolderPath}
                    dedicatedFolderName={dedicatedFolderName}
                    driveFolderName={driveFolderName}
                    driveLoading={driveLoading}
                    folderOptions={folderOptions}
                    totalMediaCount={totalHdAudioCount ?? entries.length}
                    rootName={rootName}
                    onSelectSubfolder={onSelectPinnedFolder ?? (() => {})}
                    onPickDedicatedOsFolder={onPickDedicatedOsFolder}
                    onClearDedicatedOsFolder={onClearDedicatedOsFolder}
                    onPickDriveFolder={onPickDriveFolder}
                    onClearDriveFolder={onClearDriveFolder}
                    onRefreshDriveFolder={onRefreshDriveFolder}
                    accent="spotify"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar biblioteca"
                className={`${onSelectPinnedFolder || onPickDriveFolder ? '' : 'ml-auto'} w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mobile horizontal nav */}
            <nav
              aria-label="Seções da biblioteca (compacto)"
              className="flex md:hidden items-center gap-1.5 px-3 pb-2.5 overflow-x-auto no-scrollbar"
            >
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = view === item.id && !detail && !query.trim();
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      setDetail(null);
                      setQuery('');
                    }}
                    className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-bold transition-colors ${
                      active
                        ? 'bg-[#1DB954] text-black'
                        : 'bg-white/10 text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </header>

          {/* Main scrollable view */}
          <main
            ref={mainRef}
            tabIndex={-1}
            className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 pb-10"
            style={
              !detail && view === 'home' && !query.trim()
                ? {
                    background:
                      'linear-gradient(180deg, rgba(29,185,84,0.16) 0%, rgba(18,18,18,1) 240px)',
                  }
                : undefined
            }
          >
            {entries.length === 0 ? (
              <EmptyState
                icon={
                  driveFolderName ? (
                    <Cloud className="w-7 h-7 text-[#1DB954]" />
                  ) : (
                    <Music2 className="w-7 h-7 text-[#1DB954]" />
                  )
                }
                title={
                  driveFolderName
                    ? driveLoading
                      ? `Carregando músicas de "${driveFolderName}"...`
                      : `Nenhuma música em "${driveFolderName}"`
                    : 'Nenhuma música na pasta conectada'
                }
                text={
                  driveFolderName
                    ? 'Escolha outra pasta do Google Drive ou conecte uma pasta do seu computador.'
                    : 'Conecte uma pasta do PC ou associe uma pasta do Google Drive com arquivos MP3, FLAC, M4A, OGG, Opus ou WAV.'
                }
                actions={
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    {onPickDriveFolder && (
                      <button
                        type="button"
                        onClick={onPickDriveFolder}
                        className="h-9 px-4 rounded-full bg-[#1DB954] hover:bg-[#19a349] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Cloud className="w-4 h-4" />
                        <span>Associar pasta do Google Drive</span>
                      </button>
                    )}
                    {onPickDedicatedOsFolder && (
                      <button
                        type="button"
                        onClick={onPickDedicatedOsFolder}
                        className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Music2 className="w-4 h-4 text-[#1DB954]" />
                        <span>Escolher pasta no PC</span>
                      </button>
                    )}
                  </div>
                }
              />
            ) : (
              renderView()
            )}
          </main>
        </div>
      </div>

      {/* Full Spotify Bottom Playback Bar (100% isolated inside MusicLibrary) */}
      {playerState.activeTrack && (
        <SpotifyNowPlayingBar
          playerState={playerState}
          playerControls={playerControls}
          palette={activePalette}
          cover={activeCoverUrl}
          title={activeTrackTitle}
          artist={activeLibTrack?.artist || ''}
          liked={likedPaths.has(playerState.activeTrack.path)}
          onToggleLike={() => toggleLikeTrack(playerState.activeTrack!.path)}
          onOpenNowPlaying={() => setSpotifyNowPlayingOpen(true)}
        />
      )}

      {/* Isolated Spotify Full-Screen Now Playing Overlay */}
      {spotifyNowPlayingOpen && playerState.activeTrack && (
        <SpotifyFullscreenNowPlaying
          playerState={playerState}
          playerControls={playerControls}
          palette={activePalette}
          track={activeLibTrack}
          trackByPath={trackByPath}
          liked={likedPaths.has(playerState.activeTrack.path)}
          onToggleLike={() => toggleLikeTrack(playerState.activeTrack!.path)}
          onClose={() => setSpotifyNowPlayingOpen(false)}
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

function SpotifyFullscreenNowPlaying({
  playerState,
  playerControls,
  palette,
  track,
  trackByPath,
  liked,
  onToggleLike,
  onClose,
}: {
  playerState: IsolatedSpotifyState;
  playerControls: IsolatedSpotifyControls;
  palette: CoverPalette;
  track: LibraryTrack | null;
  trackByPath: Map<string, LibraryTrack>;
  liked: boolean;
  onToggleLike: () => void;
  onClose: () => void;
}) {
  const [visStyle, setVisStyle] = useState<VisualizerStyle>(loadVisualizerStyle);
  const active = playerState.activeTrack!;
  const title = track?.title || active.name;
  const artist = track?.artist || 'LocalDrive Music';
  const album = track?.album || '';
  const cover = track?.cover ?? null;
  const [ar, ag, ab] = palette.accentRgb;
  const pct =
    playerState.duration > 0
      ? Math.min(100, Math.max(0, (playerState.currentTime / playerState.duration) * 100))
      : 0;

  const cycleCrossfade = () => {
    const idx = CROSSFADE_STEPS.indexOf(
      playerState.crossfadeSec as (typeof CROSSFADE_STEPS)[number]
    );
    const next = CROSSFADE_STEPS[(idx + 1) % CROSSFADE_STEPS.length];
    playerControls.setCrossfadeSec(next);
  };

  const changeVis = (next: VisualizerStyle) => {
    setVisStyle(next);
    saveVisualizerStyle(next);
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex flex-col text-white overflow-hidden transition-[background] duration-500"
      style={{
        background: `radial-gradient(circle at 24% 20%, rgba(${ar}, ${ag}, ${ab}, 0.34) 0%, transparent 48%), linear-gradient(160deg, ${palette.primary} 0%, ${palette.secondary} 52%, #06080b 100%)`,
      }}
    >
      {cover && (
        <img
          src={cover}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
        />
      )}

      <header className="relative shrink-0 flex items-center justify-between gap-3 px-5 sm:px-8 h-16">
        <span className="text-xs font-semibold text-white/80 truncate">
          Tocando agora · {album || 'LocalDrive Music'}
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={cycleCrossfade}
            title="Crossfade suave entre músicas"
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors ${
              playerState.crossfadeSec > 0
                ? 'bg-white/20 border-white/35 text-white'
                : 'bg-black/30 border-white/15 text-zinc-200 hover:bg-white/15'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              Crossfade {playerState.crossfadeSec > 0 ? `${playerState.crossfadeSec}s` : 'Off'}
            </span>
          </button>

          <div
            role="group"
            aria-label="Estilo do visualizador"
            className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-black/35 border border-white/15"
          >
            {(
              [
                ['bars', 'Barras', AudioLines],
                ['wave', 'Ondas', Activity],
                ['off', 'Off', null],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => changeVis(id)}
                aria-pressed={visStyle === id}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  visStyle === id
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5" />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Minimizar tela cheia"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="relative flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-6 px-5 sm:px-10 pb-8 overflow-y-auto">
        {/* Left: Big Artwork + Live Audio Visualizer + Controls */}
        <div className="lg:col-span-7 flex flex-col items-center justify-center max-w-xl mx-auto w-full">
          <div
            className="rounded-2xl overflow-hidden transition-shadow duration-500"
            style={{
              boxShadow: `0 28px 75px -12px rgba(0,0,0,0.75), 0 0 65px -14px rgba(${ar}, ${ag}, ${ab}, 0.5)`,
            }}
          >
            <Cover
              src={cover}
              label={title}
              className="w-56 h-56 sm:w-76 sm:h-76 rounded-none"
            />
          </div>

          {visStyle !== 'off' && (
            <div className="mt-5 w-full px-1">
              <AudioVisualizerCanvas
                isPlaying={playerState.isPlaying}
                styleMode={visStyle}
                accentRgb={palette.accentRgb}
                getFrequencyBins={playerControls.getFrequencyBins}
                getTimeDomainBins={playerControls.getTimeDomainBins}
                height={52}
              />
            </div>
          )}

          <div className="mt-5 w-full flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-2xl sm:text-3xl font-black text-white">
                {title}
              </h2>
              <p className="mt-1 truncate text-sm text-zinc-200/85">
                {[artist, album].filter(Boolean).join(' · ')}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleLike}
              aria-pressed={liked}
              aria-label={liked ? 'Remover das curtidas' : 'Curtir música'}
              className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              style={{ color: liked ? palette.accent : 'rgba(255,255,255,0.75)' }}
            >
              <Heart className={`w-5 h-5 ${liked ? 'fill-current' : ''}`} />
            </button>
          </div>

          <div className="mt-4 w-full flex items-center gap-3">
            <span className="w-11 text-right text-xs tabular-nums text-zinc-200/85">
              {formatPlayerTime(playerState.currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, playerState.duration || 1)}
              step={0.5}
              value={Math.min(playerState.currentTime, playerState.duration || 1)}
              onChange={(e) => playerControls.seekTo(Number(e.target.value))}
              aria-label="Progresso da música"
              className="flex-1 h-1.5 cursor-pointer"
              style={{
                accentColor: palette.accent,
                background: `linear-gradient(to right, ${palette.accent} ${pct}%, rgba(255,255,255,0.25) ${pct}%)`,
              }}
            />
            <span className="w-11 text-xs tabular-nums text-zinc-200/85">
              {formatPlayerTime(playerState.duration)}
            </span>
          </div>

          <div className="mt-5 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={playerControls.toggleShuffle}
              aria-pressed={playerState.shuffle}
              aria-label="Aleatório"
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              style={{ color: playerState.shuffle ? palette.accent : 'rgba(255,255,255,0.8)' }}
            >
              <Shuffle className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={playerControls.playPrev}
              aria-label="Anterior"
              className="w-11 h-11 rounded-full flex items-center justify-center text-white hover:bg-white/10 transition-colors"
            >
              <SkipBack className="w-6 h-6 fill-current" />
            </button>
            <button
              type="button"
              onClick={playerControls.togglePlay}
              aria-label={playerState.isPlaying ? 'Pausar' : 'Tocar'}
              className="w-14 h-14 rounded-full bg-white hover:scale-105 text-black shadow-xl flex items-center justify-center transition-transform"
            >
              {playerState.isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={playerControls.playNext}
              aria-label="Próxima"
              className="w-11 h-11 rounded-full flex items-center justify-center text-white hover:bg-white/10 transition-colors"
            >
              <SkipForward className="w-6 h-6 fill-current" />
            </button>
            <button
              type="button"
              onClick={playerControls.toggleLoopTrack}
              aria-pressed={playerState.loopTrack}
              aria-label="Repetir"
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
              style={{ color: playerState.loopTrack ? palette.accent : 'rgba(255,255,255,0.8)' }}
            >
              <Repeat className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Right: Isolated Spotify Queue */}
        <aside className="lg:col-span-5 flex flex-col min-h-0 rounded-2xl bg-black/35 backdrop-blur-md border border-white/12 p-4 max-h-[65vh] lg:max-h-full">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold text-zinc-300 tabular-nums">
              Fila de reprodução ({playerState.queue.length})
            </h3>
            {playerState.crossfadeSec > 0 && (
              <span className="text-[11px] text-zinc-400 tabular-nums">
                Transição suave · {playerState.crossfadeSec}s
              </span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto flex flex-col gap-1">
            {playerState.queue.map((entry, idx) => {
              const meta = trackByPath.get(entry.path);
              const isCurr = entry.path === active.path;
              return (
                <button
                  key={`${entry.path}:${idx}`}
                  type="button"
                  onClick={() => playerControls.playTrack(entry, playerState.queue)}
                  className={`flex items-center gap-3 p-2 rounded-lg text-left transition-colors ${
                    isCurr ? 'bg-white/15' : 'hover:bg-white/10'
                  }`}
                >
                  <Cover
                    src={meta?.cover ?? null}
                    label={meta?.title || entry.name}
                    className="w-10 h-10 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className="block truncate text-sm font-semibold"
                      style={{ color: isCurr ? palette.accent : '#ffffff' }}
                    >
                      {meta?.title || entry.name}
                    </span>
                    <span className="block truncate text-xs text-zinc-400">
                      {meta?.artist || ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}

function SpotifyNowPlayingBar({
  playerState,
  playerControls,
  palette,
  cover,
  title,
  artist,
  liked,
  onToggleLike,
  onOpenNowPlaying,
}: {
  playerState: IsolatedSpotifyState;
  playerControls: IsolatedSpotifyControls;
  palette: CoverPalette;
  cover: string | null;
  title: string;
  artist: string;
  liked: boolean;
  onToggleLike: () => void;
  onOpenNowPlaying?: () => void;
}) {
  const pct =
    playerState.duration > 0
      ? Math.min(100, Math.max(0, (playerState.currentTime / playerState.duration) * 100))
      : 0;
  const [ar, ag, ab] = palette.accentRgb;

  const cycleCrossfade = () => {
    const idx = CROSSFADE_STEPS.indexOf(
      playerState.crossfadeSec as (typeof CROSSFADE_STEPS)[number]
    );
    const next = CROSSFADE_STEPS[(idx + 1) % CROSSFADE_STEPS.length];
    playerControls.setCrossfadeSec(next);
  };

  return (
    <footer
      className="shrink-0 border-t px-3 sm:px-5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] transition-[background,border-color] duration-500 backdrop-blur-xl"
      style={{
        background: `linear-gradient(90deg, rgba(${ar}, ${ag}, ${ab}, 0.16) 0%, rgba(10, 12, 16, 0.94) 42%, rgba(10, 12, 16, 0.97) 100%)`,
        borderColor: `rgba(${ar}, ${ag}, ${ab}, 0.28)`,
      }}
    >
      <div className="flex items-center justify-between gap-3">
        {/* Left: Track info + Like */}
        <div className="flex items-center gap-3 min-w-0 flex-1 sm:flex-none sm:w-[30%]">
          <button
            type="button"
            onClick={onOpenNowPlaying}
            disabled={!onOpenNowPlaying}
            className="flex items-center gap-3 min-w-0 text-left group"
            aria-label="Abrir tela Tocando agora"
          >
            <Cover
              src={cover}
              label={title}
              className="w-12 h-12 shrink-0 shadow"
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-white group-hover:underline">
                {title}
              </span>
              <span className="block truncate text-xs text-zinc-400">
                {artist || 'LocalDrive Music'}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={onToggleLike}
            aria-pressed={liked}
            aria-label={liked ? 'Remover das curtidas' : 'Curtir música'}
            className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center transition-colors"
            style={{ color: liked ? palette.accent : '#a1a1aa' }}
          >
            <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Center: Transport controls + Seek bar */}
        <div className="flex flex-col items-center gap-1.5 sm:w-[40%] max-w-xl">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={playerControls.toggleShuffle}
              aria-pressed={playerState.shuffle}
              aria-label="Ordem aleatória"
              title="Ordem aleatória"
              className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center transition-colors"
              style={{ color: playerState.shuffle ? palette.accent : '#a1a1aa' }}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={playerControls.playPrev}
              aria-label="Anterior"
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-300 hover:text-white"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={playerControls.togglePlay}
              aria-label={playerState.isPlaying ? 'Pausar' : 'Tocar'}
              className="w-9 h-9 shrink-0 rounded-full bg-white hover:scale-105 text-black flex items-center justify-center transition-transform"
            >
              {playerState.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={playerControls.playNext}
              aria-label="Próxima"
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-300 hover:text-white"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={playerControls.toggleLoopTrack}
              aria-pressed={playerState.loopTrack}
              aria-label="Repetir faixa"
              title="Repetir faixa"
              className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center transition-colors"
              style={{ color: playerState.loopTrack ? palette.accent : '#a1a1aa' }}
            >
              <Repeat className="w-4 h-4" />
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-2 w-full">
            <span className="w-10 text-right text-[11px] tabular-nums text-zinc-400">
              {formatPlayerTime(playerState.currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, playerState.duration || 1)}
              step={0.5}
              value={Math.min(playerState.currentTime, playerState.duration || 1)}
              onChange={(e) => playerControls.seekTo(Number(e.target.value))}
              aria-label="Progresso da música"
              className="flex-1 h-1 cursor-pointer"
              style={{
                accentColor: palette.accent,
                background: `linear-gradient(to right, ${palette.accent} ${pct}%, rgba(255,255,255,0.2) ${pct}%)`,
              }}
            />
            <span className="w-10 text-[11px] tabular-nums text-zinc-400">
              {formatPlayerTime(playerState.duration)}
            </span>
          </div>
        </div>

        {/* Right: Crossfade + Volume + Fullscreen */}
        <div className="hidden sm:flex items-center justify-end gap-2 w-[30%]">
          <button
            type="button"
            onClick={cycleCrossfade}
            title="Alternar Crossfade suave entre músicas (0–8s)"
            className={`hidden lg:inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium tabular-nums whitespace-nowrap border transition-colors ${
              playerState.crossfadeSec > 0
                ? 'bg-white/15 border-white/25 text-white'
                : 'border-white/10 text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{playerState.crossfadeSec > 0 ? `${playerState.crossfadeSec}s` : 'CF'}</span>
          </button>

          <button
            type="button"
            onClick={playerControls.toggleMute}
            aria-label={playerState.muted ? 'Ativar som' : 'Silenciar'}
            className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white"
          >
            {playerState.muted || playerState.volume === 0 ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={playerState.muted ? 0 : playerState.volume}
            onChange={(e) => playerControls.setVolume(Number(e.target.value))}
            aria-label="Volume"
            className="w-24 h-1 cursor-pointer"
            style={{ accentColor: palette.accent }}
          />
          {onOpenNowPlaying && (
            <button
              type="button"
              onClick={onOpenNowPlaying}
              aria-label="Tela cheia com visualizador"
              title="Tela cheia com visualizador"
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </footer>
  );
}

function IconAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-40 transition-colors"
    >
      {children}
    </button>
  );
}

function EmptyState({
  icon,
  title,
  text,
  actions,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  actions?: ReactNode;
}) {
  return (
    <div className="max-w-md mx-auto py-20 text-center">
      <div className="w-14 h-14 mx-auto rounded-2xl bg-white/10 text-zinc-300 flex items-center justify-center">
        {icon}
      </div>
      <p className="mt-4 text-base font-bold text-white">{title}</p>
      <p className="mt-1.5 text-sm text-zinc-400">{text}</p>
      {actions}
    </div>
  );
}

function TrackMenu({
  items,
  onClose,
}: {
  items: { label: string; icon: ReactNode; run: () => void }[];
  onClose: () => void;
}) {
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
        const buttons = [
          ...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? []),
        ];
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
      className="absolute right-2 top-full z-30 mt-1 w-64 py-1.5 rounded-lg border border-white/15 bg-[#282828] shadow-2xl shadow-black/70"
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
          className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/10 focus:bg-white/10 focus:outline-none"
        >
          <span className="text-zinc-400">{item.icon}</span>
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
