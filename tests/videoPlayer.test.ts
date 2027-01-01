import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { playerArgs, createVideoPlayer } = require('../desktop/videoPlayer.cjs');

test('player renders inside the program window (--wid), never loose outside', () => {
  const args = playerArgs({
    files: [{ path: 'C:\\Vídeos\\filme teste.mkv', start: 12 }],
    index: 0,
    ipcPath: '\\\\.\\pipe\\x',
    configDir: 'C:\\cfg',
    wid: '123456',
  });
  assert.ok(args.includes('--wid=123456'));
  assert.ok(args.includes('C:\\Vídeos\\filme teste.mkv'));
  assert.ok(args.includes('--start=12'));
});

test('video types routed by the page and accepted by the player are the same list', () => {
  const page = fs.readFileSync(new URL('../src/utils/fileHelpers.ts', import.meta.url), 'utf8');
  const main = fs.readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const grab = (src: string, name: string) => {
    const block = src.slice(src.indexOf(name), src.indexOf(']);', src.indexOf(name)));
    return [...block.matchAll(/'(\.?[a-z0-9]+)'/g)].map((m) => m[1].replace('.', '')).sort();
  };
  assert.deepEqual(grab(page, 'VIDEO_EXTENSIONS'), grab(main, 'PLAYABLE_EXT'));
});

/** A stand-in mpv: speaks the IPC socket, then loads or fails as told. */
function fakeMpv(dir: string, event: string) {
  const file = path.join(dir, 'fake-mpv.cjs');
  fs.writeFileSync(
    file,
    `const net=require('node:net');
     const ipc=process.argv.find(a=>a.startsWith('--input-ipc-server=')).split('=')[1];
     const server=net.createServer(c=>{ c.on('data',d=>{ if(String(d).includes('quit')) process.exit(0); }); c.write(JSON.stringify({event:${JSON.stringify(event)},reason:'error'})+'\\n'); });
     server.listen(ipc);
     setTimeout(()=>process.exit(0), 4000);`
  );
  const exe = path.join(dir, 'mpv');
  fs.writeFileSync(exe, `#!/bin/sh\nexec node ${JSON.stringify(file)} "$@"\n`, { mode: 0o755 });
  return exe;
}

test('a type that does not load rejects, so the viewer can take over', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-player-'));
  const player = createVideoPlayer({ mpvPath: fakeMpv(dir, 'end-file'), configDir: dir });
  await assert.rejects(
    player.open([{ path: path.join(dir, 'quebrado.mkv') }], 0, 't', { wid: '1', loadTimeoutMs: 5000 }),
    /não carregou/
  );
  assert.equal(player.isOpen(), false);
});

test('opening resolves once the chosen file loaded', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-player-'));
  const player = createVideoPlayer({ mpvPath: fakeMpv(dir, 'file-loaded'), configDir: dir });
  await player.open([{ path: path.join(dir, 'filme.wtv') }], 0, 't', { wid: '1', loadTimeoutMs: 5000 });
  assert.equal(player.isOpen(), true);
  await player.close();
});
