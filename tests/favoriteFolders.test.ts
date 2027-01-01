import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  favoriteFolders,
  toggleFavoritePath,
} from '../src/utils/favoriteFolders';

describe('toggleFavoritePath', () => {
  it('estrela uma pasta colocando-a no topo', () => {
    assert.deepEqual(toggleFavoritePath(['a.txt'], 'Biologia'), [
      'Biologia',
      'a.txt',
    ]);
  });

  it('desestrela removendo só aquela pasta', () => {
    assert.deepEqual(
      toggleFavoritePath(['Biologia', 'a.txt', 'Matematica'], 'Biologia'),
      ['a.txt', 'Matematica']
    );
  });

  it('não duplica e ignora caminho vazio (raiz)', () => {
    assert.deepEqual(toggleFavoritePath(['Biologia'], ''), ['Biologia']);
    const once = toggleFavoritePath([], 'Biologia');
    assert.deepEqual(toggleFavoritePath(once, 'Biologia'), []);
  });
});

describe('favoriteFolders', () => {
  const entries = [
    { name: 'Biologia', path: 'Biologia', kind: 'directory' as const },
    { name: 'Resumo.md', path: 'Resumo.md', kind: 'file' as const },
    {
      name: 'Trabalho.docx',
      path: 'Biologia/Trabalho.docx',
      kind: 'file' as const,
    },
    { name: 'Matematica', path: 'Matematica', kind: 'directory' as const },
  ];

  it('lista só pastas favoritas, na ordem dos favoritos', () => {
    assert.deepEqual(
      favoriteFolders(['Matematica', 'Resumo.md', 'Biologia'], entries),
      [
        { name: 'Matematica', path: 'Matematica' },
        { name: 'Biologia', path: 'Biologia' },
      ]
    );
  });

  it('ignora favorita fora do índice e duplicadas', () => {
    assert.deepEqual(
      favoriteFolders(['Sumiu', 'Biologia', 'Biologia'], entries),
      [{ name: 'Biologia', path: 'Biologia' }]
    );
  });

  it('sem favoritas, lista vazia', () => {
    assert.deepEqual(favoriteFolders([], entries), []);
  });
});
