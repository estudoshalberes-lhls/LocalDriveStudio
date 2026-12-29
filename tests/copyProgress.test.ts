import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { copyFileWithProgress } = createRequire(import.meta.url)('../desktop/copyProgress.cjs');

describe('cópia de arquivo grande pelo sistema', () => {
  let dir = '';
  let source = '';
  let dest = '';
  const content = Buffer.alloc(10 * 1024 * 1024 + 123, 5);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-copia-'));
    source = path.join(dir, 'filme.mkv');
    dest = path.join(dir, 'copia.mkv');
    fs.writeFileSync(source, content);
    fs.utimesSync(source, new Date('2020-01-02T03:04:05Z'), new Date('2020-01-02T03:04:05Z'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('copia igual, informa o andamento aos poucos e mantém a data', async () => {
    const steps: number[] = [];
    const result = await copyFileWithProgress(source, dest, { onDelta: (n: number) => steps.push(n) });
    assert.equal(result.size, content.length);
    assert.ok(fs.readFileSync(dest).equals(content));
    assert.ok(steps.length >= 2);
    assert.equal(steps.reduce((a, b) => a + b, 0), content.length);
    assert.equal(fs.statSync(dest).mtime.toISOString(), '2020-01-02T03:04:05.000Z');
  });

  it('cancelar no meio apaga a cópia incompleta', async () => {
    let cancelled = false;
    await assert.rejects(
      copyFileWithProgress(source, dest, { onDelta: () => (cancelled = true), isCancelled: () => cancelled }),
      /cancelada/
    );
    assert.equal(fs.existsSync(dest), false);
    assert.ok(fs.existsSync(source));
  });

  it('nunca sobrescreve um arquivo que já existe', async () => {
    fs.writeFileSync(dest, 'meu');
    await assert.rejects(copyFileWithProgress(source, dest, {}), { code: 'EEXIST' });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'meu');
  });
});
