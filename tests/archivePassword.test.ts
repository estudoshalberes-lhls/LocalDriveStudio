import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const guard = createRequire(import.meta.url)('../desktop/nativeFsGuard.cjs');
const has7z = !spawnSync('7z', ['i']).error;

describe('extração de arquivo compactado com senha', () => {
  it('nunca deixa o extrator esperando digitação e esconde a senha nos erros', () => {
    assert.ok(guard.archiveToolArgs('7z', 'a.zip', 'out').extract.includes('-p'));
    assert.ok(guard.archiveToolArgs('unrar', 'a.rar', 'out').extract.includes('-p-'));
    assert.equal(guard.redactPassword('7z x -psegredo123 a.zip', 'segredo123'), '7z x -p*** a.zip');
  });

  it('com o 7-Zip real: senha errada é reconhecida e a certa extrai', { skip: !has7z }, () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ld-pw-'));
    try {
      writeFileSync(path.join(dir, 'segredo.txt'), 'conteudo secreto');
      for (const [name, extra] of [['a.zip', []], ['b.7z', ['-mhe=on']]] as const) {
        const archive = path.join(dir, name);
        execFileSync('7z', ['a', '-psenha123', ...extra, archive, path.join(dir, 'segredo.txt')], { stdio: 'ignore' });
        const wrong = spawnSync('7z', guard.archiveToolArgs('7z', archive, path.join(dir, `ruim-${name}`)).extract, {
          encoding: 'utf8',
          timeout: 20000,
        });
        assert.notEqual(wrong.status, 0);
        assert.ok(guard.isPasswordError(wrong.stderr), wrong.stderr);
        const out = path.join(dir, `ok-${name}`);
        execFileSync('7z', guard.archiveToolArgs('7z', archive, out, 'senha123').extract, { stdio: 'ignore' });
        assert.equal(readFileSync(path.join(out, 'segredo.txt'), 'utf8'), 'conteudo secreto');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
