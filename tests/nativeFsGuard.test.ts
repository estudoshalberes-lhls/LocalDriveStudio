import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// The guard is plain CommonJS (loaded by the Electron main process), so the
// test reaches it through createRequire instead of an ESM import.
const require = createRequire(import.meta.url);
const guard = require('../desktop/nativeFsGuard.cjs');

function makeTree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-native-guard-'));
  const root = path.join(base, 'conectada');
  const outside = path.join(base, 'fora');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(root, 'sub', 'a.txt'), 'dentro');
  fs.writeFileSync(path.join(outside, 'segredo.txt'), 'fora');
  let linksWork = true;
  try {
    fs.symlinkSync(outside, path.join(root, 'atalho-pasta'), 'junction');
    fs.symlinkSync(path.join(outside, 'segredo.txt'), path.join(root, 'atalho-arquivo.txt'));
    fs.symlinkSync(path.join(root, 'sub', 'a.txt'), path.join(root, 'atalho-interno.txt'));
    fs.symlinkSync(path.join(root, 'nao-existe.txt'), path.join(root, 'atalho-quebrado.txt'));
  } catch {
    linksWork = false;
  }
  return { base, root, outside, linksWork };
}

describe('nativeFsGuard isInside', () => {
  it('accepts the root and children, refuses siblings with a shared prefix', () => {
    assert.equal(guard.isInside('/dados/pasta', '/dados/pasta'), true);
    assert.equal(guard.isInside('/dados/pasta/a.txt', '/dados/pasta'), true);
    assert.equal(guard.isInside('/dados/pasta2/a.txt', '/dados/pasta'), false);
    assert.equal(guard.isInside('/dados/pasta/../outra', '/dados/pasta'), false);
    assert.equal(guard.isInside('/dados/pasta/..arquivo', '/dados/pasta'), true);
    assert.equal(guard.isInside('/qualquer', '/'), true);
  });

  it('folds case on Windows paths', () => {
    assert.equal(guard.isInside('C:\\Dados\\Pasta\\a.txt', 'c:\\dados\\pasta', 'win32'), true);
    assert.equal(guard.isInside('D:\\Dados\\a.txt', 'C:\\Dados', 'win32'), false);
    assert.equal(guard.samePath('C:\\Dados\\', 'c:\\dados', 'win32'), true);
  });
});

describe('nativeFsGuard resolveApprovedPath', () => {
  it('resolves existing items and the root itself', async () => {
    const { root } = makeTree();
    const file = await guard.resolveApprovedPath(path.join(root, 'sub', 'a.txt'), [root]);
    assert.equal(file.path, fs.realpathSync.native(path.join(root, 'sub', 'a.txt')));
    assert.equal(file.exists, true);
    const rootItself = await guard.resolveApprovedPath(root, [root]);
    assert.equal(rootItself.isRoot, true);
  });

  it('refuses the connected root when allowRoot is false (remove/rename)', async () => {
    const { root } = makeTree();
    await assert.rejects(guard.resolveApprovedPath(root, [root], { allowRoot: false }), /pasta conectada/);
    await assert.rejects(
      guard.resolveApprovedPath(path.join(root, 'sub', '..'), [root], { allowRoot: false }),
      /pasta conectada/
    );
  });

  it('refuses paths outside every connected folder', async () => {
    const { root, outside } = makeTree();
    await assert.rejects(guard.resolveApprovedPath(path.join(outside, 'segredo.txt'), [root]), /Acesso negado/);
    await assert.rejects(guard.resolveApprovedPath(path.join(root, '..', 'fora', 'novo.txt'), [root], { mustExist: false }), /Acesso negado/);
    await assert.rejects(guard.resolveApprovedPath('relativo/a.txt', [root]), /inválido/);
    await assert.rejects(guard.resolveApprovedPath(path.join(root, 'sumiu.txt'), [root]), /não foi encontrado/);
  });

  it('does not let a symlink/junction escape the connected folder', async (t) => {
    const { root, linksWork } = makeTree();
    if (!linksWork) return t.skip('symlinks unavailable');
    await assert.rejects(guard.resolveApprovedPath(path.join(root, 'atalho-pasta', 'segredo.txt'), [root]), /Acesso negado/);
    await assert.rejects(guard.resolveApprovedPath(path.join(root, 'atalho-arquivo.txt'), [root]), /Acesso negado/);
    // New file through a linked folder is refused via the ancestor check.
    await assert.rejects(
      guard.resolveApprovedPath(path.join(root, 'atalho-pasta', 'novo.txt'), [root], { mustExist: false }),
      /Acesso negado/
    );
    // A link that stays inside is fine and resolves to its real target.
    const internal = await guard.resolveApprovedPath(path.join(root, 'atalho-interno.txt'), [root]);
    assert.equal(internal.path, fs.realpathSync.native(path.join(root, 'sub', 'a.txt')));
    assert.equal(internal.isSymlink, true);
  });

  it('treats the link itself as the item when followFinalSymlink is false', async (t) => {
    const { root, linksWork } = makeTree();
    if (!linksWork) return t.skip('symlinks unavailable');
    // Rename/remove of a link pointing outside touches only the link.
    const link = await guard.resolveApprovedPath(path.join(root, 'atalho-arquivo.txt'), [root], { followFinalSymlink: false });
    assert.equal(link.path, path.join(fs.realpathSync.native(root), 'atalho-arquivo.txt'));
    assert.equal(link.isSymlink, true);
    // A broken link still "exists" as a destination (conflict, not overwrite).
    const broken = await guard.resolveApprovedPath(path.join(root, 'atalho-quebrado.txt'), [root], {
      mustExist: false,
      followFinalSymlink: false,
    });
    assert.equal(broken.exists, true);
  });

  it('approves new items under existing and not-yet-existing parents', async () => {
    const { root } = makeTree();
    const inExisting = await guard.resolveApprovedPath(path.join(root, 'sub', 'novo.txt'), [root], { mustExist: false });
    assert.equal(inExisting.exists, false);
    assert.equal(inExisting.path, path.join(fs.realpathSync.native(root), 'sub', 'novo.txt'));
    const nested = await guard.resolveApprovedPath(path.join(root, 'x', 'y', 'novo.txt'), [root], { mustExist: false });
    assert.deepEqual(nested.missingParts, ['x', 'y', 'novo.txt']);
    assert.equal(nested.existingAncestor, fs.realpathSync.native(root));
  });
});

describe('nativeFsGuard ensureApprovedDirectory', () => {
  it('creates missing parents inside the root and is idempotent', async () => {
    const { root } = makeTree();
    const created = await guard.ensureApprovedDirectory(path.join(root, 'nova', 'profunda'), [root]);
    assert.equal(created, path.join(fs.realpathSync.native(root), 'nova', 'profunda'));
    assert.equal(fs.statSync(created).isDirectory(), true);
    assert.equal(await guard.ensureApprovedDirectory(path.join(root, 'nova'), [root]), path.join(fs.realpathSync.native(root), 'nova'));
    assert.equal(await guard.ensureApprovedDirectory(root, [root]), fs.realpathSync.native(root));
  });

  it('refuses to create through a symlink or over a file', async (t) => {
    const { root, outside, linksWork } = makeTree();
    await assert.rejects(guard.ensureApprovedDirectory(path.join(root, 'sub', 'a.txt'), [root]), /Já existe um arquivo/);
    if (!linksWork) return t.skip('symlinks unavailable');
    await assert.rejects(guard.ensureApprovedDirectory(path.join(root, 'atalho-pasta', 'nova'), [root]), /Acesso negado/);
    assert.equal(fs.existsSync(path.join(outside, 'nova')), false);
  });
});

describe('nativeFsGuard listDirectory', () => {
  it('reports symlinks without following them', async (t) => {
    const { root, linksWork } = makeTree();
    const entries = await guard.listDirectory(fs.realpathSync.native(root));
    const byName = new Map<string, any>(entries.map((e: any) => [e.name, e]));
    assert.equal(byName.get('sub').kind, 'directory');
    if (!linksWork) return t.skip('symlinks unavailable');
    // A junction to a folder is not reported as a directory.
    assert.equal(byName.get('atalho-pasta').kind, 'file');
    assert.equal(byName.get('atalho-pasta').isSymlink, true);
    assert.equal(byName.get('atalho-arquivo.txt').isSymlink, true);
    assert.equal(byName.get('atalho-arquivo.txt').size, 0);
  });

  it('gives dates cut to the millisecond, as the browser File.lastModified does', async () => {
    const { root } = makeTree();
    const file = path.join(root, 'sub', 'a.txt');
    fs.utimesSync(file, 1700000000.1237, 1700000000.1237);
    const [entry] = await guard.listDirectory(fs.realpathSync.native(path.join(root, 'sub')));
    assert.equal(entry.lastModified, Math.floor(fs.statSync(file).mtimeMs));
  });

  it('caps the number of entries', async () => {
    const { root } = makeTree();
    await assert.rejects(guard.listDirectory(fs.realpathSync.native(root), { limit: 1 }), /mais de 1 itens/);
  });

  it('mapWithConcurrency preserves order and bounds parallelism', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await guard.mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n: number) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return n * 10;
    });
    assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
    assert.equal(peak, 2);
  });
});

describe('nativeFsGuard archive entries', () => {
  it('only allows the extensions the UI promises', () => {
    for (const ok of ['a.zip', 'a.RAR', 'a.7z', 'a.tar', 'a.tgz', 'a.tar.gz']) {
      assert.notEqual(guard.archiveExtension(ok), '', ok);
    }
    for (const bad of ['a.gz', 'a.exe', 'a.zip.exe', 'sem-extensao', 'a.tar.bz2']) {
      assert.equal(guard.archiveExtension(bad), '', bad);
    }
    assert.equal(guard.archiveExtension('backup.TAR.GZ'), '.tar.gz');
  });

  it('accepts normal entries and normalizes separators', () => {
    assert.equal(guard.validateArchiveEntry('pasta/arquivo.txt'), 'pasta/arquivo.txt');
    assert.equal(guard.validateArchiveEntry('pasta\\arquivo.txt'), 'pasta/arquivo.txt');
    assert.equal(guard.validateArchiveEntry('./pasta/'), 'pasta');
    assert.equal(guard.validateArchiveEntry('./'), '');
    assert.equal(guard.validateArchiveEntry('..arquivo.txt'), '..arquivo.txt');
  });

  it('rejects absolute, traversal, drive and stream entries', () => {
    for (const bad of [
      '../evil.txt',
      'pasta/../../evil.txt',
      '..\\evil.txt',
      '/etc/passwd',
      '\\Windows\\evil.txt',
      '\\\\servidor\\share\\evil.txt',
      'C:\\Windows\\evil.txt',
      'C:evil.txt',
      'arquivo.txt:stream',
      '',
    ]) {
      assert.equal(guard.validateArchiveEntry(bad), null, bad);
    }
    const checked = guard.validateArchiveEntries(['ok.txt', '../evil.txt']);
    assert.equal(checked.ok, false);
    assert.deepEqual(checked.invalid, ['../evil.txt']);
  });

  it('parses tar, 7z and unrar listings, flagging link entries', () => {
    assert.deepEqual(guard.parseTarList('a.txt\npasta/b.txt\n'), ['a.txt', 'pasta/b.txt']);
    const tarVerbose = guard.parseTarVerbose('-rw-r--r-- user/group 3 2026-01-01 00:00 a.txt\ndrwxr-xr-x user/group 0 2026-01-01 00:00 pasta/\n');
    assert.deepEqual(tarVerbose, { count: 2, hasLink: false });
    assert.equal(guard.parseTarVerbose('lrwxrwxrwx user/group 0 2026-01-01 00:00 link -> /etc\n').hasLink, true);
    assert.equal(guard.parseTarVerbose('hrw-r--r-- user/group 0 2026-01-01 00:00 copia link to /etc/passwd\n').hasLink, true);

    const sevenZip = guard.parse7zList(
      [
        'Path = arquivo.zip',
        'Type = zip',
        '----------',
        'Path = pasta/a.txt',
        'Folder = -',
        'Attributes = A_ -rw-r--r--',
        '',
        'Path = link',
        'Attributes = A_ lrwxrwxrwx',
        '',
      ].join('\n')
    );
    assert.deepEqual(sevenZip.entries, ['pasta/a.txt', 'link']);
    assert.equal(sevenZip.hasLink, true);

    assert.deepEqual(guard.parseUnrarList('a.txt\r\npasta\\b.txt\r\n'), ['a.txt', 'pasta\\b.txt']);
    const unrar = guard.parseUnrarTechnical('Name: a.txt\nType: File\n\nName: link\nType: Symbolic link\n');
    assert.deepEqual(unrar.entries, ['a.txt', 'link']);
    assert.equal(unrar.hasLink, true);
  });
});

describe('nativeFsGuard extracted tree', () => {
  function makeExtracted() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-native-extract-'));
    const tmp = path.join(base, 'tmp');
    const dest = path.join(base, 'destino');
    fs.mkdirSync(path.join(tmp, 'pasta'), { recursive: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'pasta', 'a.txt'), 'novo');
    fs.writeFileSync(path.join(tmp, 'b.txt'), 'novo b');
    return { base, tmp, dest };
  }

  it('validates a clean tree parents-first', async () => {
    const { tmp } = makeExtracted();
    const tree = await guard.validateExtractedTree(tmp);
    assert.deepEqual(tree, [
      { rel: 'b.txt', isDirectory: false },
      { rel: 'pasta', isDirectory: true },
      { rel: 'pasta/a.txt', isDirectory: false },
    ]);
  });

  it('refuses symlinks inside the extracted tree', async (t) => {
    const { tmp, dest } = makeExtracted();
    try {
      fs.symlinkSync(dest, path.join(tmp, 'atalho'), 'junction');
    } catch {
      return t.skip('symlinks unavailable');
    }
    await assert.rejects(guard.validateExtractedTree(tmp), /contém um link/);
  });

  it('detects conflicts and moves without overwriting', async () => {
    const { tmp, dest } = makeExtracted();
    fs.mkdirSync(path.join(dest, 'pasta'));
    fs.writeFileSync(path.join(dest, 'pasta', 'a.txt'), 'antigo');
    const tree = await guard.validateExtractedTree(tmp);
    // Existing directory merges; the existing file inside it conflicts.
    assert.deepEqual(await guard.findExtractConflicts(dest, tree), ['pasta/a.txt']);

    fs.rmSync(path.join(dest, 'pasta', 'a.txt'));
    assert.deepEqual(await guard.findExtractConflicts(dest, tree), []);
    const moved = await guard.moveExtractedTree(tmp, dest, tree);
    assert.equal(moved, 2);
    assert.equal(fs.readFileSync(path.join(dest, 'pasta', 'a.txt'), 'utf8'), 'novo');
    assert.equal(fs.readFileSync(path.join(dest, 'b.txt'), 'utf8'), 'novo b');
  });

  it('move refuses a destination that appeared after the conflict check', async () => {
    const { tmp, dest } = makeExtracted();
    const tree = await guard.validateExtractedTree(tmp);
    fs.writeFileSync(path.join(dest, 'b.txt'), 'apareceu depois');
    await assert.rejects(guard.moveExtractedTree(tmp, dest, tree), /Já existe/);
    assert.equal(fs.readFileSync(path.join(dest, 'b.txt'), 'utf8'), 'apareceu depois');
  });
});
