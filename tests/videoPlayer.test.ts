import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { playbackUpdate } from '../src/utils/playbackProgress';

const require = createRequire(import.meta.url);
const player = require('../desktop/videoPlayer.cjs');
const { playerArgs, createVideoPlayer } = player;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-player-'));
const abs = (name: string) => path.join(dir, name);

test('o player recebe os vídeos em ordem, começando no escolhido e no ponto salvo', () => {
  const args: string[] = player.playerArgs({
    files: [{ path: abs('a.mp4') }, { path: abs('b.mp4'), start: 90.5 }, { path: abs('c.mp4'), start: 0 }],
    index: 1,
    ipcPath: 'pipe',
    configDir: 'conf',
  });
  assert.ok(args.includes('--playlist-start=1'));
  assert.ok(args.includes('--input-ipc-server=pipe'));
  assert.ok(args.includes('--ytdl=no'), 'não busca nada na internet');
  assert.deepEqual(args.slice(args.indexOf(abs('a.mp4'))), [abs('a.mp4'), '--{', '--start=90.5', abs('b.mp4'), '--}', abs('c.mp4')]);
});

test('uma pasta enorme é cortada em volta do vídeo escolhido, dentro do limite do Windows', () => {
  const files = Array.from({ length: 3000 }, (_, i) => ({ path: `D:\\Series\\Uma série de nome comprido\\episodio ${i}.mkv` }));
  const cut = player.playlistWindow(files, 1500);
  assert.equal(cut.files[cut.index].path, files[1500].path);
  assert.ok(cut.files.reduce((n: number, f: { path: string }) => n + f.path.length + 3, 0) <= 24_000);
  assert.ok(cut.files.length > 100);
  assert.equal(cut.files[cut.index + 1].path, files[1501].path);
  assert.equal(player.playlistWindow(files.slice(0, 3), 2).files.length, 3);
});

test('a posição salva segue as mesmas regras do visualizador', () => {
  assert.deepEqual(playbackUpdate(3, 100), { watched: false, resume: undefined }, 'mal começou');
  assert.deepEqual(playbackUpdate(40, 100), { watched: false, resume: 40 });
  assert.deepEqual(playbackUpdate(92, 100), { watched: true, resume: 92 });
  assert.deepEqual(playbackUpdate(97, 100), { watched: true, resume: null }, 'terminou: esquece a posição');
  assert.deepEqual(playbackUpdate(40, 0), { watched: false, resume: undefined });
});

// The real program: staged for Windows (CI), or installed on this machine.
const mpv: string = player.findMpv({ env: process.env, resourcesPath: '', appDir: path.resolve('desktop-app'), platform: process.platform });

test('o mpv de verdade abre os arquivos, informa a posição e fecha', { skip: !mpv && !process.env.CI ? 'mpv não instalado' : false }, async () => {
  assert.ok(mpv, 'mpv não encontrado (no Windows, rode scripts/desktop-stage.mjs antes)');
  for (const name of ['um.mkv', 'dois.avi']) {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '20',
      '-c:v', name.endsWith('.mkv') ? 'libx265' : 'mpeg4', ...(name.endsWith('.mkv') ? ['-preset', 'ultrafast', '-x265-params', 'log-level=none'] : []), abs(name)]);
  }
  const seen: { index: number; position: number; duration: number }[] = [];
  let closed = 0;
  const instance = player.createVideoPlayer({
    mpvPath: mpv,
    configDir: abs('conf'),
    extraArgs: ['--vo=null', '--ao=null'],
    onProgress: (p: (typeof seen)[number]) => seen.push(p),
    onClose: () => (closed += 1),
  });
  const until = async (what: string, ready: () => boolean) => {
    for (let i = 0; i < 150 && !ready(); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(ready(), `${what}: ${JSON.stringify(seen.slice(-3))}`);
  };
  try {
    await instance.open([{ path: abs('um.mkv'), start: 8 }, { path: abs('dois.avi') }], 0);
    await until('começou no ponto pedido', () => seen.some((p) => p.index === 0 && p.position >= 8 && Math.round(p.duration) === 20));
    await instance.command(['playlist-next']);
    await until('passou para o próximo', () => seen.some((p) => p.index === 1 && p.duration > 0));
    // Another video while one is open takes its place.
    await instance.open([{ path: abs('dois.avi'), start: 5 }], 0);
    assert.equal(instance.isOpen(), true);
    await until('trocou de vídeo', () => seen.some((p) => p.index === 0 && p.position >= 5 && p.position < 8));
  } finally {
    await instance.close();
  }
  assert.equal(instance.isOpen(), false);
  assert.ok(closed >= 1);
});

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

test('duration on connect settles opening when file-loaded was missed', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-player-'));
  const file = path.join(dir, 'fake-mpv.cjs');
  fs.writeFileSync(
    file,
    `const net=require('node:net');
     const ipc=process.argv.find(a=>a.startsWith('--input-ipc-server=')).split('=')[1];
     const server=net.createServer(c=>{ c.on('data',d=>{ if(String(d).includes('quit')) process.exit(0); });
       c.write(JSON.stringify({event:'property-change',name:'duration',data:42})+'\\n'); });
     server.listen(ipc);
     setTimeout(()=>process.exit(0), 4000);`
  );
  const exe = path.join(dir, 'mpv');
  fs.writeFileSync(exe, `#!/bin/sh\nexec node ${JSON.stringify(file)} "$@"\n`, { mode: 0o755 });
  const instance = createVideoPlayer({ mpvPath: exe, configDir: dir });
  await instance.open([{ path: path.join(dir, 'filme.mp4') }], 0, 't', { wid: '1', loadTimeoutMs: 5000 });
  assert.equal(instance.isOpen(), true);
  await instance.close();
});

test('opening a second video at once does not leak the first mpv', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-player-'));
  const instance = createVideoPlayer({ mpvPath: fakeMpv(dir, 'file-loaded'), configDir: dir });
  const first = instance.open([{ path: path.join(dir, 'um.mkv') }], 0, 'a', { wid: '1', loadTimeoutMs: 5000 });
  const second = instance.open([{ path: path.join(dir, 'dois.mkv') }], 0, 'b', { wid: '2', loadTimeoutMs: 5000 });
  await Promise.all([first, second]);
  assert.equal(instance.isOpen(), true);
  await instance.close();
  assert.equal(instance.isOpen(), false);
});
