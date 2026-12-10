import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BATCH_FOLDER_PRESETS,
  generateNumberedFolders,
  parseBatchFolderInput,
} from '../src/utils/batchFolders';

describe('batchFolders: criação de várias pastas em lote', () => {
  it('interpreta múltiplas linhas, ponto-e-vírgula e subpastas aninhadas sem duplicar', () => {
    const res = parseBatchFolderInput(`
      Matemática
      Física; Química
      Biologia\\Genética
      Biologia/Ecologia
      matemática
      /Estudos//2026/
    `);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.paths, [
      'Matemática',
      'Física',
      'Química',
      'Biologia/Genética',
      'Biologia/Ecologia',
      'Estudos/2026',
    ]);
  });

  it('rejeita nomes inválidos mantendo os válidos separados dos erros', () => {
    const res = parseBatchFolderInput('Pasta OK\nNome:Invalido\n..');
    assert.deepEqual(res.paths, ['Pasta OK']);
    assert.equal(res.errors.length, 2);
  });

  it('gera sequências numeradas e possui modelos prontos válidos', () => {
    assert.deepEqual(generateNumberedFolders('Aula', 1, 4, 2), [
      'Aula 01',
      'Aula 02',
      'Aula 03',
      'Aula 04',
    ]);
    assert.ok(BATCH_FOLDER_PRESETS.length >= 3);
    for (const preset of BATCH_FOLDER_PRESETS) {
      const parsed = parseBatchFolderInput(preset.lines.join('\n'));
      assert.deepEqual(parsed.errors, []);
      assert.equal(parsed.paths.length, preset.lines.length);
    }
  });
});
