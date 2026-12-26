import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { ExtendedFileSystemDirectoryHandle } from '../src/types/files';
import { createDefaultData, newCard, ORGANIZER_FILE, upsertCard } from '../src/utils/organizer';
import { deriveLock, encryptText, OrganizerLockedError } from '../src/utils/organizerCrypto';
import {
  deleteAttachment,
  inspectDriveOrganizerFolder,
  makeDriveOrganizerFolder,
  makeLocalOrganizerFolder,
  organizerFolderStorageKey,
  organizerIsLocked,
  readAttachment,
  readOrganizer,
  saveAttachment,
  writeOrganizer,
} from '../src/services/organizerStore';

interface MemFile {
  kind: 'file';
  name: string;
  bytes: Uint8Array;
  type: string;
  lastModified: number;
}

interface MemDir {
  kind: 'directory';
  name: string;
  entries: Map<string, MemFile | MemDir>;
}

function makeMemFileHandle(file: MemFile) {
  return {
    kind: 'file' as const,
    name: file.name,
    async getFile() {
      const copy = new Uint8Array(file.bytes.byteLength);
      copy.set(file.bytes);
      return new File([copy], file.name, {
        type: file.type,
        lastModified: file.lastModified,
      });
    },
    async createWritable() {
      const chunks: Uint8Array[] = [];
      return {
        async write(data: string | Blob | ArrayBuffer | Uint8Array) {
          if (typeof data === 'string') {
            chunks.push(new TextEncoder().encode(data));
          } else if (data instanceof Blob) {
            chunks.push(new Uint8Array(await data.arrayBuffer()));
          } else if (data instanceof Uint8Array) {
            chunks.push(data);
          } else {
            chunks.push(new Uint8Array(data));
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
          file.bytes = merged;
          file.lastModified = Date.now();
        },
      };
    },
  };
}

function makeMemDirHandle(dir: MemDir): ExtendedFileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name: dir.name,
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      const existing = dir.entries.get(name);
      if (existing) {
        if (existing.kind !== 'file') {
          throw new DOMException('Type mismatch', 'TypeMismatchError');
        }
        return makeMemFileHandle(existing);
      }
      if (!opts?.create) {
        throw new DOMException(`File not found: ${name}`, 'NotFoundError');
      }
      const created: MemFile = {
        kind: 'file',
        name,
        bytes: new Uint8Array(0),
        type: 'application/octet-stream',
        lastModified: Date.now(),
      };
      dir.entries.set(name, created);
      return makeMemFileHandle(created);
    },
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      const existing = dir.entries.get(name);
      if (existing) {
        if (existing.kind !== 'directory') {
          throw new DOMException('Type mismatch', 'TypeMismatchError');
        }
        return makeMemDirHandle(existing);
      }
      if (!opts?.create) {
        throw new DOMException(`Directory not found: ${name}`, 'NotFoundError');
      }
      const created: MemDir = { kind: 'directory', name, entries: new Map() };
      dir.entries.set(name, created);
      return makeMemDirHandle(created);
    },
    async removeEntry(name: string) {
      if (!dir.entries.has(name)) {
        throw new DOMException(`Missing: ${name}`, 'NotFoundError');
      }
      dir.entries.delete(name);
    },
    async *values() {
      for (const entry of dir.entries.values()) {
        yield entry.kind === 'file'
          ? makeMemFileHandle(entry)
          : makeMemDirHandle(entry);
      }
    },
  } as unknown as ExtendedFileSystemDirectoryHandle;
}

function createMemoryRoot(name = 'MeuOrganizador'): {
  root: MemDir;
  handle: ExtendedFileSystemDirectoryHandle;
} {
  const root: MemDir = { kind: 'directory', name, entries: new Map() };
  return { root, handle: makeMemDirHandle(root) };
}

describe('organizerStore: folder descriptors & local storage lifecycle', () => {
  it('builds distinct descriptors and storage keys for local vs Google Drive folders', () => {
    const { handle } = createMemoryRoot('Estudos');
    const local = makeLocalOrganizerFolder(handle);
    const drive = makeDriveOrganizerFolder('folder-abc-123', 'Estudos', 'drive-1');

    assert.equal(local.kind, 'local');
    assert.equal(drive.kind, 'gdrive');
    assert.equal(organizerFolderStorageKey(local), 'Estudos');
    assert.equal(organizerFolderStorageKey(drive), 'gdrive:folder-abc-123');
    assert.notEqual(organizerFolderStorageKey(local), organizerFolderStorageKey(drive));
  });

  it('creates, writes, reads, and restores corrupted local organizer from daily backup', async () => {
    const { root, handle } = createMemoryRoot('OrgLocal');
    const folder = makeLocalOrganizerFolder(handle);

    const initial = await readOrganizer(folder);
    assert.equal(initial.created, true);
    assert.equal(initial.restoredFromBackup, null);
    assert.ok(root.entries.has(ORGANIZER_FILE));
    assert.ok(root.entries.has('calendario.ics'));
    assert.ok(root.entries.has('backups'));

    const board = initial.data.boards[0];
    const updated = upsertCard(
      initial.data,
      newCard(board.id, board.columns[0].id, { title: 'Revisar Direito Penal' }),
      2000
    );
    await writeOrganizer(folder, updated);

    const reloaded = await readOrganizer(folder);
    assert.equal(reloaded.created, false);
    assert.equal(reloaded.data.cards.length, 1);
    assert.equal(reloaded.data.cards[0].title, 'Revisar Direito Penal');

    // Corrupt main organizador.json -> automatic restoration from backups/
    const mainFile = root.entries.get(ORGANIZER_FILE) as MemFile;
    mainFile.bytes = new TextEncoder().encode('{corrupted json!!!');

    const restored = await readOrganizer(folder);
    assert.ok(restored.restoredFromBackup?.startsWith('organizador-'));
    assert.equal(restored.data.cards.length, 1);
    assert.equal(restored.data.cards[0].title, 'Revisar Direito Penal');
    assert.ok(
      Array.from(root.entries.keys()).some((k) => k.startsWith('organizador.danificado-'))
    );
  });

  it('locks and unlocks encrypted organizer files and removes plaintext calendario.ics', async () => {
    const { root, handle } = createMemoryRoot('OrgCofre');
    const folder = makeLocalOrganizerFolder(handle);

    const lock = await deriveLock('senha-forte-123', undefined, 1000);
    const data = createDefaultData(5000);
    await writeOrganizer(folder, data, lock);

    assert.equal(await organizerIsLocked(folder), true);
    assert.equal(root.entries.has('calendario.ics'), false);

    await assert.rejects(
      () => readOrganizer(folder),
      (err: unknown) => err instanceof OrganizerLockedError
    );

    const unlocked = await readOrganizer(folder, 'senha-forte-123');
    assert.ok(unlocked.lock);
    assert.equal(unlocked.data.boards.length, 1);
  });

  it('saves, deduplicates, reads, deletes attachments and blocks path traversal', async () => {
    const { handle } = createMemoryRoot('OrgAnexos');
    const folder = makeLocalOrganizerFolder(handle);

    const f1 = new File(['primeira versao'], 'resumo.txt', { type: 'text/plain' });
    const f2 = new File(['segunda versao'], 'resumo.txt', { type: 'text/plain' });

    const p1 = await saveAttachment(folder, 'card-1', f1);
    const p2 = await saveAttachment(folder, 'card-1', f2);

    assert.equal(p1, 'anexos/card-1/resumo.txt');
    assert.equal(p2, 'anexos/card-1/resumo (2).txt');

    const read1 = await readAttachment(folder, p1);
    const read2 = await readAttachment(folder, p2);
    assert.equal(await read1.text(), 'primeira versao');
    assert.equal(await read2.text(), 'segunda versao');

    await deleteAttachment(folder, p1);
    await assert.rejects(() => readAttachment(folder, p1));

    await assert.rejects(() => readAttachment(folder, '../segredo.txt'), /Caminho inválido/);
  });
});

describe('organizerStore: Google Drive folder inspection', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('detects existing plain and encrypted organizador.json in a Google Drive folder', async () => {
    const plainContent = JSON.stringify(createDefaultData(1000));
    const lock = await deriveLock('segredo-drive', undefined, 1000);
    const encryptedContent = await encryptText(lock, plainContent);

    let mode: 'plain' | 'locked' | 'backup' | 'empty' = 'plain';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('/drive/v3/files?')) {
        const parsed = new URL(url);
        const q = parsed.searchParams.get('q') || '';

        if (q.includes(`name = '${ORGANIZER_FILE}'`)) {
          if (mode === 'plain' || mode === 'locked') {
            return new Response(
              JSON.stringify({
                files: [
                  {
                    id: 'file-org-1',
                    name: ORGANIZER_FILE,
                    mimeType: 'application/json',
                    modifiedTime: '2026-12-18T10:00:00.000Z',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify({ files: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (q.includes("name contains 'LocalDrive_Organizador'")) {
          if (mode === 'backup') {
            return new Response(
              JSON.stringify({
                files: [
                  {
                    id: 'file-bak-1',
                    name: 'LocalDrive_Organizador_2026-12-17.json',
                    mimeType: 'application/json',
                    modifiedTime: '2026-12-17T08:30:00.000Z',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify({ files: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (url.includes('/drive/v3/files/file-org-1?alt=media')) {
        return new Response(mode === 'locked' ? encryptedContent : plainContent, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    mode = 'plain';
    const plainRes = await inspectDriveOrganizerFolder('drv-folder-1', 'fake-token');
    assert.equal(plainRes.hasOrganizerFile, true);
    assert.equal(plainRes.organizerFileLocked, false);
    assert.equal(plainRes.backupJsonFileName, null);
    assert.equal(plainRes.modifiedTime, Date.parse('2026-12-18T10:00:00.000Z'));

    mode = 'locked';
    const lockedRes = await inspectDriveOrganizerFolder('drv-folder-1', 'fake-token');
    assert.equal(lockedRes.hasOrganizerFile, true);
    assert.equal(lockedRes.organizerFileLocked, true);

    mode = 'backup';
    const backupRes = await inspectDriveOrganizerFolder('drv-folder-1', 'fake-token');
    assert.equal(backupRes.hasOrganizerFile, false);
    assert.equal(backupRes.organizerFileLocked, false);
    assert.equal(backupRes.backupJsonFileName, 'LocalDrive_Organizador_2026-12-17.json');

    mode = 'empty';
    const emptyRes = await inspectDriveOrganizerFolder('drv-folder-1', 'fake-token');
    assert.equal(emptyRes.hasOrganizerFile, false);
    assert.equal(emptyRes.backupJsonFileName, null);
    assert.equal(emptyRes.modifiedTime, null);
  });
});
