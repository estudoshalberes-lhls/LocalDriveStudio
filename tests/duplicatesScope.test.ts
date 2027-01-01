import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  entriesInSubtree,
  sizeDuplicateCandidates,
} from '../src/services/universalDuplicates';
import type { LocalEntry } from '../src/types/files';

const entry = (path: string, size: number): LocalEntry => ({
  path,
  parentPath: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  name: path.split('/').pop() ?? path,
  kind: 'file',
  extension: 'pdf',
  category: 'pdf',
  editorKind: 'pdf',
  size,
  lastModified: 0,
  mimeType: '',
});

describe('análise de duplicados pasta + subpastas', () => {
  const tree = [
    entry('Downloads/edital.pdf', 100),
    entry('Downloads/2026/edital-copia.pdf', 100), // duplicado em subpasta
    entry('Downloads/2026/dezembro/outro.pdf', 100), // mesmo tamanho, outro conteúdo
    entry('Downloads/unico.pdf', 55), // tamanho único: nem hasheia
    entry('Documentos/edital.pdf', 100), // fora do escopo
  ];

  it('escopo inclui a pasta e todas as subpastas, e só elas', () => {
    const scoped = entriesInSubtree(tree, 'Downloads');
    assert.deepEqual(
      scoped.map((e) => e.path),
      [
        'Downloads/edital.pdf',
        'Downloads/2026/edital-copia.pdf',
        'Downloads/2026/dezembro/outro.pdf',
        'Downloads/unico.pdf',
      ]
    );
    assert.equal(entriesInSubtree(tree, '').length, tree.length);
    assert.equal(entriesInSubtree(tree, 'Downloads/2026').length, 2);
  });

  it('candidatos por tamanho cruzam subpastas; único fica fora do hash', () => {
    const candidates = sizeDuplicateCandidates(entriesInSubtree(tree, 'Downloads'));
    assert.deepEqual(
      candidates.map((e) => e.path).sort(),
      [
        'Downloads/2026/dezembro/outro.pdf',
        'Downloads/2026/edital-copia.pdf',
        'Downloads/edital.pdf',
      ]
    );
    // Mesmo tamanho com conteúdo diferente entra como candidato e é
    // separado depois pelo hash (etapas 2/3), nunca apagado automaticamente.
  });
});
