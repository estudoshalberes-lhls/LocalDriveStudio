import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPreviewArgs, parseFfmpegProbe } from '../server/videoConversion';
import { findUnplayableAudio } from '../src/utils/audioSniff';

const MOVIE = `Input #0, matroska,webm, from 'filme.mkv':
  Duration: 01:42:10.50, start: 0.000000, bitrate: 4200 kb/s
  Stream #0:0(eng): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt709), 1920x800 [SAR 1:1 DAR 12:5], 23.98 fps (default)
  Stream #0:1(por): Audio: eac3 (ec-3 / 0x332D6365), 48000 Hz, 5.1(side), fltp, 640 kb/s (default)
  Stream #0:2: Video: mjpeg (Baseline), yuvj444p(pc), 600x900, 90k tbr (attached pic)`;

describe('leitura do que há dentro do vídeo', () => {
  it('entende a saída do FFmpeg, ignorando a capa embutida', () => {
    assert.deepEqual(parseFfmpegProbe(MOVIE), {
      vcodec: 'hevc',
      pixFmt: 'yuv420p10le',
      width: 1920,
      height: 800,
      acodec: 'eac3',
      duration: 6130.5,
    });
  });
});

describe('o que converter', () => {
  const probe = { vcodec: 'h264', pixFmt: 'yuv420p', width: 1280, height: 720, acodec: 'ac3', duration: 10 };
  const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

  it('só o som quando a imagem já serve', () => {
    const { args, mode } = buildPreviewArgs(probe, { input: 'a.mkv', output: 'b.mp4' });
    assert.equal(after(args, '-c:v'), 'copy');
    assert.equal(after(args, '-c:a'), 'aac');
    assert.equal(mode, 'remux');
  });

  it('mantém o HEVC quando o computador sabe mostrá-lo', () => {
    const hevc = { ...probe, vcodec: 'hevc', acodec: 'eac3' };
    const kept = buildPreviewArgs(hevc, { playable: ['h264', 'hevc'], input: 'a', output: 'b' });
    assert.equal(after(kept.args, '-c:v'), 'copy');
    assert.equal(after(kept.args, '-tag:v'), 'hvc1');
    const converted = buildPreviewArgs(hevc, { input: 'a', output: 'b' });
    assert.equal(after(converted.args, '-c:v'), 'libx264');
    assert.equal(converted.mode, 'transcode');
  });

  it('não enche a memória com o andamento do FFmpeg', () => {
    const { args } = buildPreviewArgs(probe, { input: 'a', output: 'b' });
    assert.ok(args.includes('-nostats'));
    assert.equal(after(args, '-loglevel'), 'error');
  });
});

/** MP4 with the index at the end, as cameras and many downloads write it. */
function mp4(...audioCodecs: string[]): Blob {
  const text = (s: string) => Buffer.from(s, 'latin1');
  const box = (type: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(8 + body.length);
    return Buffer.concat([head, text(type), body]);
  };
  const stsd = (codec: string) =>
    box('stsd', Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(codec, Buffer.alloc(28))]));
  return new Blob([
    box('ftyp', text('isom0000')),
    box('mdat', Buffer.alloc(4096)),
    box('moov', Buffer.concat([stsd('avc1'), ...audioCodecs.map(stsd)])),
  ]);
}

function mkv(...codecIds: string[]): Blob {
  const entries = ['V_MPEG4/ISO/AVC', ...codecIds].map((id) =>
    Buffer.concat([Buffer.from([0x86, 0x80 | id.length]), Buffer.from(id, 'latin1')])
  );
  return new Blob([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40), ...entries]);
}

describe('som que o player não toca', () => {
  it('reconhece AC-3 e DTS', async () => {
    assert.equal(await findUnplayableAudio(mp4('ac-3')), 'AC-3');
    assert.equal(await findUnplayableAudio(mkv('A_EAC3')), 'E-AC-3');
    assert.equal(await findUnplayableAudio(mkv('A_DTS')), 'DTS');
  });

  it('não acusa quando há uma faixa que toca, nem em outros arquivos', async () => {
    assert.equal(await findUnplayableAudio(mp4('mp4a')), null);
    assert.equal(await findUnplayableAudio(mp4('ac-3', 'mp4a')), null);
    assert.equal(await findUnplayableAudio(mkv('A_AC3', 'A_AAC')), null);
    assert.equal(await findUnplayableAudio(mp4()), null);
    assert.equal(await findUnplayableAudio(new Blob(['qualquer coisa'])), null);
  });
});

describe('leitura do que o FFmpeg informa', () => {
  // On Windows ffmpeg ends its lines with CR LF.
  it('entende o formato também no Windows', () => {
    const log = [
      'Input #0, matroska,webm, from \'D:\\Filmes\\a.mkv\':',
      '  Duration: 00:01:40.00, start: 0.000000, bitrate: 900 kb/s',
      '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080, 24 fps',
      '  Stream #0:1(por): Audio: ac3, 48000 Hz, 5.1(side), fltp, 384 kb/s',
    ].join('\r\n');
    assert.deepEqual(parseFfmpegProbe(log), { vcodec: 'h264', pixFmt: 'yuv420p', width: 1920, height: 1080, acodec: 'ac3', duration: 100 });
  });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe('com o FFmpeg de verdade', { skip: !hasFfmpeg }, () => {
  it('um MKV com AC-3 vira um MP4 com som que toca, sem recodificar a imagem', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-video-'));
    try {
      const input = path.join(dir, 'a.mkv');
      const output = path.join(dir, 'b.mp4');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x120', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', input]);
      assert.equal(await findUnplayableAudio(new Blob([fs.readFileSync(input)])), 'AC-3');

      const probe = parseFfmpegProbe(spawnSync('ffmpeg', ['-hide_banner', '-i', input]).stderr.toString());
      assert.equal(probe.vcodec, 'h264');
      assert.equal(probe.acodec, 'ac3');
      execFileSync('ffmpeg', buildPreviewArgs(probe, { input, output }).args);

      assert.equal(await findUnplayableAudio(new Blob([fs.readFileSync(output)])), null);
      const after = parseFfmpegProbe(spawnSync('ffmpeg', ['-hide_banner', '-i', output]).stderr.toString());
      assert.equal(after.vcodec, 'h264');
      assert.equal(after.acodec, 'aac');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('conversão que já toca enquanto converte', () => {
  const probe = { vcodec: 'mpeg4', pixFmt: 'yuv420p', width: 640, height: 360, acodec: 'aac', duration: 60 };

  it('grava em pedaços, com quadro-chave frequente', () => {
    const { args } = buildPreviewArgs(probe, { input: 'a', output: 'b', live: true });
    assert.equal(args[args.indexOf('-movflags') + 1], 'frag_keyframe+empty_moov+default_base_moof');
    assert.ok(args.includes('-force_key_frames'));
  });

  it('sem a opção, gera o arquivo completo como antes', () => {
    const { args } = buildPreviewArgs(probe, { input: 'a', output: 'b' });
    assert.equal(args[args.indexOf('-movflags') + 1], '+faststart');
    assert.ok(!args.includes('-force_key_frames'));
  });
});
