import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getDateFolderName, resolvePathTokens } from '../src/services/folderOrganizer';
import type { LocalEntry } from '../src/types/files';

const file = (lastModified: number): LocalEntry => ({
  path: 'foto.txt', parentPath: '', name: 'foto.txt', kind: 'file', extension: 'txt', category: 'text', editorKind: 'text', size: 1, lastModified, mimeType: 'text/plain',
});

describe('pastas por data', () => {
  it('usa a data do arquivo', () => {
    assert.equal(getDateFolderName(file(new Date(2023, 2, 10).getTime()), 'year-month'), '2023/2023-03');
    assert.equal(resolvePathTokens('{ano}/{mes}', file(new Date(2022, 0, 5).getTime())), '2022/01');
  });

  it('nunca usa o dia de hoje quando a data do arquivo não foi lida', () => {
    assert.equal(getDateFolderName(file(0), 'year-month'), 'Sem data');
    assert.equal(resolvePathTokens('Arquivo/{ano}', file(0)), 'Arquivo/Sem data');
  });
});
