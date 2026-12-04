import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContinueWatching,
  buildVideoCatalog,
  buildVideoItem,
  classifyVideoKind,
  cleanVideoTitle,
  extractVideoBadges,
  findNextEpisode,
  formatEpisodeCode,
  formatSeasonLabel,
  groupSeries,
  parseEpisodeInfo,
  searchVideos,
  seasonFromFolder,
  buildVideoItems,
  assignVideoFolder,
  removeVideoFolder,
  parseVideoFolderMap,
  EMPTY_VIDEO_FOLDER_MAP,
} from '../src/utils/videoLibrary';
import {
  decodeSubtitleBytes,
  matchSubtitlesForVideo,
  parseAssText,
  parseSubtitleText,
} from '../src/utils/subtitles';

const ep = (p: string) => parseEpisodeInfo(p);

describe('Episode recognition', () => {
  it('reads SxxEyy, 1x03, Episódio N, anime and season folders', () => {
    assert.deepEqual(ep('Series/Dark.S02E05.Lost.and.Found.1080p.WEB-DL.x264.mkv'), {
      series: 'Dark', season: 2, episode: 5, title: 'Lost and Found',
    });
    assert.deepEqual(ep('The Office 3x07 - Branch Wars.avi'), {
      series: 'The Office', season: 3, episode: 7, title: 'Branch Wars',
    });
    assert.deepEqual(ep('Novela/Episódio 12.mp4'), { series: 'Novela', season: 1, episode: 12, title: '' });
    assert.deepEqual(ep('[SubsPlease] Frieren - 05 (1080p) [ABCD1234].mkv'), {
      series: 'Frieren', season: 1, episode: 5, title: '',
    });
    assert.deepEqual(ep('Breaking Bad/Temporada 3/04 - Green Light.mkv'), {
      series: 'Breaking Bad', season: 3, episode: 4, title: 'Green Light',
    });
    assert.equal(ep('Show.S01E01E02.mkv')?.episodeEnd, 2);
    assert.equal(ep('Show (2019) S01E01.mkv')?.series, 'Show');
    assert.equal(ep('Filmes/Interestelar.2014.1080p.mkv'), null);
  });

  it('cleans movie titles', () => {
    assert.deepEqual(cleanVideoTitle('The.Matrix.1999.1080p.BluRay.x264-GRP.mkv'), { title: 'The Matrix', year: '1999' });
    assert.deepEqual(cleanVideoTitle('Cidade de Deus (2002) [720p].mp4'), { title: 'Cidade de Deus', year: '2002' });
    assert.deepEqual(cleanVideoTitle('Aula 03 - Introdução.mp4'), { title: 'Aula 03 - Introdução', year: '' });
  });
});

describe('Library, continue watching and next episode', () => {
  const f = (path: string, lastModified = 1) => ({ path, name: path.split('/').pop()!, lastModified, size: 1 });
  const items = [
    buildVideoItem(f('S/Show.S01E01.mkv'), { position: 1500, duration: 1600, updatedAt: 100 }, undefined),
    buildVideoItem(f('S/Show.S01E02.mkv'), undefined, undefined),
    buildVideoItem(f('S/Show.S02E01.mkv'), undefined, undefined),
    buildVideoItem(f('F/Filme.2020.mkv'), { position: 600, duration: 6000, updatedAt: 50 }, undefined),
    buildVideoItem(f('F/Visto.mkv'), undefined, 30),
  ];
  it('marks watched at 90% or when flagged', () => {
    assert.equal(items[0].watched, true);
    assert.equal(items[4].watched, true);
    assert.equal(items[3].watched, false);
    assert.ok(Math.abs(items[3].progress - 0.1) < 1e-9);
  });
  it('groups seasons and finds what is next', () => {
    const [g] = groupSeries(items);
    assert.equal(g.name, 'Show');
    assert.deepEqual(g.seasons.map((s) => [s.season, s.episodes.length]), [[1, 2], [2, 1]]);
    assert.equal(g.upNext?.path, 'S/Show.S01E02.mkv');
    assert.equal(findNextEpisode(items, 'S/Show.S01E02.mkv')?.path, 'S/Show.S02E01.mkv');
    assert.equal(findNextEpisode(items, 'S/Show.S02E01.mkv'), null);
    const cont = buildContinueWatching(items, groupSeries(items));
    assert.deepEqual(cont.map((c) => c.path), ['S/Show.S01E02.mkv', 'F/Filme.2020.mkv']);
  });
  it('searches ignoring accents', () => {
    assert.deepEqual(searchVideos(items, 'show s02').map((i) => i.path), ['S/Show.S02E01.mkv']);
    assert.deepEqual(searchVideos(items, 'filme').map((i) => i.path), ['F/Filme.2020.mkv']);
  });
});

describe('Streaming catalog: anime, series, movies & multi-season separation', () => {
  const f = (path: string, lastModified = 10) => ({
    path,
    name: path.split('/').pop()!,
    lastModified,
    size: 1000,
  });

  it('recognizes extended season folders and specials/OVAs', () => {
    assert.equal(seasonFromFolder('2ª Temporada'), 2);
    assert.equal(seasonFromFolder('Temporada 3 (2024)'), 3);
    assert.equal(seasonFromFolder('2nd Season'), 2);
    assert.equal(seasonFromFolder('Part 2'), 2);
    assert.equal(seasonFromFolder('T04'), 4);
    assert.equal(seasonFromFolder('Especiais'), 0);
    assert.equal(seasonFromFolder('OVAs'), 0);
    assert.equal(formatSeasonLabel(0), 'Especiais / OVAs');
    assert.equal(formatSeasonLabel(2), 'Temporada 2');
  });

  it('merges inline seasons of the same anime/series into one show with separated seasons', () => {
    const raw = [
      buildVideoItem(f('[SubsPlease] Jujutsu Kaisen - 01 (1080p) [1A2B3C4D].mkv', 10), undefined, undefined),
      buildVideoItem(f('[SubsPlease] Jujutsu Kaisen S2 - 03 (1080p) [5E6F7A8B].mkv', 20), undefined, undefined),
      buildVideoItem(f('Animes/Jujutsu Kaisen/Especiais/OVA 01.mkv', 25), undefined, undefined),
      buildVideoItem(f('Séries/Stranger Things/1ª Temporada/Stranger.Things.T01E01.1080p.Dual.Audio.mkv', 30), undefined, undefined),
      buildVideoItem(f('Séries/Stranger Things/2ª Temporada/02 - Trick or Treat.mkv', 35), undefined, undefined),
      buildVideoItem(f('Filmes/Interestelar.2014.2160p.4K.Dublado.mkv', 40), undefined, undefined),
      buildVideoItem(f('Animes/Your Name (2016) 1080p Legendado.mkv', 45), undefined, undefined),
    ];

    const catalog = buildVideoCatalog(raw);

    assert.equal(catalog.animes.length, 1);
    assert.equal(catalog.animes[0].name, 'Jujutsu Kaisen');
    assert.equal(catalog.animes[0].kind, 'anime');
    assert.deepEqual(
      catalog.animes[0].seasons.map((s) => s.season),
      [1, 2, 0]
    );
    assert.equal(formatEpisodeCode(catalog.animes[0].seasons[2].episodes[0].episode!), 'ESP E01');

    assert.equal(catalog.series.length, 1);
    assert.equal(catalog.series[0].name, 'Stranger Things');
    assert.equal(catalog.series[0].kind, 'series');
    assert.deepEqual(
      catalog.series[0].seasons.map((s) => s.season),
      [1, 2]
    );
    assert.equal(catalog.series[0].audio, 'Dual Áudio');

    assert.equal(catalog.movies.length, 1);
    assert.equal(catalog.movies[0].title, 'Interestelar');
    assert.equal(catalog.movies[0].quality, '4K');
    assert.equal(catalog.movies[0].audio, 'Dublado');

    assert.equal(catalog.animeMovies.length, 1);
    assert.equal(catalog.animeMovies[0].title, 'Your Name');
    assert.equal(catalog.animeMovies[0].kind, 'anime');

    assert.equal(classifyVideoKind('Attack on Titan Season 2 - 04.mkv', parseEpisodeInfo('Attack on Titan Season 2 - 04.mkv')), 'anime');
    assert.deepEqual(extractVideoBadges('Movie.2024.1080p.Dual.Audio.mkv'), {
      quality: '1080p',
      audio: 'Dual Áudio',
    });
    assert.equal(searchVideos(raw, 's02').length, 2);
  });
});

describe('Subtitles', () => {
  it('parses ASS dialogue, override tags, line breaks and commas in text', () => {
    const ass = `[Script Info]\nTitle: x\n\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\b1}Olá,{\\i1} mundo{\\i0}\\Nsegunda linha\nDialogue: 0,0:00:01.50,0:00:03.00,Top,,0,0,0,,Placa\nDialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}\nComment: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,ignorar\n`;
    const cues = parseAssText(ass);
    assert.equal(cues.length, 1);
    assert.equal(cues[0].start, 1.5);
    assert.equal(cues[0].text, 'Olá, mundo\nsegunda linha\nPlaca');
    assert.equal(parseSubtitleText(ass, 'ass').length, 1);
  });
  it('detects Windows-1252 subtitles', () => {
    const latin = new Uint8Array([0x61, 0xe7, 0xe3, 0x6f]); // "ação" in Windows-1252
    assert.deepEqual(decodeSubtitleBytes(latin), { text: 'ação', encoding: 'Windows-1252' });
    const utf8 = new TextEncoder().encode('ação');
    assert.equal(decodeSubtitleBytes(utf8).encoding, 'UTF-8');
  });
  it('matches subtitles by language, Portuguese first', () => {
    const subs = ['Filme.en.srt', 'Filme.pt-BR.srt', 'Filme.srt', 'Outro.srt', 'Filme.pt-BR.forced.ass'].map((name) => ({ name }));
    const opts = matchSubtitlesForVideo('Filme.mkv', subs);
    assert.deepEqual(opts.map((o) => o.entry.name), ['Filme.pt-BR.srt', 'Filme.pt-BR.forced.ass', 'Filme.srt', 'Filme.en.srt']);
    assert.equal(opts[0].label, 'Português (Brasil) · .srt');
    assert.equal(opts[1].label, 'Português (Brasil) (forçada) · .ass');
  });
});

import { describeUnsupportedCodec, parseFfmpegProbeLog } from '../src/services/videoPlayerEngine';

describe('Embedded tracks (ffmpeg probe log)', () => {
  const log = "Input #0, matroska,webm, from '/tmp/claude-0/-home-user-LocalDriveStudio/56ba87c6-1b3e-5787-ad07-50c426a9f67a/scratchpad/fx6/Multi.mkv':\n  Metadata:\n    ENCODER         : Lavf60.16.100\n  Duration: 00:00:20.01, start: -0.007000, bitrate: 288 kb/s\n  Chapters:\n    Chapter #0:0: start 0.000000, end 10.000000\n      Metadata:\n        title           : Abertura\n    Chapter #0:1: start 10.000000, end 20.000000\n      Metadata:\n        title           : Parte principal\n  Stream #0:0: Video: vp9 (Profile 1), gbrp(pc, gbr/unknown/unknown, progressive), 320x180, SAR 1:1 DAR 16:9, 25 fps, 25 tbr, 1k tbn\n    Metadata:\n      ENCODER         : Lavc60.31.102 libvpx-vp9\n      DURATION        : 00:00:20.000000000\n  Stream #0:1(por): Audio: opus, 48000 Hz, mono, fltp (default)\n    Metadata:\n      title           : Dublado\n      ENCODER         : Lavc60.31.102 libopus\n      DURATION        : 00:00:20.008000000\n  Stream #0:2(eng): Audio: opus, 48000 Hz, mono, fltp\n    Metadata:\n      title           : Original\n      ENCODER         : Lavc60.31.102 libopus\n      DURATION        : 00:00:20.008000000\n  Stream #0:3(por): Subtitle: subrip\n    Metadata:\n      ENCODER         : Lavc60.31.102 srt\n      DURATION        : 00:00:08.000000000\n  Stream #0:4(eng): Subtitle: ass\n    Metadata:\n      ENCODER         : Lavc60.31.102 ass\n      DURATION        : 00:00:04.000000000\nAt least one output file must be specified\n";
  it('lists audio languages, subtitles and chapters', () => {
    const r = parseFfmpegProbeLog(log.split('\n'));
    assert.ok(Math.abs((r.durationSec ?? 0) - 20.02) < 0.05);
    assert.equal(r.videoCodec, 'vp9');
    const audio = r.streams.filter((s) => s.kind === 'audio');
    assert.deepEqual(audio.map((a) => [a.index, a.language, a.title, a.isDefault]), [[0, 'por', 'Dublado', true], [1, 'eng', 'Original', false]]);
    const subs = r.streams.filter((s) => s.kind === 'subtitle');
    assert.deepEqual(subs.map((s) => [s.index, s.language, s.codec]), [[0, 'por', 'subrip'], [1, 'eng', 'ass']]);
    assert.deepEqual(r.chapters.map((c) => [c.start, c.end, c.title]), [[0, 10, 'Abertura'], [10, 20, 'Parte principal']]);
  });
  it('explains codecs browsers cannot play', () => {
    assert.match(describeUnsupportedCodec('hevc')!, /HEVC/);
    assert.equal(describeUnsupportedCodec('h264'), null);
  });
});

describe('category folders (Filmes / Séries / Animes)', () => {
  const f = (path: string) => ({ path, name: path.split('/').pop()!, lastModified: 0, size: 1 });
  const map = { movie: ['Midia/Filmes'], series: ['Midia/Series'], anime: ['Midia/Animes'] };
  const files = [
    f('Midia/Animes/Boruto/Boruto Naruto Next Generations/ep 01.mkv'),
    f('Midia/Animes/Boruto/Boruto Naruto Next Generations/ep 02.mkv'),
    f('Midia/Animes/Boruto/Two Blue Vortex/Boruto 01.mkv'),
    f('Midia/Animes/Boruto/Temporada 1/abertura.mkv'),
    f('Midia/Series/Dark/S01/Dark.S01E03.mkv'),
    f('Midia/Filmes/Harry Potter 2 (2002)/hp2.mkv'),
    f('Midia/Filmes/Matrix 1999.mkv'),
    f('Outros/[SubsPlease] Frieren - 05 (1080p).mkv'),
  ];
  const items = buildVideoItems(files, () => undefined, () => undefined, map);
  const by = (p: string) => items.find((i) => i.path.endsWith(p))!;

  it('treats each subfolder as one title and each inner folder as a season', () => {
    const a = by('Next Generations/ep 02.mkv');
    assert.equal(a.kind, 'anime');
    assert.equal(a.episode!.series, 'Boruto');
    // "Temporada 1" keeps 1; the unnamed folders follow in alphabetical order.
    assert.equal(by('Temporada 1/abertura.mkv').episode!.season, 1);
    assert.equal(a.episode!.season, 2);
    assert.equal(a.episode!.episode, 2);
    assert.equal(by('Two Blue Vortex/Boruto 01.mkv').episode!.season, 3);
    const shows = groupSeries(items).filter((g) => g.name === 'Boruto');
    assert.equal(shows.length, 1);
    assert.equal(shows[0].kind, 'anime');
    assert.deepEqual(shows[0].seasons.map((s) => s.season), [1, 2, 3]);
  });

  it('keeps movies as movies and names them after their folder', () => {
    const hp = by('hp2.mkv');
    assert.equal(hp.kind, 'movie');
    assert.equal(hp.episode, null);
    assert.equal(hp.title, 'Harry Potter 2');
    assert.equal(by('Matrix 1999.mkv').kind, 'movie');
  });

  it('series folders win over anime guessing; outside folders stay automatic', () => {
    const d = by('Dark.S01E03.mkv');
    assert.equal(d.kind, 'series');
    assert.equal(d.episode!.series, 'Dark');
    assert.equal(d.episode!.episode, 3);
    assert.equal(by('Frieren - 05 (1080p).mkv').kind, 'anime');
  });

  it('a folder belongs to only one category', () => {
    let m = assignVideoFolder(EMPTY_VIDEO_FOLDER_MAP, 'series', 'Midia/Animes');
    m = assignVideoFolder(m, 'anime', 'Midia/Animes/');
    assert.deepEqual(m, { movie: [], series: [], anime: ['Midia/Animes'] });
    assert.deepEqual(removeVideoFolder(m, 'anime', 'Midia/Animes').anime, []);
    assert.deepEqual(parseVideoFolderMap({ movie: ['/A/'], series: 'x', anime: [3] }), { movie: ['A'], series: [], anime: [] });
  });
});
