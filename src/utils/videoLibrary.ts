/**
 * Video library model: recognizes series episodes from file names
 * ("Serie S01E03", "1x03", "Episódio 3", "[Grupo] Anime - 05"), cleans movie
 * titles, groups seasons and works out "continue watching" and the next
 * episode. Pure functions so they can be unit tested.
 */

export interface EpisodeInfo {
  series: string;
  season: number;
  episode: number;
  episodeEnd?: number;
  title: string;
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

export interface SeriesGroup {
  key: string;
  name: string;
  seasons: { season: number; episodes: VideoItem[] }[];
  episodes: VideoItem[];
  watchedCount: number;
  lastWatchedAt: number;
  /** First episode to watch next (resume one in progress, else after the last watched). */
  upNext: VideoItem | null;
}

const QUALITY_TAGS =
  /\b(2160p|1080p|720p|480p|4k|uhd|hdr10?\+?|dv|web[- .]?dl|webrip|web|bluray|blu[- .]?ray|brrip|bdrip|dvdrip|hdtv|hdrip|remux|x26[45]|h\.?26[45]|hevc|avc|aac(?:2\.0|5\.1)?|ac3|eac3|ddp?5\.1|dts(?:-hd)?|atmos|10bit|8bit|proper|repack|extended|unrated|dual(?:\.?audio)?|dublado|legendado|nacional|multi|subs?)\b/gi;

export function foldVideoText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function tidy(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]|\([^)]*(?:1080|720|2160|x26|hevc|web|rip)[^)]*\)/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(QUALITY_TAGS, ' ')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
    .trim();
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

function seasonFromFolder(folder: string): number | null {
  const m = /^(?:temporada|season|temp\.?|s)\s*0*(\d{1,2})$/i.exec(folder.trim());
  return m ? Number(m[1]) : null;
}

/** Recognizes series episodes from the file name (and its folders). */
export function parseEpisodeInfo(path: string): EpisodeInfo | null {
  const segs = path.split('/').filter(Boolean);
  const file = segs[segs.length - 1] ?? path;
  const parent = segs.length >= 2 ? segs[segs.length - 2] : '';
  const grand = segs.length >= 3 ? segs[segs.length - 3] : '';
  const base = file.replace(/\.[^.]+$/, '');
  const folderSeason = seasonFromFolder(parent);
  const folderSeries = folderSeason !== null ? grand : parent;

  let series = '';
  let season: number | null = null;
  let episode: number | null = null;
  let episodeEnd: number | undefined;
  let rest = '';

  let m = /^(.*?)[\s._\-[(]*S(\d{1,2})[\s._-]?E(\d{1,3})(?:[-_]?E?(\d{1,3}))?(.*)$/i.exec(base);
  if (m) {
    [series, season, episode] = [m[1], Number(m[2]), Number(m[3])];
    if (m[4] && Number(m[4]) > episode) episodeEnd = Number(m[4]);
    rest = m[5];
  } else if ((m = /^(.*?)[\s._\-[(]*\b(\d{1,2})x(\d{2,3})\b(.*)$/i.exec(base))) {
    [series, season, episode, rest] = [m[1], Number(m[2]), Number(m[3]), m[4]];
  } else if ((m = /^(.*?)[\s._\-]*\b(?:epis[oó]dio|episode|ep\.?|cap[ií]tulo)[\s._]*0*(\d{1,4})\b(.*)$/i.exec(base))) {
    [series, episode, rest] = [m[1], Number(m[2]), m[3]];
  } else if ((m = /^(?:\[[^\]]*\]\s*)?(.+?)\s+-\s+0*(\d{1,4})(?:v\d)?(?=\s|$|\[|\()(.*)$/.exec(base))) {
    // Anime style: "[Grupo] Nome do Anime - 05 [1080p]"
    [series, episode, rest] = [m[1], Number(m[2]), m[3]];
  } else if (folderSeason !== null && (m = /^0*(\d{1,3})(?:[\s._\-]+(.*))?$/.exec(base))) {
    // "Serie/Temporada 2/03 - Título.mkv"
    [episode, rest] = [Number(m[1]), m[2] ?? ''];
  } else {
    return null;
  }

  series = tidy(series.replace(/^\[[^\]]*\]\s*/, ''));
  const seriesYear = /\s\(?((?:19|20)\d{2})\)?$/.exec(series);
  if (seriesYear) series = series.slice(0, seriesYear.index).trim();
  if (!series) series = tidy(folderSeries) || 'Série sem nome';
  return {
    series,
    season: season ?? folderSeason ?? 1,
    episode: episode!,
    ...(episodeEnd ? { episodeEnd } : {}),
    title: tidy(rest.replace(/^[\s._\-–—:]+/, '')),
  };
}

export function seriesKey(name: string): string {
  return foldVideoText(name).replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Watched when at least 90% was seen (or explicitly marked). */
export const WATCHED_RATIO = 0.9;

export function buildVideoItem(
  entry: { path: string; name: string; lastModified: number; size: number },
  progress: VideoProgress | undefined,
  watchedAt: number | undefined
): VideoItem {
  const episode = parseEpisodeInfo(entry.path);
  const clean = cleanVideoTitle(entry.name);
  const ratio = progress && progress.duration > 0 ? Math.min(1, progress.position / progress.duration) : 0;
  const watched = Boolean(watchedAt) || ratio >= WATCHED_RATIO;
  return {
    path: entry.path,
    name: entry.name,
    title: episode
      ? episode.title || `Episódio ${episode.episode}${episode.episodeEnd ? `–${episode.episodeEnd}` : ''}`
      : clean.title,
    year: episode ? '' : clean.year,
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

const episodeOrder = (a: VideoItem, b: VideoItem) =>
  (a.episode!.season - b.episode!.season) ||
  (a.episode!.episode - b.episode!.episode) ||
  collator.compare(a.name, b.name);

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
    groups.push({
      key,
      name: episodes[0].episode!.series,
      seasons: [...seasonMap.entries()].sort((a, b) => a[0] - b[0]).map(([season, eps]) => ({ season, episodes: eps })),
      episodes,
      watchedCount: episodes.filter((e) => e.watched).length,
      lastWatchedAt,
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
  const eps = items.filter((i) => i.episode && seriesKey(i.episode.series) === key).sort(episodeOrder);
  const idx = eps.findIndex((e) => e.path === path);
  return idx >= 0 ? eps[idx + 1] ?? null : null;
}

/** All episodes of the series `path` belongs to, in watching order. */
export function seriesEpisodesFor(items: VideoItem[], path: string): VideoItem[] {
  const current = items.find((i) => i.path === path);
  if (!current?.episode) return [];
  const key = seriesKey(current.episode.series);
  return items.filter((i) => i.episode && seriesKey(i.episode.series) === key).sort(episodeOrder);
}

/**
 * "Continuar assistindo": videos stopped midway, plus the next episode of a
 * series whose last episode was finished. Most recent first.
 */
export function buildContinueWatching(items: VideoItem[], series: SeriesGroup[], limit = 20): VideoItem[] {
  const out = new Map<string, VideoItem>();
  const candidates: VideoItem[] = items.filter((i) => !i.watched && i.progress > 0.01);
  for (const g of series) {
    if (g.upNext && g.lastWatchedAt > 0 && g.upNext.progress === 0) {
      candidates.push({ ...g.upNext, lastWatchedAt: g.lastWatchedAt });
    }
  }
  candidates.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
  for (const c of candidates) {
    // One entry per series.
    const k = c.episode ? `s:${seriesKey(c.episode.series)}` : c.path;
    if (!out.has(k)) out.set(k, c);
  }
  return [...out.values()].slice(0, limit);
}

export function searchVideos(items: VideoItem[], query: string): VideoItem[] {
  const words = foldVideoText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((i) => {
    const hay = foldVideoText(`${i.title} ${i.name} ${i.path} ${i.episode?.series ?? ''} ${i.year}`);
    return words.every((w) => hay.includes(w));
  });
}

export function formatEpisodeCode(ep: EpisodeInfo): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `T${ep.season} E${pad(ep.episode)}${ep.episodeEnd ? `–${pad(ep.episodeEnd)}` : ''}`;
}
