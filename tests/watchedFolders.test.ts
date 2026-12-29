import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isIncompleteFile, pickWatchedCandidates } from '../src/services/watchedFolders';

const f = (name: string, size = 10) => ({ name, size });

describe('vigia de pasta', () => {
  it('reconhece downloads e temporários pela metade', () => {
    for (const n of ['Unconfirmed 1.crdownload', 'filme.mkv.part', 'a.partial', 'b.tmp', 'c.download', '~$relatorio.docx', '.oculto']) assert.equal(isIncompleteFile(n), true, n);
    assert.equal(isIncompleteFile('relatorio.docx'), false);
  });

  it('não toca no que já estava na pasta quando o vigia foi ativado', () => {
    const seen = new Map<string, number>([['velho.pdf', 10]]);
    assert.deepEqual(pickWatchedCandidates(['velho.pdf'], [f('velho.pdf')], seen).ready, []);
  });

  it('só move um arquivo novo depois que ele para de crescer', () => {
    const first = pickWatchedCandidates([], [f('novo.pdf', 100)], new Map());
    assert.deepEqual(first.ready, []);
    const growing = pickWatchedCandidates([], [f('novo.pdf', 200)], first.sizes);
    assert.deepEqual(growing.ready, []);
    const stable = pickWatchedCandidates([], [f('novo.pdf', 200)], growing.sizes);
    assert.deepEqual(stable.ready.map((x) => x.name), ['novo.pdf']);
  });

  it('ignora o download pela metade mesmo parado', () => {
    const sizes = new Map([['x.crdownload', 5]]);
    assert.deepEqual(pickWatchedCandidates([], [f('x.crdownload', 5)], sizes).ready, []);
  });
});
