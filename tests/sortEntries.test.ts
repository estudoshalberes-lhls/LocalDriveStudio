import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sortEntries, defaultSortDirection } from '../src/utils/entryFilters';
import { computeZoomGridCols } from '../src/utils/folderVisuals';
import type { LocalEntry, SortDirection, SortField } from '../src/types/files';

const entry = (name: string, kind: 'file' | 'directory', size = 0, lastModified = 0): LocalEntry => ({
  path: name, parentPath: '', name, kind, extension: '', category: kind === 'directory' ? 'folder' : 'text', editorKind: 'text', size, lastModified, mimeType: '',
});
const names = (list: LocalEntry[], f: SortField, d: SortDirection) => sortEntries(list, f, d).map((e) => e.name);

describe('ordenação', () => {
  // Disk order: not alphabetical.
  const folders = [entry('Gama', 'directory'), entry('Beta', 'directory'), entry('Alfa', 'directory')];

  it('pastas sem data nem tamanho ficam em ordem de nome, nunca na ordem do disco', () => {
    for (const f of ['lastModified', 'size', 'category'] as SortField[]) {
      for (const d of ['asc', 'desc'] as SortDirection[]) assert.deepEqual(names(folders, f, d), ['Alfa', 'Beta', 'Gama'], `${f} ${d}`);
    }
  });

  it('pastas com data seguem a data', () => {
    const dated = [entry('Alfa', 'directory', 0, 1), entry('Beta', 'directory', 0, 3), entry('Gama', 'directory', 0, 2)];
    assert.deepEqual(names(dated, 'lastModified', 'desc'), ['Beta', 'Gama', 'Alfa']);
  });

  it('arquivos empatados são desempatados pelo nome', () => {
    const tie = [entry('b.txt', 'file', 5, 9), entry('a.txt', 'file', 5, 9)];
    assert.deepEqual(names(tie, 'size', 'desc'), ['a.txt', 'b.txt']);
  });

  it('data e tamanho começam pelo mais novo e pelo maior', () => {
    assert.equal(defaultSortDirection('lastModified'), 'desc');
    assert.equal(defaultSortDirection('size'), 'desc');
    assert.equal(defaultSortDirection('name'), 'asc');
    assert.equal(defaultSortDirection('category'), 'asc');
  });
});

describe('grade', () => {
  it('não vira uma coluna só numa janela de computador estreita', () => {
    assert.equal(computeZoomGridCols(450, 3), 2);
    assert.equal(computeZoomGridCols(360, 3), 1);
    assert.equal(computeZoomGridCols(450, 5), 1);
    assert.equal(computeZoomGridCols(960, 3), 4);
  });
});
