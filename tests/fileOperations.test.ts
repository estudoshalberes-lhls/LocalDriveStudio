import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createFolderInDirectory,
  entryExistsInDirectory,
  getCachedDirectoryEntries,
  importExternalFilesToDirectory,
  indexDirectoryRecursive,
  invalidateDirectoryCache,
  listDirectoryEntries,
  moveOrCopyEntryToDirectory,
  moveEntryToTrash,
  renameEntryInDirectory,
  restoreTrashEntry,
  setNativeDirectoryMover,
  setNativeFileCopier,
  setCachedDirectoryEntries,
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

/** `folderMove: false` behaves like Chromium on a real disk: folders have no move(). */
function createMemoryFsRoot(rootName = 'TestRoot', { folderMove = true } = {}): {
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
    if (!folderMove) delete (handle as { move?: unknown }).move;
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

  it('recovers .rar imports via .tmp staging when Chromium Safe Browsing blocks direct .rar close()', async () => {
    const { rootHandle } = createMemoryFsRoot('HD');
    const origGetFile = rootHandle.getFileHandle.bind(rootHandle);

    // Simulate Chromium Safe Browsing blocking direct writable.close() on .rar files
    (rootHandle as unknown as { getFileHandle: typeof origGetFile }).getFileHandle =
      async (name, opts) => {
        const fh = await origGetFile(name, opts);
        if (name.toLowerCase().endsWith('.rar') && opts?.create) {
          const origCreateWritable = fh.createWritable.bind(fh);
          (fh as unknown as { createWritable: typeof origCreateWritable }).createWritable =
            async () => {
              const w = await origCreateWritable();
              return {
                ...w,
                async write(chunk: FileSystemWriteChunkType) {
                  await w.write(chunk);
                },
                async close() {
                  throw new DOMException(
                    'Safe Browsing blocked .rar commit',
                    'AbortError'
                  );
                },
                async abort() {
                  await w.abort();
                },
              } as unknown as FileSystemWritableFileStream;
            };
        }
        return fh;
      };

    const rarPayload = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 9, 10]);
    const rarFile = new File([rarPayload], 'backup.rar', {
      type: 'application/vnd.rar',
    });

    const result = await importExternalFilesToDirectory(rootHandle, '', [rarFile]);

    assert.equal(result.failed.length, 0);
    assert.equal(result.imported.length, 1);
    assert.equal(result.imported[0].name, 'backup.rar');
    assert.equal(result.imported[0].size, rarPayload.byteLength);

    // Ensure no leftover staging .tmp files remain
    const names: string[] = [];
    for await (const h of rootHandle.values()) names.push(h.name);
    assert.deepEqual(names, ['backup.rar']);
  });

  it('detects silent 0-byte .rar commit on disk and recovers full bytes via staging', async () => {
    const { rootHandle } = createMemoryFsRoot('HD');
    const origGetFile = rootHandle.getFileHandle.bind(rootHandle);

    // Simulate a broken direct close() that silently leaves backup.rar at 0 bytes
    (rootHandle as unknown as { getFileHandle: typeof origGetFile }).getFileHandle =
      async (name, opts) => {
        const fh = await origGetFile(name, opts);
        if (name === 'pacote.rar' && opts?.create) {
          (fh as unknown as { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable =
            async () =>
              ({
                async write() {},
                async close() {}, // leaves node.data at 0 bytes!
                async abort() {},
              }) as unknown as FileSystemWritableFileStream;
        }
        return fh;
      };

    const rarPayload = new Uint8Array(4096);
    rarPayload.fill(0x52);
    const rarFile = new File([rarPayload], 'pacote.rar', {
      type: 'application/vnd.rar',
    });

    const result = await importExternalFilesToDirectory(rootHandle, '', [rarFile]);
    assert.equal(result.failed.length, 0);
    assert.equal(result.imported.length, 1);
    assert.equal(result.imported[0].size, 4096);
  });

  it('never leaves a 0-byte .rar ghost file on disk when writing fails with any error', async () => {
    const { rootHandle } = createMemoryFsRoot('HD');
    const origGetFile = rootHandle.getFileHandle.bind(rootHandle);

    // Fail createWritable on all files with NotAllowedError (previously leaked a 0-byte file!)
    (rootHandle as unknown as { getFileHandle: typeof origGetFile }).getFileHandle =
      async (name, opts) => {
        const fh = await origGetFile(name, opts);
        if (opts?.create) {
          (fh as unknown as { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable =
            async () => {
              throw new DOMException('Write blocked', 'NotAllowedError');
            };
        }
        return fh;
      };

    const rarFile = new File([new Uint8Array([1, 2, 3, 4])], 'quebrado.rar', {
      type: 'application/vnd.rar',
    });

    const result = await importExternalFilesToDirectory(rootHandle, '', [rarFile]);
    assert.equal(result.imported.length, 0);
    assert.equal(result.failed.length, 1);
    assert.equal(await entryExistsInDirectory(rootHandle, 'quebrado.rar'), false);

    const remaining: string[] = [];
    for await (const h of rootHandle.values()) remaining.push(h.name);
    assert.deepEqual(remaining, []);
  });

  it('skips magic-byte disk reads on files with unknown extensions (.pak, .r01, .sav)', async () => {
    const { rootHandle } = createMemoryFsRoot('FastRoot');
    for (const name of ['game.pak', 'archive.r01', 'slot1.sav']) {
      const fh = await rootHandle.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]));
      await w.close();
    }

    let sliceCalls = 0;
    const origValues = rootHandle.values.bind(rootHandle);
    (rootHandle as unknown as { values: () => AsyncIterable<unknown> }).values = async function* () {
      for await (const h of origValues()) {
        if (h.kind === 'file') {
          const fh = h as ExtendedFileSystemFileHandle;
          const origGetFile = fh.getFile.bind(fh);
          (fh as unknown as { getFile: typeof origGetFile }).getFile = async () => {
            const f = await origGetFile();
            const origSlice = f.slice.bind(f);
            (f as unknown as { slice: typeof origSlice }).slice = (...args) => {
              sliceCalls++;
              return origSlice(...args);
            };
            return f;
          };
        }
        yield h;
      }
    };

    const entries = await listDirectoryEntries(rootHandle, '');
    assert.equal(entries.length, 3);
    assert.equal(sliceCalls, 0);
  });

  it('emits preliminary entries progressively on large folders (>60 files) and honors AbortSignal', async () => {
    const { rootHandle } = createMemoryFsRoot('BigFolderRoot');
    for (let i = 0; i < 75; i++) {
      const fh = await rootHandle.getFileHandle(`file_${String(i).padStart(3, '0')}.txt`, {
        create: true,
      });
      const w = await fh.createWritable();
      await w.write('hello world');
      await w.close();
    }

    let preliminaryCalls = 0;
    let firstPreliminaryCount = 0;
    const full = await listDirectoryEntries(rootHandle, '', {
      onPreliminaryEntries: (prelim) => {
        preliminaryCalls++;
        if (preliminaryCalls === 1) firstPreliminaryCount = prelim.length;
      },
    });
    assert.ok(preliminaryCalls >= 1);
    assert.equal(firstPreliminaryCount, 75);
    assert.equal(full.length, 75);
    assert.equal(full[0].size, 11);

    // Aborted signal returns immediately without reading all files
    const ac = new AbortController();
    ac.abort();
    const aborted = await listDirectoryEntries(rootHandle, '', { signal: ac.signal });
    assert.equal(aborted.length, 0);
  });

  it('caches and invalidates directory listings per root handle', async () => {
    const { rootHandle } = createMemoryFsRoot('CacheRoot');
    const fh = await rootHandle.getFileHandle('nota.txt', { create: true });
    const w = await fh.createWritable();
    await w.write('ok');
    await w.close();

    const entries = await listDirectoryEntries(rootHandle, 'Docs');
    setCachedDirectoryEntries(rootHandle, 'Docs', entries);
    setCachedDirectoryEntries(rootHandle, 'Fotos', entries);

    assert.equal(getCachedDirectoryEntries(rootHandle, 'Docs')?.length, 1);
    assert.equal(getCachedDirectoryEntries(rootHandle, 'Fotos')?.length, 1);

    invalidateDirectoryCache(rootHandle, 'Docs');
    assert.equal(getCachedDirectoryEntries(rootHandle, 'Docs'), null);
    assert.equal(getCachedDirectoryEntries(rootHandle, 'Fotos')?.length, 1);

    invalidateDirectoryCache(rootHandle);
    assert.equal(getCachedDirectoryEntries(rootHandle, 'Fotos'), null);
  });
});


/** Stands for the installed app moving a whole folder with the operating system. */
function fakeSystemFolderMover(rootNode: MemDirNode) {
  const moved: string[] = [];
  const parentOf = (target: MemNode, dir: MemDirNode): MemDirNode | null => {
    for (const child of dir.children.values()) {
      if (child === target) return dir;
      const found = child.kind === 'directory' ? parentOf(target, child) : null;
      if (found) return found;
    }
    return null;
  };
  setNativeDirectoryMover(async (source, targetParent, name) => {
    const node = (source as unknown as { __node: MemDirNode }).__node;
    const dest = (targetParent as unknown as { __node: MemDirNode }).__node;
    parentOf(node, rootNode)!.children.delete(node.name);
    node.name = name;
    dest.children.set(name, node);
    moved.push(name);
    return true;
  });
  return moved;
}

describe('pastas no app instalado (o navegador não move pastas)', () => {
  async function seed() {
    const fs = createMemoryFsRoot('HD', { folderMove: false });
    await createFolderInDirectory(fs.rootHandle, '', 'Fotos');
    await createFolderInDirectory(fs.rootHandle, '', 'Arquivo');
    const dir = await fs.rootHandle.getDirectoryHandle('Fotos');
    const writable = await (await dir.getFileHandle('praia.jpg', { create: true })).createWritable();
    await writable.write('JPG');
    await writable.close();
    const original = fs.rootNode.children.get('Fotos')!;
    const entry = (await listDirectoryEntries(fs.rootHandle, '')).find((e) => e.name === 'Fotos')!;
    return { ...fs, original, entry };
  }
  const nodeAt = (root: MemDirNode, path: string): MemNode | undefined =>
    path.split('/').reduce<MemNode | undefined>((node, part) => (node?.kind === 'directory' ? node.children.get(part) : undefined), root);

  afterEach(() => setNativeDirectoryMover(null));

  it('renomeia a pasta de uma vez', async () => {
    const { rootHandle, rootNode, original, entry } = await seed();
    fakeSystemFolderMover(rootNode);
    const renamed = await renameEntryInDirectory(rootHandle, entry, 'Viagem');
    assert.equal(renamed.path, 'Viagem');
    assert.equal(nodeAt(rootNode, 'Viagem'), original);
  });

  it('troca só maiúsculas no nome da pasta', async () => {
    const { rootHandle, rootNode, original, entry } = await seed();
    fakeSystemFolderMover(rootNode);
    await renameEntryInDirectory(rootHandle, entry, 'fotos');
    assert.equal(nodeAt(rootNode, 'fotos'), original);
    assert.equal(nodeAt(rootNode, 'Fotos'), undefined);
  });

  it('move a pasta sem copiar os arquivos', async () => {
    const { rootHandle, rootNode, original, entry } = await seed();
    fakeSystemFolderMover(rootNode);
    const result = await moveOrCopyEntryToDirectory(rootHandle, entry, 'Arquivo', 'move');
    assert.equal(result.path, 'Arquivo/Fotos');
    assert.equal(nodeAt(rootNode, 'Arquivo/Fotos'), original);
    assert.equal(nodeAt(rootNode, 'Fotos'), undefined);
  });

  it('manda a pasta para a lixeira e restaura sem copiar', async () => {
    const { rootHandle, rootNode, original, entry } = await seed();
    fakeSystemFolderMover(rootNode);
    const meta = await moveEntryToTrash(rootHandle, entry);
    assert.equal(nodeAt(rootNode, `.localdrive_trash/${meta.id}/Fotos`), original);
    assert.equal(nodeAt(rootNode, 'Fotos'), undefined);
    await restoreTrashEntry(rootHandle, meta);
    assert.equal(nodeAt(rootNode, 'Fotos'), original);
  });

  it('continua pelo caminho antigo quando o sistema não consegue mover', async () => {
    const { rootHandle, rootNode, original, entry } = await seed();
    setNativeDirectoryMover(async () => false);
    await moveEntryToTrash(rootHandle, entry);
    assert.equal(nodeAt(rootNode, 'Fotos'), undefined);
    assert.notEqual(nodeAt(rootNode, '.localdrive_trash'), original);
  });
});

describe('índice da busca em um HD grande', () => {
  async function hd() {
    const { rootHandle } = createMemoryFsRoot('HD');
    const many = await rootHandle.getDirectoryHandle('Fotos', { create: true });
    for (let i = 0; i < 3500; i++) await many.getFileHandle(`f${i}.jpg`, { create: true });
    let dir = rootHandle;
    for (const name of ['1', '2', '3', '4', '5', '6', '7', '8']) dir = await dir.getDirectoryHandle(name, { create: true });
    await dir.getFileHandle('no-fundo.txt', { create: true });
    return rootHandle;
  }

  it('passa de 3.000 itens e de 5 níveis de pastas', async () => {
    const all = await indexDirectoryRecursive(await hd());
    assert.equal(all.filter((e) => e.parentPath === 'Fotos').length, 3500);
    assert.ok(all.some((e) => e.name === 'no-fundo.txt'));
  });

  it('usa a leitura do sistema, uma vez por pasta, quando existe', async () => {
    const asked: string[] = [];
    const all = await indexDirectoryRecursive(await hd(), {
      metadataFor: async (dirPath) => {
        asked.push(dirPath);
        return dirPath === 'Fotos' ? new Map([['f0.jpg', { size: 123, lastModified: 456 }]]) : null;
      },
    });
    const first = all.find((e) => e.path === 'Fotos/f0.jpg')!;
    assert.deepEqual([first.size, first.lastModified], [123, 456]);
    assert.equal(asked.filter((p) => p === 'Fotos').length, 1);
  });

  it('guarda o que está mais perto da raiz quando o limite é atingido', async () => {
    const root = await hd();
    await root.getFileHandle('na-raiz.txt', { create: true });
    const some = await indexDirectoryRecursive(root, { maxEntries: 20 });
    assert.equal(some.length, 20);
    assert.ok(some.some((e) => e.path === 'na-raiz.txt'));
    assert.ok(some.some((e) => e.path === '1/2'));
  });
});

describe('arquivo grande copiado pelo sistema (app instalado)', () => {
  const SIZE = 17 * 1024 * 1024;
  async function seed() {
    const { rootHandle } = createMemoryFsRoot('HD');
    await createFolderInDirectory(rootHandle, '', 'Destino');
    const writable = await (await rootHandle.getFileHandle('filme.mkv', { create: true })).createWritable();
    await writable.write(new Uint8Array(SIZE));
    await writable.close();
    const entry = (await listDirectoryEntries(rootHandle, '')).find((e) => e.name === 'filme.mkv')!;
    const dest = await rootHandle.getDirectoryHandle('Destino');
    return { rootHandle, entry, dest };
  }
  const writeCopy = async (dir: ExtendedFileSystemDirectoryHandle, name: string) => {
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(new Uint8Array(SIZE));
    await writable.close();
  };
  afterEach(() => setNativeFileCopier(null));

  it('usa o sistema e mostra o andamento', async () => {
    const { rootHandle, entry, dest } = await seed();
    setNativeFileCopier(async (_source, targetDir, name, options) => {
      options?.onProgress?.(SIZE / 2);
      await writeCopy(targetDir, name);
      options?.onProgress?.(SIZE / 2);
      return true;
    });
    const steps: number[] = [];
    await moveOrCopyEntryToDirectory(rootHandle, entry, 'Destino', 'copy', { onBytesDelta: (n) => steps.push(n) });
    assert.deepEqual(steps, [SIZE / 2, SIZE / 2]);
    assert.equal((await (await dest.getFileHandle('filme.mkv')).getFile()).size, SIZE);
  });

  it('cancelar não volta a copiar pelo outro caminho', async () => {
    const { rootHandle, entry, dest } = await seed();
    const controller = new AbortController();
    setNativeFileCopier(async () => {
      controller.abort();
      return false;
    });
    await assert.rejects(
      moveOrCopyEntryToDirectory(rootHandle, entry, 'Destino', 'copy', { signal: controller.signal }),
      { name: 'AbortError' }
    );
    assert.equal(await entryExistsInDirectory(dest, 'filme.mkv'), false);
  });

  it('se o sistema falha no meio, a contagem não soma duas vezes', async () => {
    const { rootHandle, entry } = await seed();
    setNativeFileCopier(async (_source, _dir, _name, options) => {
      options?.onProgress?.(1024);
      return false;
    });
    let total = 0;
    await moveOrCopyEntryToDirectory(rootHandle, entry, 'Destino', 'copy', { onBytesDelta: (n) => (total += n) });
    assert.equal(total, SIZE);
  });
});
