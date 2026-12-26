import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import type { ExtendedFileSystemDirectoryHandle, LocalEntry } from '../src/types/files';
import {
  calculateDirectoryHandleStats,
  calculateFolderStatsFromIndex,
  calculateFoldersStatsBatch,
  formatFolderItemCount,
} from '../src/utils/folderSizeCalc';
import {
  buildVirtualZipTree,
  collectVirtualZipFilesToExtract,
  isZipFileName,
  listVirtualZipEntries,
  makeZipVirtualEntryPath,
  parseZipVirtualEntryPath,
} from '../src/utils/zipVirtualFs';
import {
  advanceTypeAheadBuffer,
  findTypeAheadMatch,
  normalizeTypeAheadText,
} from '../src/utils/typeAhead';

function makeEntry(partial: Partial<LocalEntry> & Pick<LocalEntry, 'path' | 'name' | 'kind'>): LocalEntry {
  const parts = partial.path.split('/');
  parts.pop();
  return {
    parentPath: parts.join('/'),
    extension: partial.kind === 'file' ? partial.name.split('.').pop() || '' : '',
    category: partial.kind === 'directory' ? 'folder' : 'other',
    editorKind: 'unsupported',
    size: 0,
    lastModified: 1700000000000,
    mimeType: '',
    ...partial,
  };
}

function makeFakeDirHandle(
  name: string,
  children: Array<
    | { kind: 'file'; name: string; size: number }
    | { kind: 'directory'; handle: ExtendedFileSystemDirectoryHandle }
  >
): ExtendedFileSystemDirectoryHandle {
  const handles = children.map((child) => {
    if (child.kind === 'file') {
      return {
        kind: 'file' as const,
        name: child.name,
        getFile: async () => ({ size: child.size } as File),
      };
    }
    return child.handle;
  });

  return {
    kind: 'directory',
    name,
    async *values() {
      for (const h of handles) {
        yield h;
      }
    },
  } as unknown as ExtendedFileSystemDirectoryHandle;
}

describe('folderSizeCalc: index & async directory handle calculations', () => {
  it('computes recursive folder bytes and item counts from flat indexedEntries', () => {
    const entries: LocalEntry[] = [
      makeEntry({ path: 'Docs', name: 'Docs', kind: 'directory' }),
      makeEntry({ path: 'Docs/Sub', name: 'Sub', kind: 'directory' }),
      makeEntry({ path: 'Docs/a.pdf', name: 'a.pdf', kind: 'file', size: 1200 }),
      makeEntry({ path: 'Docs/Sub/b.txt', name: 'b.txt', kind: 'file', size: 800 }),
      makeEntry({ path: 'Empty', name: 'Empty', kind: 'directory' }),
      makeEntry({ path: '.localdrive_trash/old.txt', name: 'old.txt', kind: 'file', size: 9999 }),
    ];

    const stats = calculateFolderStatsFromIndex(entries);
    assert.deepEqual(stats.get('Docs'), {
      bytes: 2000,
      fileCount: 2,
      folderCount: 1,
      exact: true,
    });
    assert.deepEqual(stats.get('Docs/Sub'), {
      bytes: 800,
      fileCount: 1,
      folderCount: 0,
      exact: true,
    });
    assert.deepEqual(stats.get('Empty'), {
      bytes: 0,
      fileCount: 0,
      folderCount: 0,
      exact: true,
    });
    assert.equal(stats.has('.localdrive_trash'), false);

    assert.equal(formatFolderItemCount(stats.get('Empty')!), 'Vazia');
    assert.equal(formatFolderItemCount(stats.get('Docs/Sub')!), '1 item');
    assert.equal(formatFolderItemCount(stats.get('Docs')!), '3 itens');
  });

  it('traverses nested FileSystemDirectoryHandle trees asynchronously and respects AbortSignal', async () => {
    const nested = makeFakeDirHandle('Nested', [
      { kind: 'file', name: 'deep.bin', size: 4096 },
    ]);
    const trash = makeFakeDirHandle('.localdrive_trash', [
      { kind: 'file', name: 'ignored.bin', size: 50000 },
    ]);
    const root = makeFakeDirHandle('Projetos', [
      { kind: 'file', name: 'readme.md', size: 1024 },
      { kind: 'directory', handle: nested },
      { kind: 'directory', handle: trash },
    ]);

    const result = await calculateDirectoryHandleStats(root, { yieldEvery: 2 });
    assert.deepEqual(result, {
      bytes: 5120,
      fileCount: 2,
      folderCount: 1,
      exact: true,
    });

    const controller = new AbortController();
    controller.abort();
    const aborted = await calculateDirectoryHandleStats(root, {
      signal: controller.signal,
    });
    assert.equal(aborted.bytes, 0);
    assert.equal(aborted.fileCount, 0);
  });

  it('computes folder batch statistics and invokes incremental callback', async () => {
    const dirA = makeFakeDirHandle('Alpha', [{ kind: 'file', name: 'one.txt', size: 300 }]);
    const dirB = makeFakeDirHandle('Beta', [{ kind: 'file', name: 'two.txt', size: 700 }]);
    const entries: LocalEntry[] = [
      makeEntry({ path: 'Alpha', name: 'Alpha', kind: 'directory', handle: dirA }),
      makeEntry({ path: 'Beta', name: 'Beta', kind: 'directory', handle: dirB }),
    ];

    const updates: string[] = [];
    const map = await calculateFoldersStatsBatch(entries, {
      onFolderComputed: (path) => updates.push(path),
    });

    assert.equal(map.get('Alpha')?.bytes, 300);
    assert.equal(map.get('Beta')?.bytes, 700);
    assert.ok(updates.includes('Alpha'));
    assert.ok(updates.includes('Beta'));
  });
});

describe('zipVirtualFs: inline ZIP archive browsing & extraction', () => {
  it('parses archive paths, skips macOS metadata clutter, and lists virtual LocalEntry items', async () => {
    assert.equal(isZipFileName('backup.ZIP'), true);
    assert.equal(isZipFileName('document.pdf'), false);

    const vPath = makeZipVirtualEntryPath('Docs/pack.zip', 'src/index.ts');
    assert.deepEqual(parseZipVirtualEntryPath(vPath), {
      archivePath: 'Docs/pack.zip',
      innerPath: 'src/index.ts',
    });
    assert.equal(parseZipVirtualEntryPath('Docs/regular.txt'), null);

    const zip = new JSZip();
    zip.file('notes.txt', 'hello world');
    zip.file('src/app.ts', 'export const x = 1;');
    zip.file('src/utils/math.ts', 'export const add = (a: number, b: number) => a + b;');
    zip.file('__MACOSX/._notes.txt', 'junk');
    zip.file('src/.DS_Store', 'junk');

    // Re-load from generated buffer so JSZip populates _data.uncompressedSize accurately
    const rawBuffer = await zip.generateAsync({ type: 'arraybuffer' });
    const reloaded = await JSZip.loadAsync(rawBuffer);
    const loaded = buildVirtualZipTree(reloaded, 'Docs/pack.zip', 'pack.zip');

    assert.equal(loaded.totalFiles, 3);
    assert.ok(loaded.totalBytes > 0);

    // Root lists folder 'src' before file 'notes.txt'
    const rootEntries = listVirtualZipEntries(loaded, '');
    assert.equal(rootEntries.length, 2);
    assert.equal(rootEntries[0].name, 'src');
    assert.equal(rootEntries[0].kind, 'directory');
    assert.equal(rootEntries[1].name, 'notes.txt');
    assert.equal(rootEntries[1].kind, 'file');
    assert.ok(rootEntries[1].externalFileLoader);

    const loadedFile = await rootEntries[1].externalFileLoader!();
    assert.equal(loadedFile.name, 'notes.txt');
    assert.equal(await loadedFile.text(), 'hello world');

    // Subfolder listing and recursive extraction collection
    const srcEntries = listVirtualZipEntries(loaded, 'src');
    assert.deepEqual(
      srcEntries.map((e) => e.name),
      ['utils', 'app.ts']
    );

    const extractedSrc = collectVirtualZipFilesToExtract(loaded, 'src');
    assert.deepEqual(
      extractedSrc.map((e) => e.relativeName).sort(),
      ['src/app.ts', 'src/utils/math.ts']
    );

    const extractedSingle = collectVirtualZipFilesToExtract(loaded, 'notes.txt');
    assert.deepEqual(
      extractedSingle.map((e) => e.relativeName),
      ['notes.txt']
    );
  });
});

describe('typeAhead: instant keyboard jump & repeated-letter cycling', () => {
  const items = [
    { id: '1', name: 'Áudio Final.mp3' },
    { id: '2', name: 'Relatório 2025.pdf' },
    { id: '3', name: 'Resumo Executivo.docx' },
    { id: '4', name: 'Planilha Orçamento.xlsx' },
  ];

  it('normalizes accents and matches prefix before substring fallback', () => {
    assert.equal(normalizeTypeAheadText('  Áudio  '), 'audio');
    assert.equal(findTypeAheadMatch(items, 'aud')?.id, '1');
    assert.equal(findTypeAheadMatch(items, 'rel')?.id, '2');
    assert.equal(findTypeAheadMatch(items, 'orcamento')?.id, '4');
    assert.equal(findTypeAheadMatch(items, 'zzzz'), null);
  });

  it('cycles through items starting with the same letter when tapped repeatedly', () => {
    const first = findTypeAheadMatch(items, 'r', null, false);
    assert.equal(first?.id, '2');

    const second = findTypeAheadMatch(items, 'r', first!.id, true);
    assert.equal(second?.id, '3');

    const wrapped = findTypeAheadMatch(items, 'r', second!.id, true);
    assert.equal(wrapped?.id, '2');
  });

  it('advances buffer, detects repeated single char, and resets after timeout', () => {
    const step1 = advanceTypeAheadBuffer('', 0, 'r', 1000);
    assert.deepEqual(step1, { buffer: 'r', cycleSingleChar: false });

    const step2 = advanceTypeAheadBuffer(step1.buffer, 1000, 'r', 1200);
    assert.deepEqual(step2, { buffer: 'r', cycleSingleChar: true });

    const step3 = advanceTypeAheadBuffer(step1.buffer, 1000, 'e', 1300);
    assert.deepEqual(step3, { buffer: 're', cycleSingleChar: false });

    const expired = advanceTypeAheadBuffer(step3.buffer, 1300, 'p', 2500, 900);
    assert.deepEqual(expired, { buffer: 'p', cycleSingleChar: false });
  });
});
