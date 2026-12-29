import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { registerVideoExtras } from '../server/videoExtras';
import { buildPreviewArgs } from '../server/videoConversion';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe('conversor instalado: miniatura, faixas e legendas', { skip: !hasFfmpeg }, () => {
  let dir = '';
  let server: Server;
  let base = '';
  let movie = '';

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-extras-'));
    movie = path.join(dir, 'filme.mkv');
    const srt = path.join(dir, 'l.srt');
    fs.writeFileSync(srt, '1\n00:00:00,100 --> 00:00:00,900\nOla mundo\n');
    // mpeg4 (Xvid): a format the player cannot show by itself.
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10', '-f', 'lavfi', '-i', 'sine', '-i', srt,
      '-t', '1', '-map', '0', '-map', '1', '-map', '1', '-map', '2', '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:a:1', 'language=eng', movie]);
    fs.writeFileSync(path.join(dir, 'quebrado.mp4'), 'nao sou um video');
    const app = express();
    registerVideoExtras(app, {
      ffmpeg: async () => 'ffmpeg',
      approve: async (p) => (p.startsWith(dir + path.sep) && fs.existsSync(p) ? p : ''),
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/media`;
  });
  after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = (route: string, body: object) =>
    fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('gera uma imagem mesmo de um vídeo mais curto que o ponto escolhido', async () => {
    const res = await post('video-thumbnail', { sourcePath: movie });
    assert.equal(res.status, 200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([bytes[0], bytes[1]], [0xff, 0xd8]); // JPEG
  });

  it('lista as faixas de áudio e legenda', async () => {
    const { log } = (await (await post('video-info', { sourcePath: movie })).json()) as { log: string };
    assert.match(log, /Video: mpeg4/);
    assert.equal(log.match(/Audio: aac/g)?.length, 2);
    assert.match(log, /Subtitle: subrip/);
  });

  it('extrai uma legenda como WebVTT', async () => {
    const res = await post('video-subtitle', { sourcePath: movie, index: 0 });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /^WEBVTT[\s\S]*Ola mundo/);
  });

  it('recusa arquivo fora das pastas conectadas e avisa quando não dá', async () => {
    assert.equal((await post('video-thumbnail', { sourcePath: '/etc/hostname' })).status, 403);
    assert.equal((await post('video-thumbnail', { sourcePath: path.join(dir, 'quebrado.mp4') })).status, 422);
    assert.equal((await post('video-subtitle', { sourcePath: movie, index: 7 })).status, 422);
  });
});

describe('faixa de áudio escolhida', () => {
  const probe = { vcodec: 'h264', pixFmt: 'yuv420p', width: 1280, height: 720, acodec: 'aac', duration: 10 };
  it('converte a faixa pedida em vez da primeira', () => {
    const { args } = buildPreviewArgs(probe, { input: 'a', output: 'b', audioIndex: 2 });
    assert.ok(args.includes('0:a:2?'));
    // The codec read from the file is the first track's: do not trust it.
    assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
  });
});
