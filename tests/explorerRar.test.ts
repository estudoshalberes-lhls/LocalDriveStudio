import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inspectRarBlob, isMultipartRarName } from '../src/services/archiveInspector.ts';
import { tabsAfterLeavingViewer, upsertEditorTab } from '../src/utils/editorTabs.ts';
import { explorerStatusText } from '../src/utils/explorerStatus.ts';

const require = createRequire(import.meta.url);
const { describeArchiveError } = require('../desktop/nativeFsGuard.cjs');

const entry = (path: string, extension: string) =>
  ({ path, name: path.split('/').pop(), extension, kind: 'file', size: 10 }) as never;

test('photo tab is ephemeral: replaces previous photo, closes on leave', () => {
  let tabs = upsertEditorTab([], entry('a/doc.pdf', 'pdf'));
  tabs = upsertEditorTab(tabs, entry('a/foto1.jpg', 'jpg'));
  tabs = upsertEditorTab(tabs, entry('a/foto2.png', 'png'));
  assert.deepEqual(tabs.map((t: { path: string }) => t.path), ['a/doc.pdf', 'a/foto2.png']);
  tabs = tabsAfterLeavingViewer(tabs, entry('a/foto2.png', 'png'));
  assert.deepEqual(tabs.map((t: { path: string }) => t.path), ['a/doc.pdf']);
  // persistent file keeps its tab when leaving
  tabs = tabsAfterLeavingViewer(tabs, entry('a/doc.pdf', 'pdf'));
  assert.equal(tabs.length, 1);
});

test('explorer status text', () => {
  const entries = [
    { path: 'a.txt', kind: 'file', size: 2048 },
    { path: 'b', kind: 'directory', size: 0 },
  ] as never[];
  assert.equal(explorerStatusText(entries, new Set()), '2 itens');
  assert.match(explorerStatusText(entries, new Set(['a.txt'])), /1 de 2 itens selecionados · 2/);
});

// Minimal RAR5 with one stored file "ola.txt" = "ola"
function vint(n: number): number[] {
  const out: number[] = [];
  do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; out.push(b); } while (n);
  return out;
}
function rar5Stored(): Uint8Array {
  const name = new TextEncoder().encode('ola.txt');
  const data = new TextEncoder().encode('ola');
  // file header body: type2 flags(0x02 data size) extra? no; dataSize, fileFlags0, unpSize3, attrs0, compInfo0(store), hostOs0, nameLen, name
  const body = [
    ...vint(2), ...vint(0x02), ...vint(data.length),
    ...vint(0), ...vint(data.length), ...vint(0),
    ...vint(0), ...vint(0), ...vint(name.length), ...name,
  ];
  const header = [...vint(body.length), ...body];
  const mainBody = [...vint(1), ...vint(0), ...vint(0)];
  const main = [...vint(mainBody.length), ...mainBody];
  const endBody = [...vint(5), ...vint(0), ...vint(0)];
  const end = [...vint(endBody.length), ...endBody];
  const sig = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];
  const crc = [0, 0, 0, 0];
  return new Uint8Array([...sig, ...crc, ...main, ...crc, ...header, ...data, ...crc, ...end]);
}

test('inspectRarBlob lists RAR5 stored entry by slices and extracts it', async () => {
  const bytes = rar5Stored();
  const blob = new Blob([bytes as BlobPart]);
  const inspected = await inspectRarBlob(blob, 'teste.rar');
  assert.equal(inspected.format, 'rar5');
  assert.equal(inspected.entries.length, 1);
  assert.equal(inspected.entries[0].path, 'ola.txt');
  assert.equal(inspected.entries[0].canExtractInBrowser, true);
  const out = await inspected.entries[0].extractBytes!();
  assert.equal(new TextDecoder().decode(out), 'ola');
});

test('inspectRarBlob rejects non-rar and truncated with clear message', async () => {
  await assert.rejects(() => inspectRarBlob(new Blob(['hello']), 'x.rar'), /não é um RAR válido/);
  const truncated = rar5Stored().slice(0, 12);
  await assert.rejects(
    () => inspectRarBlob(new Blob([truncated as BlobPart]), 'x.part1.rar'),
    /incompleto ou corrompido|Nenhum arquivo/
  );
  assert.equal(isMultipartRarName('filme.part2.rar'), true);
  assert.equal(isMultipartRarName('filme.rar'), false);
});

test('describeArchiveError classifies password/multipart/corrupt', () => {
  assert.match(describeArchiveError('Wrong password'), /protegido por senha/);
  assert.match(describeArchiveError('Cannot find volume part2'), /Falta uma parte/);
  assert.match(describeArchiveError('CRC failed'), /corrompido ou incompleto/);
  assert.equal(describeArchiveError('something else'), null);
});
