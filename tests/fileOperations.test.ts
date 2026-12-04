import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createFolderInDirectory,
  entryExistsInDirectory,
  listDirectoryEntries,
  moveOrCopyEntryToDirectory,
  renameEntryInDirectory,
} from '../src/services/fileSystem';
import type {
  ExtendedFileSystemDirectoryHandle,
  ExtendedFileSystemFileHandle,
} from '../src/types/files';

interface MemFileNode {
  kind: 'file';
  name: string;
  data: Uint8Array;
  lastModified: number;
}

interface MemDirNode {
  kind: 'directory';
  name: string;
  children: Map<string, MemNode>;
}

type MemNode = MemFileNode | MemDirNode;

function createMemoryFsRoot(rootName = 'TestRoot'): {
  rootHandle: ExtendedFileSystemDirectoryHandle;
  rootNode: MemDirNode;
} {
  const rootNode: MemDirNode = {
    kind: 'directory',
    name: rootName,
    children: new Map(),
  };

  function wrapFile(
    node: MemFileNode,
    parent: MemDirNode
  ): ExtendedFileSystemFileHandle {
    const handle: unknown = {
      kind: 'file',
      get name() {
        return node.name;
      },
      async queryPermission() {
        return 'granted' as PermissionState;
      },
      async requestPermission() {
        return 'granted' as PermissionState;
      },
      async isSameEntry(other: { name?: string }) {
        return other === handle;
      },
      async getFile() {
        const buf = new ArrayBuffer(node.data.byteLength);
        new Uint8Array(buf).set(node.data);
        return new File([buf], node.name, {
          lastModified: node.lastModified,
        });
      },
      async createWritable() {
        const chunks: Uint8Array[] = [];
        return {
          async write(chunk: BlobPart | Uint8Array | string) {
            if (typeof chunk === 'string') {
              chunks.push(new TextEncoder().encode(chunk));
            } else if (chunk instanceof Uint8Array) {
              chunks.push(new Uint8Array(chunk));
            } else if (chunk instanceof Blob) {
              chunks.push(new Uint8Array(await chunk.arrayBuffer()));
            } else if (chunk instanceof ArrayBuffer) {
              chunks.push(new Uint8Array(chunk));
            }
          },
          async close() {
            const total = chunks.reduce((s, c) => s + c.byteLength, 0);
            const merged = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
              merged.set(c, offset);
              offset += c.byteLength;
            }
            node.data = merged;
            node.lastModified = Date.now();
          },
          async abort() {},
        };
      },
      async move(destOrName: unknown, maybeName?: string) {
        if (typeof destOrName === 'string') {
          parent.children.delete(node.name);
          node.name = destOrName;
          parent.children.set(node.name, node);
        } else {
          const destDir = destOrName as { __node?: MemDirNode };
          if (!destDir.__node) throw new Error('Invalid destination directory');
          parent.children.delete(node.name);
          node.name = maybeName || node.name;
          destDir.__node.children.set(node.name, node);
          parent = destDir.__node;
        }
      },
    };
    return handle as ExtendedFileSystemFileHandle;
  }

  function wrapDir(
    node: MemDirNode,
    parent: MemDirNode | null = null
  ): ExtendedFileSystemDirectoryHandle {
    const handle: unknown = {
      kind: 'directory',
      __node: node,
      get name() {
        return node.name;
      },
      async queryPermission() {
        return 'granted' as PermissionState;
      },
      async requestPermission() {
        return 'granted' as PermissionState;
      },
      async isSameEntry(other: { __node?: MemDirNode }) {
        return other?.__node === node;
      },
      async move(destOrName: unknown, maybeName?: string) {
        if (typeof destOrName === 'string') {
          if (!parent) throw new Error('Cannot rename root directory');
          parent.children.delete(node.name);
          node.name = destOrName;
          parent.children.set(node.name, node);
        } else {
          const destDir = destOrName as { __node?: MemDirNode };
          if (!destDir.__node || !parent) {
            throw new Error('Invalid destination directory');
          }
          parent.children.delete(node.name);
          node.name = maybeName || node.name;
          destDir.__node.children.set(node.name, node);
          parent = destDir.__node;
        }
      },
      async getDirectoryHandle(
        name: string,
        opts?: FileSystemGetDirectoryOptions
      ) {
        const existing = node.children.get(name);
        if (existing) {
          if (existing.kind !== 'directory') {
            throw new DOMException('Not a directory', 'TypeMismatchError');
          }
          return wrapDir(existing, node);
        }
        if (opts?.create) {
          const created: MemDirNode = {
            kind: 'directory',
            name,
            children: new Map(),
          };
          node.children.set(name, created);
          return wrapDir(created, node);
        }
        throw new DOMException('Not found', 'NotFoundError');
      },
      async getFileHandle(name: string, opts?: FileSystemGetFileOptions) {
        const existing = node.children.get(name);
        if (existing) {
          if (existing.kind !== 'file') {
            throw new DOMException('Not a file', 'TypeMismatchError');
          }
          return wrapFile(existing, node);
        }
        if (opts?.create) {
          const created: MemFileNode = {
            kind: 'file',
            name,
            data: new Uint8Array(0),
            lastModified: Date.now(),
          };
          node.children.set(name, created);
          return wrapFile(created, node);
        }
        throw new DOMException('Not found', 'NotFoundError');
      },
      async removeEntry(name: string, opts?: FileSystemRemoveOptions) {
        const existing = node.children.get(name);
        if (!existing) {
          throw new DOMException('Not found', 'NotFoundError');
        }
        if (
          existing.kind === 'directory' &&
          existing.children.size > 0 &&
          !opts?.recursive
        ) {
          throw new DOMException(
            'Directory not empty',
            'InvalidModificationError'
          );
        }
        node.children.delete(name);
      },
      async *values() {
        for (const child of node.children.values()) {
          if (child.kind === 'directory') {
            yield wrapDir(child, node);
          } else {
            yield wrapFile(child, node);
          }
        }
      },
    };
    return handle as ExtendedFileSystemDirectoryHandle;
  }

  return { rootHandle: wrapDir(rootNode, null), rootNode };
}

describe('fileSystem operations on handles', () => {
  it('creates folders, lists files, moves and copies with conflict resolution', async () => {
    const { rootHandle } = createMemoryFsRoot('MeuHD');

    // Seed two files in root
    const fh1 = await rootHandle.getFileHandle('relatorio.pdf', { create: true });
    const w1 = await fh1.createWritable();
    await w1.write('PDF-CONTENT');
    await w1.close();

    const fh2 = await rootHandle.getFileHandle('foto.png', { create: true });
    const w2 = await fh2.createWritable();
    await w2.write('PNG-CONTENT');
    await w2.close();

    // Create destination folders
    await createFolderInDirectory(rootHandle, '', 'PDFs');
    await createFolderInDirectory(rootHandle, '', 'Imagens');
    assert.equal(await entryExistsInDirectory(rootHandle, 'PDFs'), true);

    const rootEntries = await listDirectoryEntries(rootHandle, '');
    const pdfEntry = rootEntries.find((e) => e.name === 'relatorio.pdf')!;
    const imgEntry = rootEntries.find((e) => e.name === 'foto.png')!;

    // Move relatorio.pdf into PDFs
    const movedPdf = await moveOrCopyEntryToDirectory(
      rootHandle,
      pdfEntry,
      'PDFs',
      'move'
    );
    assert.equal(movedPdf.path, 'PDFs/relatorio.pdf');
    assert.equal(await entryExistsInDirectory(rootHandle, 'relatorio.pdf'), false);

    // Copy foto.png into Imagens twice with keep-both conflict handling
    const copiedImg1 = await moveOrCopyEntryToDirectory(
      rootHandle,
      imgEntry,
      'Imagens',
      'copy',
      { conflictResolution: 'keep-both' }
    );
    const copiedImg2 = await moveOrCopyEntryToDirectory(
      rootHandle,
      imgEntry,
      'Imagens',
      'copy',
      { conflictResolution: 'keep-both' }
    );
    assert.equal(copiedImg1.path, 'Imagens/foto.png');
    assert.equal(copiedImg2.name, 'foto (cópia).png');
  });

  it('renames entries and rejects moving a folder into itself', async () => {
    const { rootHandle } = createMemoryFsRoot('MeuHD');
    const dir = await createFolderInDirectory(rootHandle, '', 'Projetos');
    await createFolderInDirectory(rootHandle, 'Projetos', 'Subpasta');

    const renamed = await renameEntryInDirectory(rootHandle, dir, 'Arquivo');
    assert.equal(renamed.name, 'Arquivo');
    assert.equal(await entryExistsInDirectory(rootHandle, 'Arquivo'), true);

    await assert.rejects(
      () =>
        moveOrCopyEntryToDirectory(
          rootHandle,
          renamed,
          'Arquivo/Subpasta',
          'move'
        ),
      /dentro dela mesma/
    );
  });

  it('moves folders cleanly via recursive fileHandle.move when dirHandle.move throws InvalidStateError', async () => {
    const { rootHandle } = createMemoryFsRoot('MeuHD');
    await createFolderInDirectory(rootHandle, '', 'Animes');
    await createFolderInDirectory(rootHandle, '', 'Boruto');
    const borutoDir = await rootHandle.getDirectoryHandle('Boruto');
    const ep1 = await borutoDir.getFileHandle('Ep01.mkv', { create: true });
    const w1 = await ep1.createWritable();
    await w1.write(new Uint8Array([1, 2, 3, 4]));
    await w1.close();

    // Simulate Chromium rejecting directory.move() with InvalidStateError
    const origGetDir = rootHandle.getDirectoryHandle.bind(rootHandle);
    (rootHandle as unknown as { getDirectoryHandle: typeof origGetDir }).getDirectoryHandle =
      async (name, opts) => {
        const h = await origGetDir(name, opts);
        if (name === 'Boruto') {
          (h as unknown as { move: () => Promise<void> }).move = async () => {
            throw new DOMException(
              'An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.',
              'InvalidStateError'
            );
          };
        }
        return h;
      };

    const entries = await listDirectoryEntries(rootHandle, '');
    const borutoEntry = entries.find((e) => e.name === 'Boruto')!;
    const moved = await moveOrCopyEntryToDirectory(
      rootHandle,
      borutoEntry,
      'Animes',
      'move'
    );

    assert.equal(moved.path, 'Animes/Boruto');
    assert.equal(await entryExistsInDirectory(rootHandle, 'Boruto'), false);
    const animesDir = await rootHandle.getDirectoryHandle('Animes');
    assert.equal(await entryExistsInDirectory(animesDir, 'Boruto'), true);
    const movedBoruto = await animesDir.getDirectoryHandle('Boruto');
    assert.equal(await entryExistsInDirectory(movedBoruto, 'Ep01.mkv'), true);
  });
  it('"Substituir" keeps the original intact until the new copy is complete', async () => {
    const { rootHandle } = createMemoryFsRoot('HD');
    const write = async (dir: ExtendedFileSystemDirectoryHandle, name: string, text: string) => {
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
    };
    const read = async (dir: ExtendedFileSystemDirectoryHandle, name: string) =>
      await (await (await dir.getFileHandle(name)).getFile()).text();

    await write(rootHandle, 'doc.txt', 'NOVO');
    await createFolderInDirectory(rootHandle, '', 'Destino');
    const dest = await rootHandle.getDirectoryHandle('Destino');
    await write(dest, 'doc.txt', 'ANTIGO');
    const entry = (await listDirectoryEntries(rootHandle, '')).find((e) => e.name === 'doc.txt')!;

    // A failing copy must leave the old file untouched and no temp file behind.
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(
      moveOrCopyEntryToDirectory(rootHandle, entry, 'Destino', 'copy', {
        conflictResolution: 'replace',
        signal: ctrl.signal,
      })
    );
    assert.equal(await read(dest, 'doc.txt'), 'ANTIGO');
    assert.deepEqual((await listDirectoryEntries(dest, 'Destino')).map((e) => e.name), ['doc.txt']);
    const raw: string[] = [];
    for await (const h of dest.values()) raw.push((h as { name: string }).name);
    assert.deepEqual(raw, ['doc.txt']);

    // A successful replace swaps the content in place.
    const replaced = await moveOrCopyEntryToDirectory(rootHandle, entry, 'Destino', 'copy', {
      conflictResolution: 'replace',
    });
    assert.equal(replaced.path, 'Destino/doc.txt');
    assert.equal(await read(dest, 'doc.txt'), 'NOVO');
    assert.equal(await read(rootHandle, 'doc.txt'), 'NOVO');

    // Move + replace removes the source and keeps a single target.
    await write(rootHandle, 'doc.txt', 'MOVIDO');
    const entry2 = (await listDirectoryEntries(rootHandle, '')).find((e) => e.name === 'doc.txt')!;
    await moveOrCopyEntryToDirectory(rootHandle, entry2, 'Destino', 'move', { conflictResolution: 'replace' });
    assert.equal(await read(dest, 'doc.txt'), 'MOVIDO');
    assert.equal(await entryExistsInDirectory(rootHandle, 'doc.txt'), false);
  });
});
