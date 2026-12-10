/**
 * Music library model: turns audio files (plus whatever tags could be read)
 * into artists, albums and genres, searches them, and builds automatic
 * playlists from play history. Pure functions so they can be unit tested.
 */

export interface LibraryTrackTags {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: string;
  track?: string;
  durationSec?: number;
  /** Small JPEG data URL (album art thumbnail) when the file has a cover. */
  cover?: string | null;
  replayGainDb?: number | null;
}

export interface LibraryTrack {
  path: string;
  name: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: string;
  trackNo: number;
  durationSec: number;
  cover: string | null;
  lastModified: number;
  size: number;
  /** Where title/artist/album came from. */
  source: 'tags' | 'path';
}

export interface LibraryGroup {
  key: string;
  name: string;
  subtitle: string;
  cover: string | null;
  tracks: LibraryTrack[];
}

export const UNKNOWN_ARTIST = 'Artista desconhecido';
export const UNKNOWN_ALBUM = 'Sem álbum';
export const UNKNOWN_GENRE = 'Sem gênero';

// ID3v1 genre list (numeric references such as "(17)" or "17" in TCON).
const ID3V1_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial',
  'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk',
  'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise',
  'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic',
  'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta',
  'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes',
  'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
];

export function normalizeGenre(raw: string | undefined | null): string {
  if (!raw) return '';
  let g = raw.replace(/\0/g, ' ').trim();
  const numeric = /^\(?(\d{1,3})\)?(.*)$/.exec(g);
  if (numeric) {
    const rest = numeric[2].trim();
    g = rest || ID3V1_GENRES[Number(numeric[1])] || '';
  }
  if (g === 'RX') return 'Remix';
  if (g === 'CR') return 'Cover';
  // "Rock; Pop" or "Rock/Pop" → first genre keeps grouping useful.
  return g.split(/\s*[;|]\s*/)[0].trim();
}

export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Parses "3", "03/12" → 3; returns 0 when absent. */
export function parseTrackNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Guesses title/artist/album from the file path when tags are missing:
 * "Artista/Álbum/03 - Título.mp3", "Artista - Título.mp3", "03. Título.flac".
 */
export function guessTagsFromPath(path: string): {
  title: string;
  artist: string;
  album: string;
  trackNo: number;
} {
  const segs = path.split('/').filter(Boolean);
  const file = segs[segs.length - 1] ?? path;
  let base = file.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  let trackNo = 0;
  const num = /^(\d{1,3})\s*[-.)_ ]\s*(.+)$/.exec(base);
  if (num && !/^\d{4}$/.test(num[1])) {
    trackNo = Number(num[1]);
    base = num[2].trim();
  }
  let artist = '';
  let title = base;
  const dash = base.split(/\s+[-–—]\s+/);
  if (dash.length >= 2) {
    artist = dash[0].trim();
    title = dash.slice(1).join(' - ').trim();
  }
  const parent = segs.length >= 2 ? segs[segs.length - 2] : '';
  const grand = segs.length >= 3 ? segs[segs.length - 3] : '';
  if (!artist && grand) artist = grand;
  return {
    title: title || file,
    artist,
    album: parent,
    trackNo,
  };
}

export function buildLibraryTrack(
  entry: { path: string; name: string; lastModified: number; size: number },
  tags?: LibraryTrackTags | null
): LibraryTrack {
  const guess = guessTagsFromPath(entry.path);
  const hasTags = Boolean(tags && (tags.title || tags.artist || tags.album));
  return {
    path: entry.path,
    name: entry.name,
    title: tags?.title?.trim() || guess.title,
    artist: tags?.artist?.trim() || guess.artist || UNKNOWN_ARTIST,
    album: tags?.album?.trim() || guess.album || UNKNOWN_ALBUM,
    genre: normalizeGenre(tags?.genre) || UNKNOWN_GENRE,
    year: (tags?.year ?? '').slice(0, 4),
    trackNo: parseTrackNumber(tags?.track) || guess.trackNo,
    durationSec: tags?.durationSec ?? 0,
    cover: tags?.cover ?? null,
    lastModified: entry.lastModified,
    size: entry.size,
    source: hasTags ? 'tags' : 'path',
  };
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export function sortAlbumTracks(tracks: LibraryTrack[]): LibraryTrack[] {
  return [...tracks].sort(
    (a, b) =>
      (a.trackNo || 9999) - (b.trackNo || 9999) || collator.compare(a.name, b.name)
  );
}

function sortGroups(groups: LibraryGroup[], unknownName: string): LibraryGroup[] {
  return groups.sort((a, b) => {
    if (a.name === unknownName) return 1;
    if (b.name === unknownName) return -1;
    return collator.compare(a.name, b.name);
  });
}

const firstCover = (tracks: LibraryTrack[]) => tracks.find((t) => t.cover)?.cover ?? null;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function groupByArtist(tracks: LibraryTrack[]): LibraryGroup[] {
  const map = new Map<string, LibraryTrack[]>();
  for (const t of tracks) {
    const key = foldText(t.artist);
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  const groups: LibraryGroup[] = [];
  for (const [key, list] of map) {
    const albums = new Set(list.map((t) => foldText(t.album)));
    const sorted = [...list].sort(
      (a, b) => collator.compare(a.album, b.album) || (a.trackNo || 9999) - (b.trackNo || 9999) || collator.compare(a.name, b.name)
    );
    groups.push({
      key: `artist:${key}`,
      name: list[0].artist,
      subtitle: `${plural(albums.size, 'álbum', 'álbuns')} · ${plural(list.length, 'música', 'músicas')}`,
      cover: firstCover(list),
      tracks: sorted,
    });
  }
  return sortGroups(groups, UNKNOWN_ARTIST);
}

export function groupByAlbum(tracks: LibraryTrack[]): LibraryGroup[] {
  const map = new Map<string, LibraryTrack[]>();
  for (const t of tracks) {
    // Same album name in different folders by different artists stays apart;
    // tracks of one folder stay together even with "feat." artist variations.
    const folder = t.path.split('/').slice(0, -1).join('/');
    const key = t.album === UNKNOWN_ALBUM ? `none:${folder}` : `${foldText(t.album)}|${folder}`;
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  const groups: LibraryGroup[] = [];
  for (const [key, list] of map) {
    const artists = new Set(list.map((t) => t.artist));
    const artist = artists.size === 1 ? list[0].artist : 'Vários artistas';
    const year = list.find((t) => t.year)?.year ?? '';
    groups.push({
      key: `album:${key}`,
      name: list[0].album,
      subtitle: [artist, year].filter(Boolean).join(' · '),
      cover: firstCover(list),
      tracks: sortAlbumTracks(list),
    });
  }
  return sortGroups(groups, UNKNOWN_ALBUM);
}

export function groupByGenre(tracks: LibraryTrack[]): LibraryGroup[] {
  const map = new Map<string, LibraryTrack[]>();
  for (const t of tracks) {
    const key = foldText(t.genre);
    const list = map.get(key);
    if (list) list.push(t);
    else map.set(key, [t]);
  }
  const groups: LibraryGroup[] = [];
  for (const [key, list] of map) {
    const artists = new Set(list.map((t) => t.artist));
    groups.push({
      key: `genre:${key}`,
      name: list[0].genre,
      subtitle: `${plural(artists.size, 'artista', 'artistas')} · ${plural(list.length, 'música', 'músicas')}`,
      cover: firstCover(list),
      tracks: [...list].sort((a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title)),
    });
  }
  return sortGroups(groups, UNKNOWN_GENRE);
}

/** Accent-insensitive search: every word must appear in title, artist, album, genre or file name. */
export function searchLibrary(tracks: LibraryTrack[], query: string): LibraryTrack[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return tracks;
  return tracks.filter((t) => {
    const hay = foldText(`${t.title} ${t.artist} ${t.album} ${t.genre} ${t.name}`);
    return words.every((w) => hay.includes(w));
  });
}

export function sortTracksByTitle(tracks: LibraryTrack[]): LibraryTrack[] {
  return [...tracks].sort((a, b) => collator.compare(a.title, b.title));
}

export type SmartPlaylistId = 'most-played' | 'recent' | 'liked' | 'forgotten' | 'never' | 'new';

export interface SmartPlaylist {
  id: SmartPlaylistId;
  name: string;
  description: string;
  tracks: LibraryTrack[];
}

export interface PlayStat {
  count: number;
  lastPlayedAt: number;
}

const DAY_MS = 86_400_000;

export function buildSmartPlaylists(
  tracks: LibraryTrack[],
  stats: Record<string, PlayStat>,
  liked: Set<string>,
  now = Date.now(),
  limit = 100
): SmartPlaylist[] {
  const played = tracks.filter((t) => (stats[t.path]?.count ?? 0) > 0);
  const mostPlayed = [...played]
    .sort((a, b) => stats[b.path].count - stats[a.path].count || stats[b.path].lastPlayedAt - stats[a.path].lastPlayedAt)
    .slice(0, limit);
  const recent = [...played]
    .sort((a, b) => stats[b.path].lastPlayedAt - stats[a.path].lastPlayedAt)
    .slice(0, limit);
  const forgotten = played
    .filter((t) => stats[t.path].count >= 2 && now - stats[t.path].lastPlayedAt > 90 * DAY_MS)
    .sort((a, b) => stats[b.path].count - stats[a.path].count)
    .slice(0, limit);
  const never = sortTracksByTitle(tracks.filter((t) => !stats[t.path])).slice(0, limit);
  const fresh = [...tracks].sort((a, b) => b.lastModified - a.lastModified).slice(0, Math.min(limit, 50));
  return [
    { id: 'most-played', name: 'Mais ouvidas', description: 'As que você mais tocou', tracks: mostPlayed },
    { id: 'recent', name: 'Tocadas recentemente', description: 'Na ordem em que você ouviu', tracks: recent },
    { id: 'liked', name: 'Curtidas', description: 'Marcadas com coração', tracks: tracks.filter((t) => liked.has(t.path)) },
    { id: 'forgotten', name: 'Esquecidas', description: 'Ouvidas antes, mas não há 3 meses', tracks: forgotten },
    { id: 'never', name: 'Nunca tocadas', description: 'Ainda sem nenhuma reprodução', tracks: never },
    { id: 'new', name: 'Adicionadas recentemente', description: 'Arquivos mais novos na pasta', tracks: fresh },
  ];
}

export function formatTotalDuration(tracks: LibraryTrack[]): string {
  const total = tracks.reduce((s, t) => s + (t.durationSec || 0), 0);
  if (total <= 0) return '';
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export interface DailyMix {
  id: string;
  title: string;
  subtitle: string;
  accentHue: number;
  cover: string | null;
  tracks: LibraryTrack[];
}

/**
 * Generates Spotify-style automatic "Daily Mixes" grouped by the richest genres
 * (or top artists when tracks have no genre tags yet).
 */
export function buildDailyMixes(
  tracks: LibraryTrack[],
  stats: Record<string, PlayStat>,
  maxMixes = 6
): DailyMix[] {
  if (tracks.length === 0) return [];
  const score = (t: LibraryTrack) =>
    (stats[t.path]?.count ?? 0) * 10 + (t.cover ? 1 : 0);

  const byGenre = groupByGenre(tracks).filter(
    (g) => g.name !== UNKNOWN_GENRE && g.tracks.length >= 2
  );

  const mixes: DailyMix[] = [];
  const sortedGenres = [...byGenre].sort(
    (a, b) => b.tracks.length - a.tracks.length
  );

  for (let i = 0; i < Math.min(maxMixes, sortedGenres.length); i++) {
    const g = sortedGenres[i];
    const ranked = [...g.tracks]
      .sort((a, b) => score(b) - score(a) || collator.compare(a.title, b.title))
      .slice(0, 40);
    const topArtists = [...new Set(ranked.map((t) => t.artist).filter((a) => a !== UNKNOWN_ARTIST))].slice(0, 3);
    mixes.push({
      id: `mix:genre:${g.key}`,
      title: `Mix de ${g.name}`,
      subtitle:
        topArtists.length > 0
          ? `${topArtists.join(', ')} e mais`
          : `${ranked.length} músicas de ${g.name}`,
      accentHue: (140 + i * 52) % 360,
      cover: g.cover,
      tracks: ranked,
    });
  }

  // Fallback to artist mixes if genres are missing
  if (mixes.length < 3) {
    const byArtist = groupByArtist(tracks)
      .filter((a) => a.name !== UNKNOWN_ARTIST && a.tracks.length >= 2)
      .sort((a, b) => b.tracks.length - a.tracks.length);

    for (let i = 0; i < byArtist.length && mixes.length < maxMixes; i++) {
      const a = byArtist[i];
      const ranked = [...a.tracks]
        .sort((x, y) => score(y) - score(x) || (x.trackNo || 9999) - (y.trackNo || 9999))
        .slice(0, 35);
      mixes.push({
        id: `mix:artist:${a.key}`,
        title: `This Is ${a.name}`,
        subtitle: `Os destaques de ${a.name} na sua biblioteca`,
        accentHue: (200 + i * 47) % 360,
        cover: a.cover,
        tracks: ranked,
      });
    }
  }

  return mixes;
}

/** Returns albums belonging to a specific artist (for Spotify-style Artist discography). */
export function getArtistAlbums(
  artistName: string,
  allAlbums: LibraryGroup[]
): LibraryGroup[] {
  const target = foldText(artistName);
  return allAlbums.filter((alb) =>
    alb.tracks.some((t) => foldText(t.artist) === target)
  );
}

/** Extracts a short audio format badge (e.g. "FLAC", "MP3", "OPUS"). */
export function getAudioFormatBadge(fileName: string): {
  label: string;
  lossless: boolean;
} {
  const ext = fileName.split('.').pop()?.toUpperCase() ?? '';
  if (!ext || ext === fileName.toUpperCase()) return { label: '', lossless: false };
  const lossless = ext === 'FLAC' || ext === 'WAV' || ext === 'ALAC' || ext === 'AIFF';
  return { label: ext, lossless };
}

/** Returns a Portuguese time-of-day greeting like Spotify's Home header. */
export function getSpotifyGreeting(hour = new Date().getHours()): string {
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export type AudioFormatFilter = 'all' | 'lossless' | 'mp3' | 'opus' | 'aac';
export type TrackSortKey = 'title' | 'artist' | 'album' | 'duration' | 'plays' | 'recent';

export function matchesAudioFormat(
  fileName: string,
  filter: AudioFormatFilter
): boolean {
  if (filter === 'all') return true;
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (filter === 'lossless') {
    return ext === 'flac' || ext === 'wav' || ext === 'alac' || ext === 'aiff';
  }
  if (filter === 'mp3') return ext === 'mp3';
  if (filter === 'opus') return ext === 'opus' || ext === 'ogg' || ext === 'oga';
  if (filter === 'aac') return ext === 'm4a' || ext === 'aac' || ext === 'mp4';
  return true;
}

export function filterAndSortTracks(
  tracks: LibraryTrack[],
  opts: {
    format: AudioFormatFilter;
    likedOnly: boolean;
    sortKey: TrackSortKey;
    sortDir: 'asc' | 'desc';
    playStats: Record<string, PlayStat>;
    likedPaths: Set<string>;
  }
): LibraryTrack[] {
  const { format, likedOnly, sortKey, sortDir, playStats, likedPaths } = opts;
  const filtered = tracks.filter((t) => {
    if (likedOnly && !likedPaths.has(t.path)) return false;
    return matchesAudioFormat(t.name, format);
  });

  const dir = sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case 'artist':
        cmp = collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title);
        break;
      case 'album':
        cmp =
          collator.compare(a.album, b.album) ||
          (a.trackNo || 9999) - (b.trackNo || 9999) ||
          collator.compare(a.title, b.title);
        break;
      case 'duration':
        cmp = (a.durationSec || 0) - (b.durationSec || 0);
        break;
      case 'plays':
        cmp = (playStats[a.path]?.count ?? 0) - (playStats[b.path]?.count ?? 0);
        break;
      case 'recent':
        cmp = (a.lastModified || 0) - (b.lastModified || 0);
        break;
      case 'title':
      default:
        cmp = collator.compare(a.title, b.title);
        break;
    }
    return cmp !== 0 ? cmp * dir : collator.compare(a.title, b.title);
  });
}

export interface MusicLibraryStats {
  totalPlays: number;
  estimatedMinutes: number;
  uniquePlayed: number;
  likedCount: number;
  losslessCount: number;
  topTracks: Array<{ track: LibraryTrack; plays: number }>;
  topArtists: Array<{ name: string; plays: number; cover: string | null; trackCount: number }>;
  recentTracks: LibraryTrack[];
}

export function computeMusicStats(
  tracks: LibraryTrack[],
  playStats: Record<string, PlayStat>,
  likedPaths: Set<string>
): MusicLibraryStats {
  let totalPlays = 0;
  let estimatedSec = 0;
  let uniquePlayed = 0;
  let likedCount = 0;
  let losslessCount = 0;

  const playedList: Array<{ track: LibraryTrack; plays: number; lastPlayedAt: number }> = [];
  const artistMap = new Map<
    string,
    { name: string; plays: number; cover: string | null; trackCount: number }
  >();

  for (const t of tracks) {
    if (likedPaths.has(t.path)) likedCount += 1;
    if (getAudioFormatBadge(t.name).lossless) losslessCount += 1;

    const stat = playStats[t.path];
    if (stat && stat.count > 0) {
      totalPlays += stat.count;
      uniquePlayed += 1;
      estimatedSec += stat.count * (t.durationSec > 0 ? t.durationSec : 210);
      playedList.push({ track: t, plays: stat.count, lastPlayedAt: stat.lastPlayedAt });

      if (t.artist && t.artist !== UNKNOWN_ARTIST) {
        const key = foldText(t.artist);
        const cur = artistMap.get(key) ?? {
          name: t.artist,
          plays: 0,
          cover: t.cover,
          trackCount: 0,
        };
        cur.plays += stat.count;
        cur.trackCount += 1;
        if (!cur.cover && t.cover) cur.cover = t.cover;
        artistMap.set(key, cur);
      }
    }
  }

  const topTracks = [...playedList]
    .sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, 5)
    .map(({ track, plays }) => ({ track, plays }));

  const topArtists = [...artistMap.values()]
    .sort((a, b) => b.plays - a.plays || collator.compare(a.name, b.name))
    .slice(0, 5);

  const recentTracks = [...playedList]
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, 6)
    .map((x) => x.track);

  return {
    totalPlays,
    estimatedMinutes: Math.round(estimatedSec / 60),
    uniquePlayed,
    likedCount,
    losslessCount,
    topTracks,
    topArtists,
    recentTracks,
  };
}

