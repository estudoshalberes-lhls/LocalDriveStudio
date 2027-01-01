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

  it('ordena por data de criação, com queda para modificação e desempate por nome', () => {
    const a = { ...entry('a.txt', 'file', 0, 500), createdAt: 100 };
    const b = { ...entry('b.txt', 'file', 0, 10), createdAt: 300 };
    const c = entry('c.txt', 'file', 0, 200); // sem criação (web/Drive): usa modificação
    const d = { ...entry('d.txt', 'file', 0, 0), createdAt: 300 };
    assert.deepEqual(names([a, b, c, d], 'createdAt', 'asc'), ['a.txt', 'c.txt', 'b.txt', 'd.txt']);
    assert.deepEqual(names([a, b, c, d], 'createdAt', 'desc'), ['b.txt', 'd.txt', 'c.txt', 'a.txt']);
    assert.equal(defaultSortDirection('createdAt'), 'desc');
    // Pastas continuam primeiro, como nas outras ordenações.
    const folder = { ...entry('Pasta', 'directory', 0, 0), createdAt: 1 };
    assert.deepEqual(names([b, folder], 'createdAt', 'desc'), ['Pasta', 'b.txt']);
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

describe('pasta grande', () => {
  it('ordena 5.000 nomes sem travar a tela', () => {
    const many = Array.from({ length: 5000 }, (_, i) => {
      const n = `arquivo${String((i * 7919) % 5000).padStart(5, '0')}.txt`;
      return { name: n, path: n, kind: 'file', size: 1, lastModified: 1, category: 'document' } as never;
    });
    sortEntries(many.slice(0, 10), 'name', 'asc'); // aquece
    const start = performance.now();
    const sorted = sortEntries(many, 'name', 'asc');
    assert.ok(performance.now() - start < 120, `levou ${Math.round(performance.now() - start)} ms`);
    assert.equal((sorted[0] as { name: string }).name, 'arquivo00000.txt');
  });
});
