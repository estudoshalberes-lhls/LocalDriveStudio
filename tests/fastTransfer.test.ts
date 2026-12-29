import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runAdaptiveTransferPool, setOneFileAtATime } from '../src/services/transferEngine';
import { listDirectoryEntries } from '../src/services/fileSystem';

describe('cópia um arquivo por vez (HD externo e pen drive)', () => {
  afterEach(() => setOneFileAtATime(false));

  const peak = async () => {
    let running = 0;
    let most = 0;
    await runAdaptiveTransferPool(
      Array.from({ length: 12 }, (_, i) => i),
      () => 1000,
      async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 5));
        running -= 1;
      }
    );
    return most;
  };

  it('normalmente copia vários juntos e, ligada a opção, um de cada vez', async () => {
    assert.ok((await peak()) > 1);
    setOneFileAtATime(true);
    assert.equal(await peak(), 1);
  });
});

describe('listagem com tamanho e data em uma consulta só', () => {
  it('só abre um por um os arquivos que a consulta não trouxe', async () => {
    let opened: string[] = [];
    const file = (name: string) => ({
      kind: 'file' as const,
      name,
      async getFile() {
        opened.push(name);
        return new File(['abc'], name, { lastModified: 7 });
      },
    });
    const dir = {
      async *values() {
        yield file('a.txt');
        yield file('b.txt');
      },
    } as never;

    const entries = await listDirectoryEntries(dir, 'p', {
      nativeMetadata: Promise.resolve(new Map([['a.txt', { size: 10, lastModified: 99 }]])),
    });
    assert.deepEqual(opened, ['b.txt']);
    assert.deepEqual(
      entries.map((e) => [e.path, e.size, e.lastModified]),
      [
        ['p/a.txt', 10, 99],
        ['p/b.txt', 3, 7],
      ]
    );

    opened = [];
    await listDirectoryEntries(dir, 'p', { nativeMetadata: Promise.reject(new Error('sem acesso')) });
    assert.equal(opened.length, 2);
  });
});
