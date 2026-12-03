import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildM3u,
  findCueTrackIndex,
  joinPlaylistPath,
  parseCue,
  parseM3u,
  relativePath,
  resolvePlaylistLocations,
} from '../src/utils/playlistFormats';
import {
  buildDailyMixes,
  buildLibraryTrack,
  buildSmartPlaylists,
  getArtistAlbums,
  getAudioFormatBadge,
  getSpotifyGreeting,
  groupByAlbum,
  groupByArtist,
  groupByGenre,
  guessTagsFromPath,
  normalizeGenre,
  searchLibrary,
  UNKNOWN_ARTIST,
} from '../src/utils/musicLibrary';
import { parseReplayGainDb } from '../src/services/mp3Tags';
import { parseFlacMetadata } from '../src/services/audioLibraryTags';

const file = (path: string, lastModified = 1) => ({
  path,
  name: path.split('/').pop()!,
  lastModified,
  size: 100,
});

describe('M3U playlists', () => {
  it('parses EXTINF titles, Windows paths, file URLs and skips web streams', () => {
    const items = parseM3u(
      '\uFEFF#EXTM3U\r\n#EXTINF:215,Artista - Canção\r\nRock\\Banda\\01 Faixa.mp3\r\nfile:///C:/Musica/Ação.flac\nhttp://radio.example/stream\n\n#comment\n../outra.mp3\n'
    );
    assert.deepEqual(items, [
      { location: 'Rock/Banda/01 Faixa.mp3', title: 'Artista - Canção', durationSec: 215 },
      { location: 'C:/Musica/Ação.flac' },
      { location: '../outra.mp3' },
    ]);
  });

  it('writes paths relative to the playlist folder', () => {
    assert.equal(relativePath('Playlists', 'Rock/a.mp3'), '../Rock/a.mp3');
    assert.equal(relativePath('Rock', 'Rock/Banda/a.mp3'), 'Banda/a.mp3');
    assert.equal(relativePath('', 'a.mp3'), 'a.mp3');
    const text = buildM3u(
      [{ path: 'Rock/a.mp3', title: 'A', artist: 'X', durationSec: 61.4 }, { path: 'b.mp3' }],
      'Playlists'
    );
    assert.equal(text, '#EXTM3U\n#EXTINF:61,X - A\n../Rock/a.mp3\n../b.mp3\n');
    // Round-trip
    const back = parseM3u(text).map((i) => joinPlaylistPath('Playlists', i.location));
    assert.deepEqual(back, ['Rock/a.mp3', 'b.mp3']);
  });

  it('resolves relative, absolute and accent-variant locations against the library', () => {
    const lib = [{ path: 'Rock/Banda/01 Faixa.mp3' }, { path: 'Pop/Ação.flac' }, { path: 'x/dup.mp3' }, { path: 'y/dup.mp3' }];
    const { found, missing } = resolvePlaylistLocations(
      ['../Rock/Banda/01 Faixa.mp3', 'D:/Users/me/Music/Pop/Acao.flac', 'nao/existe.mp3', 'y/dup.mp3'],
      lib,
      'Playlists'
    );
    assert.deepEqual(found.map((f) => f.path), ['Rock/Banda/01 Faixa.mp3', 'Pop/Ação.flac', 'y/dup.mp3']);
    assert.deepEqual(missing, ['nao/existe.mp3']);
  });
});

describe('CUE sheets', () => {
  const cue = `REM GENRE Rock
PERFORMER "Banda"
TITLE "Ao Vivo"
FILE "Ao Vivo.flac" WAVE
  TRACK 01 AUDIO
    TITLE "Abertura"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Segunda"
    PERFORMER "Convidado"
    INDEX 00 03:58:00
    INDEX 01 04:00:37
  TRACK 03 AUDIO
    INDEX 01 07:30:00
`;
  it('reads album info and track start times (frames are 1/75 s)', () => {
    const sheet = parseCue(cue);
    assert.equal(sheet.title, 'Ao Vivo');
    assert.equal(sheet.performer, 'Banda');
    assert.equal(sheet.file, 'Ao Vivo.flac');
    assert.equal(sheet.tracks.length, 3);
    assert.equal(sheet.tracks[0].performer, 'Banda');
    assert.equal(sheet.tracks[1].performer, 'Convidado');
    assert.ok(Math.abs(sheet.tracks[1].startSec - (240 + 37 / 75)) < 1e-9);
    assert.equal(sheet.tracks[2].title, 'Faixa 3');
  });
  it('finds the track playing at a given time', () => {
    const { tracks } = parseCue(cue);
    assert.equal(findCueTrackIndex(tracks, 10), 0);
    assert.equal(findCueTrackIndex(tracks, 241), 1);
    assert.equal(findCueTrackIndex(tracks, 9999), 2);
    assert.equal(findCueTrackIndex([], 5), -1);
  });
});

describe('Music library', () => {
  it('guesses artist, album and track from folders and file names', () => {
    assert.deepEqual(guessTagsFromPath('Música/Banda/Disco/03 - Canção.mp3'), {
      title: 'Canção', artist: 'Banda', album: 'Disco', trackNo: 3,
    });
    assert.deepEqual(guessTagsFromPath('Downloads/Artista - Título.mp3'), {
      title: 'Título', artist: 'Artista', album: 'Downloads', trackNo: 0,
    });
    assert.equal(guessTagsFromPath('1999 - Prince.mp3').trackNo, 0);
  });

  it('normalizes ID3 genres', () => {
    assert.equal(normalizeGenre('(17)'), 'Rock');
    assert.equal(normalizeGenre('13'), 'Pop');
    assert.equal(normalizeGenre('(17)Rock pesado'), 'Rock pesado');
    assert.equal(normalizeGenre('MPB; Samba'), 'MPB');
    assert.equal(normalizeGenre(''), '');
  });

  const tracks = [
    buildLibraryTrack(file('A/Disco1/02 - Dois.mp3'), { title: 'Dois', artist: 'Ana', album: 'Disco 1', genre: 'MPB', track: '2' }),
    buildLibraryTrack(file('A/Disco1/01 - Um.mp3'), { title: 'Um', artist: 'Ana', album: 'Disco 1', genre: 'MPB', track: '1/10', cover: 'data:x' }),
    buildLibraryTrack(file('B/Solto.mp3', 5)),
    buildLibraryTrack(file('C/Coisa/Ação.mp3', 9), { title: 'Ação', artist: 'Ánibal', album: 'Coisa', genre: '(17)' }),
  ];

  it('groups by album in track order, by artist and by genre', () => {
    const albums = groupByAlbum(tracks);
    const disco = albums.find((a) => a.name === 'Disco 1')!;
    assert.deepEqual(disco.tracks.map((t) => t.title), ['Um', 'Dois']);
    assert.equal(disco.cover, 'data:x');
    assert.equal(disco.subtitle, 'Ana');
    const artists = groupByArtist(tracks);
    assert.deepEqual(artists.map((a) => a.name), ['Ana', 'Ánibal', UNKNOWN_ARTIST]);
    assert.equal(artists[0].subtitle, '1 álbum · 2 músicas');
    const genres = groupByGenre(tracks);
    assert.deepEqual(genres.map((g) => g.name), ['MPB', 'Rock', 'Sem gênero']);
  });

  it('searches ignoring accents and case, all words must match', () => {
    assert.deepEqual(searchLibrary(tracks, 'acao').map((t) => t.title), ['Ação']);
    assert.deepEqual(searchLibrary(tracks, 'ana dois').map((t) => t.title), ['Dois']);
    assert.equal(searchLibrary(tracks, '  ').length, 4);
  });

  it('builds automatic playlists from play history', () => {
    const now = 1_000 * 86_400_000;
    const stats = {
      'A/Disco1/01 - Um.mp3': { count: 5, lastPlayedAt: now - 200 * 86_400_000 },
      'A/Disco1/02 - Dois.mp3': { count: 1, lastPlayedAt: now - 1000 },
    };
    const lists = Object.fromEntries(
      buildSmartPlaylists(tracks, stats, new Set(['B/Solto.mp3']), now).map((p) => [p.id, p.tracks.map((t) => t.path)])
    );
    assert.deepEqual(lists['most-played'], ['A/Disco1/01 - Um.mp3', 'A/Disco1/02 - Dois.mp3']);
    assert.deepEqual(lists.recent, ['A/Disco1/02 - Dois.mp3', 'A/Disco1/01 - Um.mp3']);
    assert.deepEqual(lists.forgotten, ['A/Disco1/01 - Um.mp3']);
    assert.deepEqual(lists.liked, ['B/Solto.mp3']);
    assert.deepEqual(lists.never.sort(), ['B/Solto.mp3', 'C/Coisa/Ação.mp3']);
    assert.equal(lists.new[0], 'C/Coisa/Ação.mp3');
  });

  it('builds Spotify-style Daily Mixes, artist discography, format badges and greetings', () => {
    const mixes = buildDailyMixes(tracks, { 'A/Disco1/01 - Um.mp3': { count: 4, lastPlayedAt: 10 } });
    assert.ok(mixes.length >= 1);
    assert.equal(mixes[0].title, 'Mix de MPB');
    assert.equal(mixes[0].tracks[0].title, 'Um');

    const albums = groupByAlbum(tracks);
    const anaAlbums = getArtistAlbums('Ana', albums);
    assert.deepEqual(anaAlbums.map((a) => a.name), ['Disco 1']);

    assert.deepEqual(getAudioFormatBadge('Faixa.flac'), { label: 'FLAC', lossless: true });
    assert.deepEqual(getAudioFormatBadge('Faixa.mp3'), { label: 'MP3', lossless: false });

    assert.equal(getSpotifyGreeting(9), 'Bom dia');
    assert.equal(getSpotifyGreeting(15), 'Boa tarde');
    assert.equal(getSpotifyGreeting(22), 'Boa noite');
  });
});

describe('Audio tags', () => {
  it('parses ReplayGain values', () => {
    assert.equal(parseReplayGainDb('-6.20 dB'), -6.2);
    assert.equal(parseReplayGainDb('+1,5 dB'), 1.5);
    assert.equal(parseReplayGainDb('abc'), null);
    assert.equal(parseReplayGainDb('-99 dB'), null);
  });

  it('reads FLAC duration and Vorbis comments', () => {
    const enc = new TextEncoder();
    const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const comments = ['TITLE=Canção', 'ARTIST=Ana', 'REPLAYGAIN_TRACK_GAIN=-3.5 dB'].map((c) => enc.encode(c));
    const vendor = enc.encode('x');
    const vc = [
      ...le32(vendor.length), ...vendor, ...le32(comments.length),
      ...comments.flatMap((c) => [...le32(c.length), ...c]),
    ];
    // STREAMINFO: 44100 Hz, 441000 samples → 10 s
    const si = new Array(34).fill(0);
    const sr = 44100;
    si[10] = (sr >> 12) & 255; si[11] = (sr >> 4) & 255; si[12] = (sr & 15) << 4;
    const total = 441000;
    si[14] = (total >>> 24) & 255; si[15] = (total >> 16) & 255; si[16] = (total >> 8) & 255; si[17] = total & 255;
    const block = (type: number, body: number[], last: boolean) => [
      (last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body,
    ];
    const bytes = new Uint8Array([...enc.encode('fLaC'), ...block(0, si, false), ...block(4, vc, true)]);
    const info = parseFlacMetadata(bytes)!;
    assert.equal(info.durationSec, 10);
    assert.equal(info.tags.TITLE, 'Canção');
    assert.equal(info.tags.REPLAYGAIN_TRACK_GAIN, '-3.5 dB');
    assert.equal(parseFlacMetadata(new Uint8Array([1, 2, 3])), null);
  });
});
