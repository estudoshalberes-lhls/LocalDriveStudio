import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideVideoRoute } from '../src/utils/videoRoute';
import { directVideoMime, parseByteRange } from '../server/videoDirect';
import { enqueueThumbnailTask } from '../src/services/thumbnailQueue';

test('formatos que o Chromium toca vão direto, sem conversão', () => {
  for (const ext of ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv', '3gp', '3g2', 'MP4']) {
    assert.equal(decideVideoRoute({ extension: ext }), 'direct', ext);
  }
});

test('formatos que o Chromium não toca convertem no FFmpeg do programa', () => {
  for (const ext of ['avi', 'wmv', 'asf', 'vob', 'mpg', 'mpeg', 'divx', 'rm', 'rmvb', 'wtv', 'mxf', 'm1v', 'm2v', 'ogm', 'y4m', 'ogg']) {
    assert.equal(decideVideoRoute({ extension: ext }), 'convert', ext);
  }
});

test('FLV/TS com H.264 usam mpegts.js; FLV legado converte', () => {
  assert.equal(decideVideoRoute({ extension: 'flv', flvMseCompatible: true }), 'mpegts-flv');
  assert.equal(decideVideoRoute({ extension: 'f4v', flvMseCompatible: null }), 'mpegts-flv');
  assert.equal(decideVideoRoute({ extension: 'flv', flvMseCompatible: false }), 'convert');
  for (const ext of ['ts', 'mts', 'm2ts']) {
    assert.equal(decideVideoRoute({ extension: ext }), 'mpegts-ts', ext);
  }
});

test('som Dolby/DTS em MP4/MKV converte só o som', () => {
  assert.equal(decideVideoRoute({ extension: 'mp4', unplayableAudio: 'AC-3' }), 'convert-audio');
  assert.equal(decideVideoRoute({ extension: 'mkv', unplayableAudio: 'DTS' }), 'convert-audio');
  assert.equal(decideVideoRoute({ extension: 'mp4', unplayableAudio: null }), 'direct');
});

test('motor escolhido no menu manda, sem sair do visualizador', () => {
  assert.equal(decideVideoRoute({ extension: 'avi', mode: 'native' }), 'direct');
  assert.equal(decideVideoRoute({ extension: 'mp4', mode: 'server' }), 'convert');
  assert.equal(decideVideoRoute({ extension: 'mp4', mode: 'wasm-transcode' }), 'convert');
  assert.equal(decideVideoRoute({ extension: 'ts', mode: 'mpegts' }), 'mpegts-ts');
});

test('streaming direto: só formatos tocáveis, Range correto', () => {
  assert.equal(directVideoMime('mp4'), 'video/mp4');
  assert.equal(directVideoMime('.MKV'), 'video/x-matroska');
  assert.equal(directVideoMime('avi'), null);
  assert.equal(directVideoMime('wmv'), null);
  assert.equal(parseByteRange(undefined, 1000), null);
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseByteRange('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseByteRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseByteRange('bytes=900-5000', 1000), { start: 900, end: 999 });
  assert.equal(parseByteRange('bytes=1000-', 1000), 'invalid');
  assert.equal(parseByteRange('bytes=abc', 1000), 'invalid');
});

test('miniatura lenta não segura a fila: timeout libera a vaga', async () => {
  const started = Date.now();
  await assert.rejects(
    enqueueThumbnailTask(() => new Promise(() => {}), undefined, 0, 50),
    (err: Error) => err.name === 'TimeoutError'
  );
  assert.ok(Date.now() - started < 1000);
  // A vaga foi liberada: a próxima miniatura roda.
  assert.equal(await enqueueThumbnailTask(async () => 'ok', undefined, 0, 1000), 'ok');
});
