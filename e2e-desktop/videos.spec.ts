import fs from 'node:fs';
import path from 'node:path';
import { back, connect, entry, expect, ffmpeg, launch, tempDir, test, write, type Running } from './app';

const work = tempDir('videos');
const hd = path.join(work, 'HD');
let program: Running;
let downloads = 0;
const calls: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const videos = path.join(hd, 'videos');
  fs.mkdirSync(videos, { recursive: true });
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24'];
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440'];
  ffmpeg(...picture, ...sound, '-t', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', path.join(videos, 'comum.mp4'));
  ffmpeg(...picture, ...sound, '-t', '60', '-c:v', 'mpeg4', '-c:a', 'aac', path.join(videos, 'xvid.mp4'));
  ffmpeg(...picture, ...sound, '-t', '20', '-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1', '-c:a', 'aac', path.join(videos, 'hevc.mp4'));
  write(path.join(videos, 'estragado.mp4'), Buffer.alloc(200_000, 7));
  const srt = path.join(work, 'legenda.srt');
  write(srt, '1\n00:00:00,500 --> 00:00:55,000\nLegenda de teste\n');
  fs.mkdirSync(path.join(hd, 'faixas'), { recursive: true });
  ffmpeg(...picture, ...sound, '-f', 'lavfi', '-i', 'sine=frequency=900', '-i', srt, '-t', '60', '-map', '0', '-map', '1', '-map', '2', '-map', '3',
    '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:a:0', 'language=por', '-metadata:s:a:1', 'language=eng',
    '-metadata:s:s:0', 'language=por', path.join(hd, 'faixas', 'faixas.mkv'));
  program = await launch(path.join(work, 'perfil'), [hd]);
  // Nothing about videos may depend on downloading a converter.
  await program.win.context().route(/esm\.sh|unpkg\.com|jsdelivr/, (route) => {
    downloads += 1;
    return route.abort();
  });
  // For the log: what was asked to the converter and how long it took.
  const started = new Map<string, number>();
  program.win.on('request', (r) => {
    if (!r.url().includes('/api/media/')) return;
    started.set(r.url(), Date.now());
    calls.push(`> ${r.url().split('/api/media/')[1].slice(0, 40)}`);
  });
  program.win.on('response', (r) => {
    if (!r.url().includes('/api/media/')) return;
    const route = r.url().split('/api/media/')[1].slice(0, 40);
    calls.push(`< ${r.status()} ${route} ${Date.now() - (started.get(r.url()) ?? Date.now())}ms`);
  });
  // These are about the viewer; the player window has its own tests.
  await program.win.evaluate(() => localStorage.setItem('localdrive_native_player', '0'));
  await connect(program.win, hd, 'videos');
  await program.win.getByRole('button', { name: 'Alternar visualização' }).first().click();
  await entry(program.win, 'videos').dblclick();
  await entry(program.win, 'videos/comum.mp4').waitFor();
});

test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus || !program) return;
  const seen = await program.win
    .evaluate(() => ({
      videos: [...document.querySelectorAll('video')].map((v) => ({ src: v.currentSrc.slice(-60), t: v.currentTime, ready: v.readyState, width: v.videoWidth, error: v.error?.code })),
      text: document.body.innerText.replace(/\s+/g, ' ').slice(-700),
    }))
    .catch((e: Error) => ({ videos: [], text: e.message }));
  console.log('NO MOMENTO DA FALHA', JSON.stringify({ calls: calls.slice(-25), ...seen }));
});

test.afterAll(async () => {
  await program?.close();
});

test('todos os vídeos ganham miniatura, inclusive Xvid e HEVC', async () => {
  for (const name of ['comum.mp4', 'xvid.mp4', 'hevc.mp4']) {
    await expect.poll(() => entry(program.win, `videos/${name}`).locator('img').count(), { message: name }).toBeGreaterThan(0);
  }
});

const hover = async (name: string) => {
  const { win } = program;
  await win.mouse.move(2, 2);
  await expect(win.getByRole('tooltip')).toHaveCount(0);
  const box = (await entry(win, `videos/${name}`).boundingBox())!;
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  return win.getByRole('tooltip');
};

/** 'picture' for a still or a playing video with image; anything else is a black box. */
const preview = () =>
  program.win.evaluate(() => {
    const tip = document.querySelector('[role="tooltip"]');
    const img = tip?.querySelector('img');
    const video = tip?.querySelector('video');
    if (img?.complete && img.naturalWidth) return 'picture';
    if (video && video.videoWidth && video.currentTime > 0) return 'picture';
    return 'nothing';
  });

test('a prévia ao passar o mouse nunca fica preta', async () => {
  for (const name of ['comum.mp4', 'xvid.mp4', 'hevc.mp4']) {
    await hover(name);
    await expect.poll(preview, { message: name }).toBe('picture');
  }
});

test('o painel Detalhes mostra imagem do vídeo Xvid', async () => {
  const { win } = program;
  await win.mouse.move(2, 2);
  await entry(win, 'videos/xvid.mp4').click();
  await expect(win.getByText('Este formato não toca aqui')).toBeVisible();
});

const playing = () =>
  program.win.evaluate(() => {
    const video = [...document.querySelectorAll('video')].find((v) => v.getBoundingClientRect().width > 300);
    return video ? { time: video.currentTime, ready: video.readyState, width: video.videoWidth } : null;
  });

const play = async (entryPath: string) => {
  await entry(program.win, entryPath).dblclick();
  // Ready and with a picture: a format the player cannot show has sound only.
  await expect
    .poll(async () => {
      const video = await playing();
      return video && video.ready >= 3 && video.width > 0 ? 'com imagem' : JSON.stringify(video);
    }, { timeout: 45_000 })
    .toBe('com imagem');
};

const closeViewer = async () => {
  await program.win.getByTitle('Fechar (Esc)').first().click();
  await expect(program.win.getByTitle('Fechar (Esc)')).toHaveCount(0);
};

test('vídeo Xvid abre e toca com imagem', async () => {
  const start = Date.now();
  await play('videos/xvid.mp4');
  console.log(`::notice title=Abrir video Xvid::pronto para tocar em ${Date.now() - start} ms`);
  await closeViewer();
});

test('a escolha antiga do conversor lento não vale no programa instalado', async () => {
  const { win } = program;
  // One click on "Decodificar com FFmpeg.wasm" saved this for every video after it.
  await win.evaluate(() => localStorage.setItem('localdrive_video_decoder_mode', 'wasm-transcode'));
  await play('videos/comum.mp4');
  expect(downloads, 'pedidos de conversor na internet').toBe(0);
  await closeViewer();
});

test('se o vídeo convertido não tocar, converte de novo em vez de ir para o conversor lento', async () => {
  const context = program.win.context();
  const stream = /\/api\/media\/video-preview\/[a-f0-9]+$/;
  let broken = 0;
  await context.route(stream, (route) => {
    if (route.request().method() !== 'GET' || broken) return route.continue();
    broken += 1;
    return route.fulfill({ status: 200, contentType: 'video/mp4', body: 'isto não é um vídeo' });
  });
  await play('videos/xvid.mp4');
  expect(broken, 'a falha provocada aconteceu').toBe(1);
  expect(downloads, 'pedidos de conversor na internet').toBe(0);
  await context.unroute(stream);
  await closeViewer();
});

test('um vídeo estragado mostra o erro na hora e oferece outro player', async () => {
  const { win } = program;
  await entry(win, 'videos/estragado.mp4').dblclick();
  await expect(win.getByRole('button', { name: 'Abrir no player do Windows' })).toBeVisible({ timeout: 30_000 });
  await expect(win.getByText('(WASM)')).toHaveCount(0);
  expect(downloads, 'pedidos de conversor na internet').toBe(0);
  await closeViewer();
});

test('no MKV a legenda fica na tela e trocar o áudio continua do mesmo ponto', async () => {
  const { win } = program;
  await back(win);
  await entry(win, 'faixas').dblclick();
  await play('faixas/faixas.mkv');
  await win.evaluate(() => {
    const video = [...document.querySelectorAll('video')].find((v) => v.getBoundingClientRect().width > 300)!;
    video.currentTime = 20;
    void video.play();
  });
  const menu = async () => {
    await win.mouse.move(600, 400);
    await win.getByRole('button', { name: 'Legendas', exact: true }).first().click();
  };
  await menu();
  await win.getByRole('button', { name: /^Português.*no arquivo/ }).click();
  await expect(win.getByText('Legenda de teste').first()).toBeVisible();
  // It used to disappear about a second later, when the folder was refreshed.
  await win.waitForTimeout(4000);
  await expect(win.getByText('Legenda de teste').first()).toBeVisible();

  const before = (await playing())!.time;
  if (!(await win.getByRole('button', { name: /^Inglês/ }).isVisible())) await menu();
  await win.getByRole('button', { name: /^Inglês/ }).click();
  await expect.poll(() => win.evaluate(() => [...document.querySelectorAll('video')].some((v) => /video-preview/.test(v.currentSrc))), { timeout: 60_000 }).toBe(true);
  await expect.poll(async () => (await playing())?.time ?? 0, { timeout: 30_000 }).toBeGreaterThan(before - 2);
  expect(downloads, 'pedidos de conversor na internet').toBe(0);
  await closeViewer();
  expect(program.errors).toEqual([]);
});
