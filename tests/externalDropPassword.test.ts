import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureExternalDropPayload,
  resolveExternalDropPayload,
  waitForHeldDrops,
  type DataTransferLike,
} from '../src/utils/externalDrop';

const FAST = { retryDelaysMs: [2], stabilizeDelayMs: 2, recoverTempFile: async () => null };

/** A file that stays at 0 bytes until the archive tool gets its password and extracts it. */
function passwordPendingDrop(name: string, type: string) {
  const state = { content: '' };
  const handle = {
    kind: 'file' as const,
    name,
    async getFile() {
      return new File(state.content ? [state.content] : [], name, { type, lastModified: Date.now() });
    },
  } as unknown as FileSystemFileHandle;
  const dt: DataTransferLike = {
    items: [
      {
        kind: 'file',
        getAsFile: () => new File([], name, { type, lastModified: Date.now() }),
        getAsFileSystemHandle: async () => handle,
      },
    ],
  };
  return { dt, state };
}

describe('arraste de arquivo compactado com senha', () => {
  for (const [name, type] of [
    ['notas.txt', 'text/plain'],
    ['planta.dwg', ''],
  ]) {
    it(`não grava ${name} vazio: segura e importa quando o conteúdo chega`, async () => {
      const { dt, state } = passwordPendingDrop(name, type);
      const resolved = await resolveExternalDropPayload(captureExternalDropPayload(dt), FAST);
      assert.equal(resolved.files.length, 0, 'nada vazio deve ir para o disco');
      assert.equal(resolved.held.length, 1);

      setTimeout(() => {
        state.content = 'extraído depois da senha';
      }, 30);
      const waited = await waitForHeldDrops(resolved.held, { timeoutMs: 2000, intervalMs: 10 });
      assert.equal(waited.stillEmpty.length, 0);
      assert.equal(await waited.recovered[0].file.text(), 'extraído depois da senha');
    });
  }

  it('mantém arquivos vazios que vêm junto com arquivos com conteúdo', async () => {
    const dt: DataTransferLike = {
      items: ['', 'x = 1'].map((content, i) => ({
        kind: 'file',
        getAsFile: () =>
          new File(content ? [content] : [], i ? 'main.py' : '__init__.py', {
            type: 'text/x-python',
            lastModified: Date.now(),
          }),
      })),
    };
    const resolved = await resolveExternalDropPayload(captureExternalDropPayload(dt), FAST);
    assert.equal(resolved.files.length, 2);
    assert.equal(resolved.held.length, 0);
  });

  it('desiste no tempo limite e informa o que continuou vazio', async () => {
    const { dt } = passwordPendingDrop('contrato.pdf', 'application/pdf');
    const resolved = await resolveExternalDropPayload(captureExternalDropPayload(dt), FAST);
    assert.equal(resolved.held[0].emptyFile, null, 'um PDF vazio nunca pode ser criado');
    const waited = await waitForHeldDrops(resolved.held, { timeoutMs: 60, intervalMs: 10 });
    assert.equal(waited.recovered.length, 0);
    assert.equal(waited.stillEmpty.length, 1);
  });
});
