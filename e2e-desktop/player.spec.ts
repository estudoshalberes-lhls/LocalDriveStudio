import fs from 'node:fs';
import path from 'node:path';
import { connect, entry, expect, ffmpeg, launch, tempDir, test, type Running } from './app';

const work = tempDir('player');
const hd = path.join(work, 'HD');
let program: Running;
const conversions: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const dir = path.join(hd, 'serie');
  fs.mkdirSync(dir, { recursive: true });
  const source = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '60'];
  ffmpeg(...source, '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', path.join(dir, 'ep0.mp4'));
  ffmpeg(...source, '-c:v', 'libx265', '-preset', 'ultrafast', '-c:a', 'ac3', path.join(dir, 'ep1.mkv'));
  ffmpeg(...source, '-c:v', 'mpeg4', '-c:a', 'libmp3lame', path.join(dir, 'ep2.avi'));
  ffmpeg(...source, '-c:v', 'wmv2', '-c:a', 'wmav2', path.join(dir, 'ep3.wmv'));
  ffmpeg(...source, '-c:v', 'flv', '-c:a', 'libmp3lame', '-ar', '44100', path.join(dir, 'ep4.flv'));
  fs.writeFileSync(path.join(dir, 'quebrado.mkv'), 'isto não é um vídeo');
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=600', '-t', '120', '-c:a', 'libmp3lame', path.join(dir, 'musica.mp3'));
  program = await launch(path.join(work, 'perfil'), [hd]);
  program.win.on('request', (r) => {
    if (r.url().includes('/api/media/video-preview')) conversions.push(r.url());
  });
  await connect(program.win, hd, 'serie');
  await program.win.getByRole('button', { name: 'Alternar visualização' }).first().click();
  await entry(program.win, 'serie').dblclick();
  await entry(program.win, 'serie/ep0.mp4').waitFor();
});

test.afterAll(async () => {
  await program?.close();
});

/** The viewer's own <video>, inside the program window. */
const viewerVideo = () =>
  program.win.evaluate(() => {
    // The viewer's video, not a thumbnail/preview <video> elsewhere in the
    // page: the largest one actually on screen.
    const v = [...document.querySelectorAll('video')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]?.el;
    return v
      ? {
          width: v.videoWidth,
          time: v.currentTime,
          paused: v.paused,
          src: v.currentSrc,
          readyState: v.readyState,
          networkState: v.networkState,
          error: v.error ? `${v.error.code}: ${v.error.message}` : null,
        }
      : null;
  });

const windowCount = () =>
  program.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

const playingInViewer = async (from = 0) => {
  let last: Awaited<ReturnType<typeof viewerVideo>> = null;
  try {
    await expect
      .poll(
        async () => {
          last = await viewerVideo();
          return Boolean(last && last.width > 0 && last.time > from + 0.3 && !last.paused);
        },
        { timeout: 60_000 }
      )
      .toBe(true);
  } catch (error) {
    // Say what the viewer actually held, so a failure names its cause
    // (never loaded, loaded but paused, decode error) instead of a bare false.
    throw new Error(`vídeo não tocou no visualizador: ${JSON.stringify(last)}`, { cause: error });
  }
  // Everything inside the program: no second window, floating or otherwise.
  expect(await windowCount()).toBe(1);
};

const closeViewer = async () => {
  const close = program.win.getByTitle('Fechar (Esc)').first();
  if (await close.isVisible()) await close.click();
  await expect(program.win.getByTitle('Fechar (Esc)')).toHaveCount(0);
};

test('MP4 abre no visualizador interno, direto do HD, sem janela nova nem conversão', async () => {
  const start = Date.now();
  await entry(program.win, 'serie/ep0.mp4').dblclick();
  await playingInViewer();
  const v = await viewerVideo();
  expect(v?.src).toContain('/api/media/video-direct/');
  expect(conversions, 'pedidos de conversão').toEqual([]);
  console.log(`::notice title=Player::MP4 no visualizador interno em ${Date.now() - start} ms`);
  await closeViewer();
});

test('MKV HEVC e AVI tocam no visualizador interno (convertendo quando precisa)', async () => {
  for (const name of ['ep1.mkv', 'ep2.avi', 'ep3.wmv']) {
    await entry(program.win, `serie/${name}`).dblclick();
    await playingInViewer();
    await closeViewer();
  }
  // AVI/WMV cannot play as they are: the app's FFmpeg converted them.
  expect(conversions.length).toBeGreaterThan(0);
});

test('fechar e abrir de novo continua do mesmo ponto', async () => {
  await entry(program.win, 'serie/ep0.mp4').dblclick();
  await playingInViewer();
  await program.win.evaluate(() => {
    const v = [...document.querySelectorAll('video')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]?.el;
    if (v) v.currentTime = 30;
  });
  // The resume position is saved while it plays.
  await program.win.waitForTimeout(5_000);
  await closeViewer();
  await entry(program.win, 'serie/ep0.mp4').dblclick();
  await expect
    .poll(async () => (await viewerVideo())?.time ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(25);
  await closeViewer();
});

test('a música para quando o vídeo abre no visualizador e volta ao fechar', async () => {
  const music = () => program.win.evaluate(() => navigator.mediaSession.playbackState);
  const musicTime = () =>
    program.win.evaluate(() => {
      const a = [...document.querySelectorAll('audio')].filter((el) => el.currentSrc).sort((x, y) => y.currentTime - x.currentTime)[0];
      return a ? { paused: a.paused, time: a.currentTime } : null;
    });
  // The card starts below the fold: the first click scrolls it into view and
  // the second lands where it was, so no double-click ever happens. Bring
  // it fully on screen first, like a person would.
  const song = entry(program.win, 'serie/musica.mp3');
  await song.scrollIntoViewIfNeeded();
  await song.click();
  await program.win.waitForTimeout(500);
  await song.dblclick();
  await expect.poll(music, { timeout: 30_000 }).toBe('playing');
  await expect
    .poll(async () => (await musicTime())?.time ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(0.3);
  await closeViewer();
  const episode = entry(program.win, 'serie/ep4.flv');
  await episode.scrollIntoViewIfNeeded();
  await episode.click();
  await program.win.waitForTimeout(500);
  await episode.dblclick();
  await playingInViewer();
  await expect.poll(music, { timeout: 30_000 }).toBe('paused');
  expect((await musicTime())?.paused).toBe(true);
  await closeViewer();
  // Back from the video, the music resumes on its own.
  await expect.poll(music, { timeout: 30_000 }).toBe('playing');
  const resumedAt = (await musicTime())?.time ?? 0;
  await expect
    .poll(async () => (await musicTime())?.time ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(resumedAt + 0.3);
});

test('arquivo que não toca mostra o erro no visualizador, sem janela preta', async () => {
  await entry(program.win, 'serie/quebrado.mkv').dblclick();
  await expect(program.win.getByTitle('Fechar (Esc)').first()).toBeVisible({ timeout: 30_000 });
  expect(await windowCount()).toBe(1);
  await closeViewer();
});

test('mpv só com opt-in em Ferramentas, na janela dele', async () => {
  const player = (...command: unknown[]) =>
    program.app.evaluate(
      (_electron, cmd) =>
        (globalThis as unknown as { __localDrivePlayer?: { command: (c: unknown[]) => Promise<unknown> } })
          .__localDrivePlayer?.command(cmd),
      command
    );
  await program.win.evaluate(() =>
    localStorage.setItem('localdrive_native_player_optin', '1')
  );
  await entry(program.win, 'serie/ep4.flv').dblclick();
  await expect
    .poll(async () => player('get_property', 'filename'), { timeout: 30_000 })
    .toBe('ep4.flv');
  await expect
    .poll(async () => Number(await player('get_property', 'width')), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await player('quit');
  await program.win.evaluate(() =>
    localStorage.removeItem('localdrive_native_player_optin')
  );
  expect(program.errors).toEqual([]);
});
