/**
 * Video library model: recognizes movies, TV series and animes automatically
 * from file names and folder structures ("Serie S01E03", "1x03", "T02E05",
 * "Episódio 3", "[SubsPlease] Frieren S2 - 05", "Temporada 2/03 - Título"),
 * separates seasons cleanly (including Specials/OVAs as season 0), extracts
 * quality/audio badges, and computes "continue watching", catalog carousels,
 * and next-episode ordering. Pure functions so they can be unit tested.
 */

export type VideoKind = 'movie' | 'series' | 'anime';

export interface EpisodeInfo {
  series: string;
  season: number;
  episode: number;
  episodeEnd?: number;
  title: string;
  /** Name of the season folder when it is not just "Temporada N" (e.g. "Two Blue Vortex"). */
  seasonName?: string;
}

export interface VideoProgress {
  position: number;
  duration: number;
  updatedAt: number;
}

export interface VideoItem {
  path: string;
  name: string;
  title: string;
  year: string;
  kind: VideoKind;
  quality: string;
  audio: string;
  episode: EpisodeInfo | null;
  /** 0..1, or 0 when never opened. */
  progress: number;
  position: number;
  duration: number;
  watched: boolean;
  lastWatchedAt: number;
  lastModified: number;
  size: number;
}

export interface SeasonGroup {
  season: number;
  /** Folder name of the season, when it has one of its own. */
  name?: string;
  episodes: VideoItem[];
  watchedCount: number;
}

export interface SeriesGroup {
  key: string;
  name: string;
  kind: 'series' | 'anime';
  year: string;
  quality: string;
  audio: string;
  seasons: SeasonGroup[];
  episodes: VideoItem[];
  watchedCount: number;
  lastWatchedAt: number;
  lastModified: number;
  /** First episode to watch next (resume one in progress, else after the last watched). */
  upNext: VideoItem | null;
}

export interface VideoCatalog {
  series: SeriesGroup[];
  animes: SeriesGroup[];
  animeMovies: VideoItem[];
  movies: VideoItem[];
  allShows: SeriesGroup[];
  continueWatching: VideoItem[];
  recent: VideoItem[];
  featured:
    | { type: 'show'; show: SeriesGroup; item: VideoItem }
    | { type: 'item'; item: VideoItem }
    | null;
}

const QUALITY_TAGS =
  /\b(2160p|1080p|720p|480p|360p|4k|uhd|hdr10?\+?|dv|web[- .]?dl|webrip|web|bluray|blu[- .]?ray|brrip|bdrip|dvdrip|hdtv|hdrip|remux|x26[45]|h\.?26[45]|hevc|avc|av1|aac(?:2\.0|5\.1)?|ac3|eac3|ddp?5\.1|dts(?:-hd)?|atmos|10bit|8bit|proper|repack|extended|unrated|dual(?:\.?audio)?|dublado|legendado|nacional|multi|subs?|subbed|dubbed|uncensored|raw)\b/gi;

const ANIME_FOLDER_RE =
  /\b(animes?|animac[aã]o\s+japonesa|donghua|ovas?|oads?|shonen|shounen|seinen|isekai|ghibli|crunchyroll|fansubs?)\b/i;

const SERIES_FOLDER_RE =
  /\b(s[eé]ries?|seriados?|tv\s*shows?|doramas?|k-?dramas?|novelas?|miniss[eé]ries?|miniseries|sitcoms?)\b/i;

const MOVIE_FOLDER_RE = /\b(filmes?|movies?|cinema|longas?)\b/i;

const GENERIC_CONTAINER_FOLDER_RE =
  /^(?:s[eé]ries?|seriados?|tv\s*shows?|animes?|filmes?|movies?|v[ií]deos?|downloads?|doramas?|cinema|media|m[ií]dia|assistir|hd|drive|root|pasta|arquivos?)$/i;

const FANSUB_GROUP_RE =
  /^\[(subsplease|erai-raws|horriblesubs|judas|ember|asw|nyaa|animetime|anidl|animestc|punch|golumpa|varyg|dkb|akihito|commie|coalgirls|doki|reinforce|beatrice-raws|yameii|toonshub|crunchyroll|hidive|funimation|anime[^\]]*)\]/i;

const ANIME_CRC32_RE = /\[[0-9a-f]{8}\]/i;

const ANIME_KEYWORD_RE =
  /\b(ova|oad|ona|ncop|nced|fansub|shippuuden|shippuden|shingeki|kimetsu|jujutsu|kaisen|frieren|chainsaw\s+man|one\s+piece|naruto|bleach|dragon\s+ball|death\s+note|hunter\s*x\s*hunter|fullmetal\s+alchemist|solo\s+leveling|spy\s*x\s*family|vinland\s+saga|mob\s+psycho|steins[;:]?\s*gate|code\s+geass|evangelion|cowboy\s+bebop|tokyo\s+ghoul|sword\s+art\s+online|blue\s+lock|haikyuu?|jojo|dandadan|oshi\s+no\s+ko|demon\s+slayer|attack\s+on\s+titan|my\s+hero\s+academia|boku\s+no\s+hero|kaguya[- ]sama|monogatari|re[: ]?zero|overlord|konosuba|mushoku\s+tensei|tensei\s+shitara|dr\.?\s*stone|black\s+clover|fairy\s+tail|boruto|gintama|berserk|akira|spirited\s+away|ghibli|ghouls?|cyberpunk\s+edgerunners|kaiju\s*no\.?\s*8|sakamoto\s+days|apothecary\s+diaries|kusuriya)\b/i;

const ROMAJI_ANIME_PARTICLE_RE =
  /\b[a-z]{3,}\s+(?:no|wa|ni|wo|ga)\s+[a-z]{3,}\b/i;

export function foldVideoText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tidy(raw: string): string {
  return raw
    .replace(
      /\[[^\]]*\]|\([^)]*(?:1080|720|2160|480|x26|h\.?26|hevc|web|rip|bluray|dual|dublado|legendado|10bit|aac|flac)[^)]*\)/gi,
      ' '
    )
    .replace(/[._]+/g, ' ')
    .replace(QUALITY_TAGS, ' ')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
    .trim();
}

/** Extracts user-friendly quality & audio badges (e.g. "4K", "1080p", "Dual Áudio", "Dublado"). */
export function extractVideoBadges(fileName: string): {
  quality: string;
  audio: string;
} {
  const text = foldVideoText(fileName);
  let quality = '';
  if (/\b(2160p|4k|uhd)\b/.test(text)) quality = '4K';
  else if (/\b1080p\b/.test(text)) quality = '1080p';
  else if (/\b720p\b/.test(text)) quality = '720p';
  else if (/\b480p\b/.test(text)) quality = '480p';

  let audio = '';
  if (/\bdual(?:[\s._-]?audio)?\b/.test(text)) audio = 'Dual Áudio';
  else if (/\b(dublado|dubbed|nacional)\b/.test(text)) audio = 'Dublado';
  else if (/\b(legendado|subbed|multi[\s._-]?subs?)\b/.test(text)) audio = 'Legendado';

  return { quality, audio };
}

/** "The.Movie.Name.2019.1080p.BluRay.x264" → { title: "The Movie Name", year: "2019" } */
export function cleanVideoTitle(fileName: string): { title: string; year: string } {
  const base = fileName.replace(/\.[^.]+$/, '');
  const yearMatch = /(?:^|[\s._(\[])((?:19|20)\d{2})(?=$|[\s._)\]])/.exec(base);
  let title = base;
  let year = '';
  if (yearMatch && yearMatch.index > 0) {
    year = yearMatch[1];
    title = base.slice(0, yearMatch.index);
  }
  title = tidy(title) || tidy(base) || base;
  return { title, year };
}

/**
 * Recognizes season folders such as:
 * - "Temporada 2", "Temp. 03", "2ª Temporada", "2a Temp"
 * - "Season 1", "Season 02 (2023)", "2nd Season", "S02", "T02"
 * - "Part 2", "Parte 2", "Cour 2"
 * - "Especiais", "Specials", "OVAs", "Extras", "Temporada 0", "S00" → 0
 */
export function seasonFromFolder(folder: string): number | null {
  const trimmed = folder.trim();
  if (!trimmed) return null;
  const folded = foldVideoText(trimmed);

  if (
    /^(?:especiais|specials?|ovas?|oads?|extras?|bonus|s0*0|temporada\s*0|season\s*0)(?:\b|[\s._\-([].*)?$/i.test(
      folded
    )
  ) {
    return 0;
  }

  let m =
    /^(?:temporada|season|temp\.?|s|t)\s*0*(\d{1,2})(?:\b|[\s._\-([].*)?$/i.exec(
      folded
    );
  if (m) return Number(m[1]);

  m = /^0*(\d{1,2})\s*(?:a|o|ª|º|st|nd|rd|th)?\s*(?:temporada|temp\.?|season)(?:\b|[\s._\-([].*)?$/i.exec(
    folded
  );
  if (m) return Number(m[1]);

  m = /^(?:part|parte|cour)\s*0*(\d{1,2})(?:\b|[\s._\-([].*)?$/i.exec(folded);
  if (m) return Number(m[1]);

  return null;
}

/**
 * Strips trailing season markers embedded inside a series/anime title or folder name
 * so "Attack on Titan Season 2", "Jujutsu Kaisen 2nd Season", "Demon Slayer S2",
 * "Naruto 3ª Temporada", and "Frieren Part 2" all group under the same show with
 * the proper season number.
 */
function stripTrailingSeasonFromSeries(raw: string): {
  series: string;
  season: number | null;
} {
  let text = raw.trim();
  if (!text) return { series: '', season: null };

  const patterns: RegExp[] = [
    /^(.*?)(?:[\s._\-–—:]+)(?:temporada|season|temp\.?)\s*0*(\d{1,2})$/i,
    /^(.*?)(?:[\s._\-–—:]+)0*(\d{1,2})\s*(?:a|o|ª|º|st|nd|rd|th)\s*(?:temporada|temp\.?|season)$/i,
    /^(.*?)(?:[\s._\-–—:]+)(?:s|t)0*(\d{1,2})$/i,
    /^(.*?)(?:[\s._\-–—:]+)(?:part|parte|cour)\s*0*(\d{1,2})$/i,
  ];

  for (const re of patterns) {
    const m = re.exec(text);
    if (m && m[1].trim().length >= 2) {
      return {
        series: m[1].trim(),
        season: Number(m[2]),
      };
    }
  }

  return { series: text, season: null };
}

function isSpecialFilename(base: string): boolean {
  return /\b(?:ova|oad|special|especial)\s*0*\d*\b/i.test(foldVideoText(base));
}

/** Recognizes series & anime episodes from the file name (and its folders). */
export function parseEpisodeInfo(path: string): EpisodeInfo | null {
  const segs = path.split('/').filter(Boolean);
  const file = segs[segs.length - 1] ?? path;
  const parent = segs.length >= 2 ? segs[segs.length - 2] : '';
  const grand = segs.length >= 3 ? segs[segs.length - 3] : '';
  const base = file.replace(/\.[^.]+$/, '');
  const folderSeason = seasonFromFolder(parent);
  const rawFolderSeries = folderSeason !== null ? grand : parent;
  const cleanedFolderSeries = stripTrailingSeasonFromSeries(
    tidy(rawFolderSeries)
  );
  const parentTitleSeason =
    folderSeason === null
      ? stripTrailingSeasonFromSeries(tidy(parent)).season
      : null;

  const hasShowParent = segs
    .slice(0, -1)
    .some((s) => ANIME_FOLDER_RE.test(foldVideoText(s)) || SERIES_FOLDER_RE.test(foldVideoText(s)));

  let series = '';
  let season: number | null = null;
  let episode: number | null = null;
  let episodeEnd: number | undefined;
  let rest = '';

  let m =
    /^(.*?)[\s._\-[(]*S(\d{1,2})[\s._-]?E(\d{1,3})(?:[-_]?E?(\d{1,3}))?(.*)$/i.exec(
      base
    );
  if (m) {
    [series, season, episode] = [m[1], Number(m[2]), Number(m[3])];
    if (m[4] && Number(m[4]) > episode) episodeEnd = Number(m[4]);
    rest = m[5];
  } else if (
    (m =
      /^(.*?)[\s._\-[(]*\bT0*(\d{1,2})[\s._-]?E(\d{1,3})(?:[-_]?E?(\d{1,3}))?\b(.*)$/i.exec(
        base
      ))
  ) {
    // Portuguese style: "Serie T01E03" / "Serie T2 E04"
    [series, season, episode] = [m[1], Number(m[2]), Number(m[3])];
    if (m[4] && Number(m[4]) > episode) episodeEnd = Number(m[4]);
    rest = m[5];
  } else if (
    (m =
      /^(.*?)[\s._\-[(]*\b(\d{1,2})x(\d{2,3})(?:[-_](\d{2,3}))?\b(.*)$/i.exec(
        base
      ))
  ) {
    [series, season, episode] = [m[1], Number(m[2]), Number(m[3])];
    if (m[4] && Number(m[4]) > episode) episodeEnd = Number(m[4]);
    rest = m[5];
  } else if (
    (m =
      /^(.*?)[\s._\-]*\b(?:epis[oó]dio|episode|ep\.?|cap[ií]tulo|cap\.?|ova|oad)[\s._#]*0*(\d{1,4})\b(.*)$/i.exec(
        base
      ))
  ) {
    [series, episode, rest] = [m[1], Number(m[2]), m[3]];
    if (isSpecialFilename(base) && folderSeason === null) {
      season = 0;
    }
  } else if (
    (m =
      /^(?:\[[^\]]*\]\s*)?(.+?)\s+-\s+0*(\d{1,4})(?:v\d)?(?=\s|$|\[|\()(.*)$/.exec(
        base
      ))
  ) {
    // Anime style: "[SubsPlease] Frieren - 05 (1080p) [ABCD1234]"
    const candidateSeries = m[1].trim();
    const candidateNum = Number(m[2]);
    // Avoid misclassifying movie titles like "Blade Runner - 2049" as episode 2049
    if (candidateNum >= 1900 && candidateNum <= 2099) {
      return null;
    }
    [series, episode, rest] = [candidateSeries, candidateNum, m[3]];
  } else if (
    (folderSeason !== null || hasShowParent) &&
    (m = /^(?:E|Ep\.?\s*)?0*(\d{1,3})(?:[\s._\-–—]+(.*))?$/i.exec(base))
  ) {
    // "Serie/Temporada 2/03 - Título.mkv" or "Animes/Frieren/05.mkv"
    const num = Number(m[1]);
    if (num >= 1900 && num <= 2099) return null;
    [episode, rest] = [num, m[2] ?? ''];
  } else {
    return null;
  }

  series = tidy(series.replace(/^\[[^\]]*\]\s*/, ''));

  // Extract inline season suffix from the series name (e.g. "Jujutsu Kaisen S2" or "Attack on Titan 2nd Season")
  const inlineSeason = stripTrailingSeasonFromSeries(series);
  if (inlineSeason.season !== null) {
    series = inlineSeason.series;
    if (season === null) season = inlineSeason.season;
  }

  const seriesYear = /\s\(?((?:19|20)\d{2})\)?$/.exec(series);
  if (seriesYear) series = series.slice(0, seriesYear.index).trim();

  if (!series || GENERIC_CONTAINER_FOLDER_RE.test(foldVideoText(series))) {
    const fromFolder = cleanedFolderSeries.series;
    series =
      fromFolder && !GENERIC_CONTAINER_FOLDER_RE.test(foldVideoText(fromFolder))
        ? fromFolder
        : 'Série sem nome';
  }

  const resolvedSeason =
    season ??
    folderSeason ??
    cleanedFolderSeries.season ??
    parentTitleSeason ??
    1;

  return {
    series,
    season: resolvedSeason,
    episode: episode!,
    ...(episodeEnd ? { episodeEnd } : {}),
    title: tidy(rest.replace(/^[\s._\-–—:]+/, '')),
  };
}

/**
 * Automatically classifies a video as 'anime', 'series', or 'movie' using
 * folder structure, fansub release tags, CRC32 markers, anime keywords, and
 * whether an episode pattern was detected.
 */
export function classifyVideoKind(
  path: string,
  episode: EpisodeInfo | null
): VideoKind {
  const segs = path.split('/').filter(Boolean);
  const fileName = segs[segs.length - 1] ?? path;
  const folderSegs = segs.slice(0, -1);
  const foldedFolders = folderSegs.map((s) => foldVideoText(s));
  const foldedFull = foldVideoText(path);

  const inAnimeFolder = foldedFolders.some((f) => ANIME_FOLDER_RE.test(f));
  const inSeriesFolder = foldedFolders.some((f) => SERIES_FOLDER_RE.test(f));
  const inMovieFolder = foldedFolders.some((f) => MOVIE_FOLDER_RE.test(f));

  const hasFansubTag = FANSUB_GROUP_RE.test(fileName);
  const hasCrc32 = ANIME_CRC32_RE.test(fileName);
  const hasAnimeKeyword = ANIME_KEYWORD_RE.test(foldedFull);
  const hasAnimeBracketDashPattern =
    /^\[[^\]]+\]\s*.+?\s+-\s+0*\d{1,4}(?:v\d)?(?=\s|$|\[|\()/i.test(
      fileName.replace(/\.[^.]+$/, '')
    );
  const hasRomajiTitle =
    Boolean(episode) &&
    ROMAJI_ANIME_PARTICLE_RE.test(foldVideoText(episode!.series));

  if (inAnimeFolder) {
    return 'anime';
  }

  if (
    hasFansubTag ||
    hasAnimeBracketDashPattern ||
    (hasCrc32 && Boolean(episode)) ||
    hasAnimeKeyword ||
    hasRomajiTitle
  ) {
    return 'anime';
  }

  if (episode) {
    return 'series';
  }

  if (inMovieFolder) {
    return 'movie';
  }

  if (inSeriesFolder) {
    // Non-episodic video inside a Series folder (e.g. a special/movie spin-off) stays movie unless episodic
    return 'movie';
  }

  return 'movie';
}

export function seriesKey(name: string): string {
  return foldVideoText(name).replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Watched when at least 90% was seen (or explicitly marked). */
export const WATCHED_RATIO = 0.9;

/**
 * Folders the user assigned to each category (paths inside the connected
 * folder, e.g. "Mídia/Animes"). Anything inside one of them always goes to
 * that category; the rest is still recognized automatically.
 */
export interface VideoFolderMap {
  movie: string[];
  series: string[];
  anime: string[];
}

export const EMPTY_VIDEO_FOLDER_MAP: VideoFolderMap = { movie: [], series: [], anime: [] };

const cleanFolder = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

/**
 * Assigns a folder to one category, removing it from the others so the same
 * folder can never feed two categories.
 */
export function assignVideoFolder(map: VideoFolderMap, kind: VideoKind, folder: string): VideoFolderMap {
  const f = cleanFolder(folder);
  const strip = (list: string[]) => list.filter((x) => cleanFolder(x).toLowerCase() !== f.toLowerCase());
  const next: VideoFolderMap = { movie: strip(map.movie), series: strip(map.series), anime: strip(map.anime) };
  next[kind] = [...next[kind], f].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return next;
}

export function removeVideoFolder(map: VideoFolderMap, kind: VideoKind, folder: string): VideoFolderMap {
  const f = cleanFolder(folder).toLowerCase();
  return { ...map, [kind]: map[kind].filter((x) => cleanFolder(x).toLowerCase() !== f) };
}

export function parseVideoFolderMap(raw: unknown): VideoFolderMap {
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && cleanFolder(x) !== '').map(cleanFolder) : [];
  if (!raw || typeof raw !== 'object') return { movie: [], series: [], anime: [] };
  const o = raw as Record<string, unknown>;
  return { movie: list(o.movie), series: list(o.series), anime: list(o.anime) };
}

/** Category folder (from the map) that contains `path`, deepest first. */
function categoryRootFor(path: string, map: VideoFolderMap | null | undefined): { kind: VideoKind; root: string } | null {
  if (!map) return null;
  const target = cleanFolder(path).toLowerCase();
  let best: { kind: VideoKind; root: string } | null = null;
  for (const kind of ['movie', 'series', 'anime'] as const) {
    for (const raw of map[kind]) {
      const folder = cleanFolder(raw);
      const low = folder.toLowerCase();
      if (!low) continue;
      if (target.startsWith(low + '/') && (!best || low.length > best.root.length)) best = { kind, root: folder };
    }
  }
  return best;
}

type VideoEntryLike = { path: string; name: string; lastModified: number; size: number };
type ItemOverride = { kind: VideoKind; episode: EpisodeInfo | null; title?: string };

/**
 * Builds the library items. Inside a category folder the structure decides,
 * not the file names:
 *   Filmes/<filme>/arquivo            → one movie per subfolder
 *   Séries|Animes/<título>/<pasta>/ep → one show per subfolder, and every
 *                                       folder inside it is a season
 *                                       (numbered by its name, e.g. "Temporada 2",
 *                                       or else by alphabetical order)
 * Videos outside the category folders are still recognized automatically.
 */
export function buildVideoItems(
  entries: VideoEntryLike[],
  progressFor: (path: string) => VideoProgress | undefined,
  watchedFor: (path: string) => number | undefined,
  folderMap?: VideoFolderMap | null
): VideoItem[] {
  const placed = new Map<string, ItemOverride>();
  if (folderMap) {
    type Pending = { entry: VideoEntryLike; kind: VideoKind; segs: string[] };
    const pending: Pending[] = [];
    for (const entry of entries) {
      const hit = categoryRootFor(entry.path, folderMap);
      if (!hit) continue;
      const segs = cleanFolder(entry.path).slice(hit.root.length + 1).split('/').filter(Boolean);
      pending.push({ entry, kind: hit.kind, segs });
    }

    // Movies: a video inside "Filmes/<pasta>/" takes the folder's name when it
    // is the only video of that folder.
    const perMovieFolder = new Map<string, number>();
    for (const p of pending) {
      if (p.kind === 'movie' && p.segs.length >= 2) {
        const k = p.entry.path.slice(0, p.entry.path.length - p.segs.slice(1).join('/').length);
        perMovieFolder.set(k, (perMovieFolder.get(k) ?? 0) + 1);
      }
    }

    // Shows: collect season folders per show to number unnamed ones by order.
    const seasonFolders = new Map<string, Set<string>>();
    const episodeFiles = new Map<string, string[]>();
    for (const p of pending) {
      if (p.kind === 'movie' || p.segs.length < 2) continue;
      const showKey = `${p.kind}|${p.segs[0]}`;
      const seasonName = p.segs.length >= 3 ? p.segs[1] : '';
      if (!seasonFolders.has(showKey)) seasonFolders.set(showKey, new Set());
      if (seasonName) seasonFolders.get(showKey)!.add(seasonName);
      const bucket = `${showKey}|${seasonName}`;
      if (!episodeFiles.has(bucket)) episodeFiles.set(bucket, []);
      episodeFiles.get(bucket)!.push(p.entry.path);
    }
    const seasonNumber = new Map<string, number>();
    for (const [showKey, names] of seasonFolders) {
      const sorted = [...names].sort((a, b) => collator.compare(a, b));
      const used = new Set<number>();
      for (const n of sorted) {
        const num = seasonFromFolder(n);
        if (num !== null) {
          seasonNumber.set(`${showKey}|${n}`, num);
          used.add(num);
        }
      }
      let next = 1;
      for (const n of sorted) {
        if (seasonNumber.has(`${showKey}|${n}`)) continue;
        while (used.has(next)) next += 1;
        seasonNumber.set(`${showKey}|${n}`, next);
        used.add(next);
      }
    }
    for (const list of episodeFiles.values()) list.sort((a, b) => collator.compare(a, b));

    for (const p of pending) {
      if (p.kind === 'movie') {
        const ownFolder = p.segs.length >= 2 ? p.entry.path.slice(0, p.entry.path.length - p.segs.slice(1).join('/').length) : '';
        const title =
          ownFolder && perMovieFolder.get(ownFolder) === 1 ? cleanVideoTitle(p.segs[0]).title : undefined;
        placed.set(p.entry.path, { kind: 'movie', episode: null, title });
        continue;
      }
      if (p.segs.length < 2) continue; // loose file right in the category folder: automatic
      const showKey = `${p.kind}|${p.segs[0]}`;
      const seasonName = p.segs.length >= 3 ? p.segs[1] : '';
      const parsed = parseEpisodeInfo(p.entry.path);
      const season = seasonName ? seasonNumber.get(`${showKey}|${seasonName}`) ?? 1 : parsed?.season ?? 1;
      const order = (episodeFiles.get(`${showKey}|${seasonName}`) ?? []).indexOf(p.entry.path) + 1;
      const episode: EpisodeInfo = {
        series: stripTrailingSeasonFromSeries(tidy(p.segs[0])).series || p.segs[0],
        season,
        episode: parsed?.episode ?? Math.max(1, order),
        ...(parsed?.episodeEnd ? { episodeEnd: parsed.episodeEnd } : {}),
        title: parsed?.title ?? '',
        ...(seasonName && seasonFromFolder(seasonName) === null ? { seasonName: tidy(seasonName) } : {}),
      };
      placed.set(p.entry.path, { kind: p.kind, episode });
    }
  }
  return entries.map((e) => buildVideoItem(e, progressFor(e.path), watchedFor(e.path), placed.get(e.path)));
}

export function buildVideoItem(
  entry: VideoEntryLike,
  progress: VideoProgress | undefined,
  watchedAt: number | undefined,
  override?: ItemOverride
): VideoItem {
  const episode = override ? override.episode : parseEpisodeInfo(entry.path);
  const clean = cleanVideoTitle(entry.name);
  if (override?.title) clean.title = override.title;
  const kind = override ? override.kind : classifyVideoKind(entry.path, episode);
  const badges = extractVideoBadges(entry.name);
  const ratio =
    progress && progress.duration > 0
      ? Math.min(1, progress.position / progress.duration)
      : 0;
  const watched = Boolean(watchedAt) || ratio >= WATCHED_RATIO;
  return {
    path: entry.path,
    name: entry.name,
    title: episode
      ? episode.title ||
        `Episódio ${episode.episode}${episode.episodeEnd ? `–${episode.episodeEnd}` : ''}`
      : clean.title,
    year: clean.year,
    kind,
    quality: badges.quality,
    audio: badges.audio,
    episode,
    progress: watched && !progress ? 1 : ratio,
    position: progress?.position ?? 0,
    duration: progress?.duration ?? 0,
    watched,
    lastWatchedAt: Math.max(progress?.updatedAt ?? 0, watchedAt ?? 0),
    lastModified: entry.lastModified,
    size: entry.size,
  };
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

const episodeOrder = (a: VideoItem, b: VideoItem) => {
  // Keep regular seasons (1, 2, 3...) before Specials/OVAs (season 0) in watching order
  const sa = a.episode!.season === 0 ? 9999 : a.episode!.season;
  const sb = b.episode!.season === 0 ? 9999 : b.episode!.season;
  return (
    sa - sb ||
    a.episode!.episode - b.episode!.episode ||
    collator.compare(a.name, b.name)
  );
};

export function groupSeries(items: VideoItem[]): SeriesGroup[] {
  const map = new Map<string, VideoItem[]>();
  for (const it of items) {
    if (!it.episode) continue;
    const key = seriesKey(it.episode.series);
    const list = map.get(key);
    if (list) list.push(it);
    else map.set(key, [it]);
  }
  const groups: SeriesGroup[] = [];
  for (const [key, list] of map) {
    const episodes = [...list].sort(episodeOrder);
    const seasonMap = new Map<number, VideoItem[]>();
    for (const ep of episodes) {
      const s = ep.episode!.season;
      const arr = seasonMap.get(s);
      if (arr) arr.push(ep);
      else seasonMap.set(s, [ep]);
    }
    const lastWatchedAt = Math.max(0, ...episodes.map((e) => e.lastWatchedAt));
    const lastModified = Math.max(0, ...episodes.map((e) => e.lastModified));
    const kind: 'series' | 'anime' = episodes.some((e) => e.kind === 'anime')
      ? 'anime'
      : 'series';
    const year = episodes.find((e) => e.year)?.year ?? '';
    const quality =
      episodes.find((e) => e.quality === '4K')?.quality ||
      episodes.find((e) => e.quality === '1080p')?.quality ||
      episodes.find((e) => e.quality)?.quality ||
      '';
    const audio = episodes.find((e) => e.audio)?.audio ?? '';

    const seasons: SeasonGroup[] = [...seasonMap.entries()]
      .sort((a, b) => {
        // Regular seasons ascending (1, 2, 3...), Specials (0) at the end
        const sa = a[0] === 0 ? 9999 : a[0];
        const sb = b[0] === 0 ? 9999 : b[0];
        return sa - sb;
      })
      .map(([season, eps]) => ({
        season,
        name: eps.find((e) => e.episode?.seasonName)?.episode?.seasonName,
        episodes: eps,
        watchedCount: eps.filter((e) => e.watched).length,
      }));

    groups.push({
      key,
      name: episodes[0].episode!.series,
      kind,
      year,
      quality,
      audio,
      seasons,
      episodes,
      watchedCount: episodes.filter((e) => e.watched).length,
      lastWatchedAt,
      lastModified,
      upNext: findUpNext(episodes),
    });
  }
  return groups.sort((a, b) => collator.compare(a.name, b.name));
}

/** Episode in progress, else the one after the most recently watched, else the first unwatched. */
export function findUpNext(sortedEpisodes: VideoItem[]): VideoItem | null {
  const inProgress = sortedEpisodes
    .filter((e) => !e.watched && e.progress > 0)
    .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt)[0];
  if (inProgress) return inProgress;
  let lastIdx = -1;
  let lastAt = 0;
  sortedEpisodes.forEach((e, i) => {
    if (e.watched && e.lastWatchedAt >= lastAt) {
      lastAt = e.lastWatchedAt;
      lastIdx = i;
    }
  });
  if (lastIdx >= 0) {
    const after = sortedEpisodes.slice(lastIdx + 1).find((e) => !e.watched);
    if (after) return after;
  }
  return sortedEpisodes.find((e) => !e.watched) ?? null;
}

/** The episode right after `path` in the same series, if any. */
export function findNextEpisode(items: VideoItem[], path: string): VideoItem | null {
  const current = items.find((i) => i.path === path);
  if (!current?.episode) return null;
  const key = seriesKey(current.episode.series);
  const eps = items
    .filter((i) => i.episode && seriesKey(i.episode.series) === key)
    .sort(episodeOrder);
  const idx = eps.findIndex((e) => e.path === path);
  return idx >= 0 ? (eps[idx + 1] ?? null) : null;
}

/** All episodes of the series `path` belongs to, in watching order. */
export function seriesEpisodesFor(items: VideoItem[], path: string): VideoItem[] {
  const current = items.find((i) => i.path === path);
  if (!current?.episode) return [];
  const key = seriesKey(current.episode.series);
  return items
    .filter((i) => i.episode && seriesKey(i.episode.series) === key)
    .sort(episodeOrder);
}

/**
 * "Continuar assistindo": videos stopped midway, plus the next episode of a
 * series/anime whose last episode was finished. Most recent first.
 */
export function buildContinueWatching(
  items: VideoItem[],
  series: SeriesGroup[],
  limit = 20
): VideoItem[] {
  const out = new Map<string, VideoItem>();
  const candidates: VideoItem[] = items.filter(
    (i) => !i.watched && i.progress > 0.01
  );
  for (const g of series) {
    if (g.upNext && g.lastWatchedAt > 0 && g.upNext.progress === 0) {
      candidates.push({ ...g.upNext, lastWatchedAt: g.lastWatchedAt });
    }
  }
  candidates.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
  for (const c of candidates) {
    // One entry per series/anime.
    const k = c.episode ? `s:${seriesKey(c.episode.series)}` : c.path;
    if (!out.has(k)) out.set(k, c);
  }
  return [...out.values()].slice(0, limit);
}

/**
 * Builds the complete streaming catalog separated automatically into:
 * Séries, Animes (episodic + anime movies), Filmes, Continuar Assistindo,
 * Recentes, and the Featured hero spotlight.
 */
export function buildVideoCatalog(items: VideoItem[]): VideoCatalog {
  const allShows = groupSeries(items);
  const series = allShows.filter((g) => g.kind === 'series');
  const animes = allShows.filter((g) => g.kind === 'anime');
  const animeMovies = items
    .filter((i) => !i.episode && i.kind === 'anime')
    .sort((a, b) => collator.compare(a.title, b.title));
  const movies = items
    .filter((i) => !i.episode && i.kind === 'movie')
    .sort((a, b) => collator.compare(a.title, b.title));
  const continueWatching = buildContinueWatching(items, allShows);
  const recent = [...items]
    .sort((a, b) => b.lastModified - a.lastModified)
    .slice(0, 24);

  const showByKey = new Map(allShows.map((g) => [g.key, g]));

  let featured: VideoCatalog['featured'] = null;
  if (continueWatching.length > 0) {
    const top = continueWatching[0];
    const show = top.episode ? showByKey.get(seriesKey(top.episode.series)) : null;
    featured = show
      ? { type: 'show', show, item: top }
      : { type: 'item', item: top };
  } else if (allShows.length > 0) {
    const newestShow = [...allShows].sort(
      (a, b) => b.lastModified - a.lastModified
    )[0];
    const cover = newestShow.upNext ?? newestShow.episodes[0];
    if (cover) {
      featured = { type: 'show', show: newestShow, item: cover };
    }
  } else if (recent.length > 0) {
    featured = { type: 'item', item: recent[0] };
  }

  return {
    series,
    animes,
    animeMovies,
    movies,
    allShows,
    continueWatching,
    recent,
    featured,
  };
}

export function searchVideos(items: VideoItem[], query: string): VideoItem[] {
  const words = foldVideoText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((i) => {
    const seasonTokens = i.episode
      ? `t${i.episode.season} s${String(i.episode.season).padStart(2, '0')} temporada ${i.episode.season}`
      : '';
    const hay = foldVideoText(
      `${i.title} ${i.name} ${i.path} ${i.episode?.series ?? ''} ${i.year} ${seasonTokens} ${i.quality} ${i.audio}`
    );
    return words.every((w) => hay.includes(w));
  });
}

export function formatEpisodeCode(ep: EpisodeInfo): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const seasonLabel = ep.season === 0 ? 'ESP' : `T${ep.season}`;
  return `${seasonLabel} E${pad(ep.episode)}${ep.episodeEnd ? `–${pad(ep.episodeEnd)}` : ''}`;
}

/** "Temporada 3 · Two Blue Vortex" when the season folder has its own name. */
export function formatSeasonGroupLabel(group: { season: number; name?: string }): string {
  return group.name ? `${formatSeasonLabel(group.season)} · ${group.name}` : formatSeasonLabel(group.season);
}

export function formatSeasonLabel(season: number): string {
  return season === 0 ? 'Especiais / OVAs' : `Temporada ${season}`;
}

export function formatVideoKindLabel(kind: VideoKind): string {
  if (kind === 'anime') return 'Anime';
  if (kind === 'series') return 'Série';
  return 'Filme';
}
