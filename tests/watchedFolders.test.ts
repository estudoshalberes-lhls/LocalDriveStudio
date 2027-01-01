import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildWatchedRuleGroups,
  isIncompleteFile,
  pickWatchedCandidates,
  type WatchedFolderRule,
} from '../src/services/watchedFolders';
import type { LocalEntry } from '../src/types/files';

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

  it('rotina tipo+data manda o arquivo novo para Tipo/ano-mês-dia, sem loop', () => {
    const rule: WatchedFolderRule = {
      id: 'w1', routineId: 'rt1', name: 'Automático: teste', folderPath: 'Downloads',
      enabled: true, mode: 'type', modes: ['type', 'date'],
      extensionFormat: 'descriptive', dateTemplate: 'year-month-day',
      baseSubfolder: '', operation: 'move', conflictMode: 'keep-both-numbered',
      customRules: [], createdAt: 1, existing: ['velho.pdf'],
    };
    const entry = (name: string, path: string): LocalEntry => ({
      path, parentPath: 'Downloads', name, kind: 'file',
      extension: name.split('.').pop() ?? '', category: 'document',
      editorKind: 'pdf', size: 10,
      lastModified: new Date(2026, 11, 30, 12).getTime(),
      createdAt: new Date(2026, 11, 30, 12).getTime(), mimeType: '',
    });
    // A vigia só lista arquivos diretos da pasta (listNewFiles): o que foi
    // movido para a subpasta não volta a ser candidato, então não há loop.
    const groups = buildWatchedRuleGroups(rule, [
      entry('edital.pdf', 'Downloads/edital.pdf'),
    ]);
    const targets = groups.map((g) => g.folderName);
    assert.ok(targets.some((t) => /2026-12-30/.test(String(t))), JSON.stringify(targets));
  });

  it('ignora o download pela metade mesmo parado', () => {
    const sizes = new Map([['x.crdownload', 5]]);
    assert.deepEqual(pickWatchedCandidates([], [f('x.crdownload', 5)], sizes).ready, []);
  });
});
