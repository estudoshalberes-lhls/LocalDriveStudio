import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openSubtitlesHash, subtitleQueryFromName } from '../src/utils/subtitles';
import { isAllowedDownloadHost, mapSearch } from '../server/subtitles.ts';

describe('legendas online', () => {
  it('monta a busca pelo nome do arquivo', () => {
    assert.deepEqual(subtitleQueryFromName('Boruto.S01E05.1080p.WEB-DL.mkv'), { query: 'Boruto', season: 1, episode: 5 });
    assert.deepEqual(subtitleQueryFromName('O Poderoso Chefão (1972) 1080p.mp4'), { query: 'O Poderoso Chefão', year: 1972 });
    assert.deepEqual(subtitleQueryFromName('Naruto - 1x23.avi'), { query: 'Naruto', season: 1, episode: 23 });
  });

  it('calcula o hash do OpenSubtitles', () => {
    const head = new ArrayBuffer(65536);
    const tail = new ArrayBuffer(65536);
    new DataView(head).setBigUint64(0, 1n, true);
    new DataView(tail).setBigUint64(8, 2n, true);
    assert.equal(openSubtitlesHash(131072, head, tail), (131072 + 3).toString(16).padStart(16, '0'));
    // soma com estouro de 64 bits
    new DataView(head).setBigUint64(16, (1n << 64n) - 1n, true);
    assert.equal(openSubtitlesHash(131072, head, tail), (131072 + 2).toString(16).padStart(16, '0'));
  });

  it('ordena resultados e só baixa do domínio do OpenSubtitles', () => {
    const r = mapSearch({
      data: [
        { attributes: { language: 'en', download_count: 900, files: [{ file_id: 1, file_name: 'a.srt' }] } },
        { attributes: { language: 'pt-BR', download_count: 10, moviehash_match: true, files: [{ file_id: 2, file_name: 'b.srt' }] } },
        { attributes: { files: [] } },
      ],
    });
    assert.deepEqual(r.map((x) => x.fileId), [2, 1]);
    assert.ok(isAllowedDownloadHost('https://www.opensubtitles.com/download/abc/x.srt'));
    assert.ok(!isAllowedDownloadHost('https://evil.example/opensubtitles.com'));
    assert.ok(!isAllowedDownloadHost('http://www.opensubtitles.com/x'));
  });
});
