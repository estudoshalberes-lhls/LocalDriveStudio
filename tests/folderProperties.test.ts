import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectFolderProperties } from '../src/utils/folderProperties';

const file = (name: string, size: number) => ({
  kind: 'file' as const,
  name,
  getFile: async () => ({ size }),
});

const dir = (name: string, children: unknown[]) => ({
  kind: 'directory' as const,
  name,
  values: async function* () {
    for (const c of children) yield c;
  },
});

describe('propriedades da pasta (menu da lateral)', () => {
  it('soma tamanho, arquivos e subpastas recursivamente', async () => {
    const root = dir('Estudos', [
      file('Resumo.md', 100),
      dir('Biologia', [file('Apostila.pdf', 1000), file('Foto.jpg', 2000)]),
      dir('Matematica', [dir('Provas', [file('p1.pdf', 500)])]),
    ]);
    assert.deepEqual(await collectFolderProperties(root as never), {
      fileCount: 4,
      folderCount: 3,
      totalBytes: 3600,
      unreadable: 0,
    });
  });

  it('arquivo ilegível conta como ilegível sem derrubar a soma', async () => {
    const root = dir('Estudos', [
      file('ok.txt', 10),
      {
        kind: 'file' as const,
        name: 'travado.bin',
        getFile: async () => {
          throw new Error('locked');
        },
      },
    ]);
    const props = await collectFolderProperties(root as never);
    assert.equal(props.fileCount, 2);
    assert.equal(props.totalBytes, 10);
    assert.equal(props.unreadable, 1);
  });

  it('raiz sem permissão é erro (não zero fingido)', async () => {
    const root = {
      kind: 'directory' as const,
      name: 'Estudos',
      values: async function* () {
        throw new Error('NotAllowedError');
      },
    };
    await assert.rejects(() => collectFolderProperties(root as never), /Sem permissão/);
  });
});
