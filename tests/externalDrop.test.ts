import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureExternalDropPayload,
  isLikelyCorruptEmptyDrop,
  resolveExternalDropPayload,
  type DataTransferLike,
} from '../src/utils/externalDrop';

describe('externalDrop (WinRAR / archive drag-and-drop recovery)', () => {
  it('waits and recovers bytes when a FileSystemFileHandle starts at 0 bytes during delayed WinRAR extraction', async () => {
    let readCount = 0;
    const expectedText = 'Conteúdo real extraído pelo WinRAR';

    const delayedFileHandle = {
      kind: 'file' as const,
      name: 'relatorio.pdf',
      async getFile() {
        readCount += 1;
        if (readCount <= 2) {
          return new File([], 'relatorio.pdf', { type: 'application/pdf' });
        }
        return new File([expectedText], 'relatorio.pdf', {
          type: 'application/pdf',
        });
      },
    } as unknown as FileSystemFileHandle;

    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => new File([], 'relatorio.pdf', { type: 'application/pdf' }),
          getAsFileSystemHandle: async () => delayedFileHandle,
        },
      ],
      files: [new File([], 'relatorio.pdf', { type: 'application/pdf' })],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5, 5, 5],
      stabilizeDelayMs: 5,
    });

    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.emptyArchiveDrops.length, 0);
    assert.equal(resolved.recoveredCount, 1);
    assert.equal(resolved.files[0].name, 'relatorio.pdf');
    assert.equal(await resolved.files[0].text(), expectedText);
  });

  it('recovers bytes via localhost temp recovery hook when Chromium only supplies a 0-byte shell stub', async () => {
    const recoveredPayload = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => new File([], 'apostila.pdf', { type: '' }),
        },
      ],
      files: [new File([], 'apostila.pdf', { type: '' })],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
      recoverTempFile: async (name) => {
        if (name === 'apostila.pdf') {
          return new File([recoveredPayload], name, { type: 'application/pdf' });
        }
        return null;
      },
    });

    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.emptyArchiveDrops.length, 0);
    assert.equal(resolved.recoveredCount, 1);
    assert.equal(resolved.files[0].size, recoveredPayload.byteLength);
  });

  it('retries localhost temp recovery across delayed attempts for slower WinRAR extractions', async () => {
    let recoverCalls = 0;
    const recoveredPayload = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => new File([], 'pacote_grande.rar', { type: '' }),
        },
      ],
      files: [new File([], 'pacote_grande.rar', { type: '' })],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5, 5, 5],
      stabilizeDelayMs: 5,
      recoverTempFile: async (name) => {
        recoverCalls += 1;
        if (name === 'pacote_grande.rar' && recoverCalls >= 3) {
          return new File([recoveredPayload], name, {
            type: 'application/vnd.rar',
          });
        }
        return null;
      },
    });

    assert.ok(recoverCalls >= 3);
    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.emptyArchiveDrops.length, 0);
    assert.equal(resolved.recoveredCount, 1);
    assert.equal(resolved.files[0].name, 'pacote_grande.rar');
    assert.equal(resolved.files[0].size, recoveredPayload.byteLength);
  });

  it('blocks corrupt 0-byte binary drops instead of writing empty ghost files', async () => {
    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => new File([], 'documento.docx', { type: '' }),
        },
      ],
      files: [new File([], 'documento.docx', { type: '' })],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
      recoverTempFile: async () => null,
    });

    assert.equal(resolved.files.length, 0);
    assert.deepEqual(resolved.emptyArchiveDrops, ['documento.docx']);
    assert.equal(
      isLikelyCorruptEmptyDrop({ name: 'documento.docx', size: 0, type: '' }),
      true
    );
  });

  it('still allows genuinely empty plain-text files from OS Explorer', async () => {
    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () =>
            new File([], 'notas.txt', {
              type: 'text/plain',
              lastModified: Date.now(),
            }),
        },
      ],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
      recoverTempFile: async () => null,
    });

    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.emptyArchiveDrops.length, 0);
    assert.equal(resolved.files[0].name, 'notas.txt');
    assert.equal(resolved.files[0].size, 0);
  });

  it('recursively collects dragged folders via FileSystemDirectoryHandle with webkitRelativePath', async () => {
    const nestedFileHandle = {
      kind: 'file' as const,
      name: 'aula1.md',
      async getFile() {
        return new File(['# Aula 1'], 'aula1.md', { type: 'text/markdown' });
      },
    } as unknown as FileSystemFileHandle;

    const dirHandle = {
      kind: 'directory' as const,
      name: 'Modulo1',
      async *values() {
        yield nestedFileHandle;
      },
    } as unknown as FileSystemDirectoryHandle;

    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => new File([], 'Modulo1', { type: '' }),
          getAsFileSystemHandle: async () => dirHandle,
        },
      ],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
    });

    assert.equal(resolved.files.length, 0);
    assert.equal(resolved.folderFiles.length, 1);
    assert.equal(
      (resolved.folderFiles[0] as File & { webkitRelativePath?: string })
        .webkitRelativePath,
      'Modulo1/aula1.md'
    );
    assert.equal(await resolved.folderFiles[0].text(), '# Aula 1');
  });

  it('falls through a 0-byte FileSystemFileHandle to a non-empty fallbackFile for .rar drops', async () => {
    const rarBytes = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    const emptyHandle = {
      kind: 'file' as const,
      name: 'arquivos.rar',
      async getFile() {
        return new File([], 'arquivos.rar', { type: '' });
      },
    } as unknown as FileSystemFileHandle;

    const realFallback = new File([rarBytes], 'arquivos.rar', {
      type: 'application/vnd.rar',
    });

    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => realFallback,
          getAsFileSystemHandle: async () => emptyHandle,
        },
      ],
      files: [realFallback],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
    });

    assert.equal(resolved.files.length, 1);
    assert.equal(resolved.emptyArchiveDrops.length, 0);
    assert.equal(resolved.files[0].name, 'arquivos.rar');
    assert.equal(resolved.files[0].size, rarBytes.byteLength);
  });

  it('blocks an unreadable large (>16 MB) .rar stub instead of passing a broken File to disk writer', async () => {
    const fakeLargeUnreadableRar = {
      name: 'backup_grande.rar',
      size: 25 * 1024 * 1024,
      type: 'application/vnd.rar',
      lastModified: Date.now(),
      slice() {
        return {
          async arrayBuffer() {
            return new ArrayBuffer(0);
          },
        };
      },
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
    } as unknown as File;

    const dt: DataTransferLike = {
      items: [
        {
          kind: 'file',
          getAsFile: () => fakeLargeUnreadableRar,
        },
      ],
    };

    const captured = captureExternalDropPayload(dt);
    const resolved = await resolveExternalDropPayload(captured, {
      retryDelaysMs: [5],
      stabilizeDelayMs: 5,
      recoverTempFile: async () => null,
    });

    assert.equal(resolved.files.length, 0);
    assert.deepEqual(resolved.emptyArchiveDrops, ['backup_grande.rar']);
  });
});
