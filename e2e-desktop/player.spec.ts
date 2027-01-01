import fs from 'node:fs';
import path from 'node:path';
import { connect, entry, expect, ffmpeg, launch, tempDir, test, type Running } from './app';

const work = tempDir('player');
const hd = path.join(work, 'HD');
let program: Running;
const conversions: string[] = [];
const EPISODES = ['ep1.mkv', 'ep2.avi', 'ep3.wmv', 'ep4.flv'];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const dir = path.join(hd, 'serie');
  fs.mkdirSync(dir, { recursive: true });
  const source = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '60'];
  const codecs = [
    ['-c:v', 'libx265', '-preset', 'ultrafast', '-c:a', 'ac3'],
    ['-c:v', 'mpeg4', '-c:a', 'libmp3lame'],
    ['-c:v', 'wmv2', '-c:a', 'wmav2'],
    ['-c:v', 'flv', '-c:a', 'libmp3lame', '-ar', '44100'],
  ];
  EPISODES.forEach((name, i) => ffmpeg(...source, ...codecs[i], path.join(dir, name)));
  fs.writeFileSync(path.join(dir, 'quebrado.mkv'), 'isto não é um vídeo');
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=600', '-t', '120', '-c:a', 'libmp3lame', path.join(dir, 'musica.mp3'));
  program = await launch(path.join(work, 'perfil'), [hd]);
  program.win.on('request', (r) => {
    if (r.url().includes('/api/media/video-preview')) conversions.push(r.url());
  });
  await connect(program.win, hd, 'serie');
  await program.win.getByRole('button', { name: 'Alternar visualização' }).first().click();
  await entry(program.win, 'serie').dblclick();
  await entry(program.win, 'serie/ep1.mkv').waitFor();
});

test.afterAll(async () => {
  await program?.close();
});

/** Asks the player window itself. */
const player = (...command: unknown[]) =>
  program.app.evaluate(
    (_electron, cmd) => (globalThis as unknown as { __localDrivePlayer?: { command: (c: unknown[]) => Promise<unknown> } }).__localDrivePlayer?.command(cmd),
    command
  );
const get = (property: string) => player('get_property', property);

const playing = async (name: string, from = 0) => {
  await expect
    .poll(async () => ({ file: await get('filename'), picture: Number(await get('width')) > 0, moving: Number(await get('time-pos')) > from + 0.3 }), {
      message: name,
      timeout: 30_000,
    })
    .toEqual({ file: name, picture: true, moving: true });
};

test('duplo clique toca qualquer formato direto, sem converter nada', async () => {
  const start = Date.now();
  await entry(program.win, 'serie/ep1.mkv').dblclick();
  await playing('ep1.mkv');
  // The mpv picture lives in a window of the program, titled with the file.
  const titles = await program.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => w.getTitle())
  );
  expect(titles.some((t) => t.includes('ep1.mkv'))).toBe(true);
  console.log(`::notice title=Player::HEVC em MKV tocando em ${Date.now() - start} ms`);
  for (const name of EPISODES.slice(1)) {
    await player('playlist-next');
    await playing(name);
  }
  await expect(program.win.getByTitle('Fechar (Esc)')).toHaveCount(0);
  expect(conversions, 'pedidos de conversão').toEqual([]);
  await player('quit');
});

test('fechar o player e abrir de novo continua do mesmo ponto', async () => {
  await entry(program.win, 'serie/ep2.avi').dblclick();
  await playing('ep2.avi');
  await player('seek', 30, 'absolute');
  await playing('ep2.avi', 30);
  await player('quit');
  await expect.poll(() => get('filename')).toBeFalsy();
  await entry(program.win, 'serie/ep2.avi').dblclick();
  await expect.poll(async () => Number(await get('time-pos')), { timeout: 30_000 }).toBeGreaterThan(28);
  await player('quit');
});

test('a música para quando o vídeo abre no player', async () => {
  const music = () => program.win.evaluate(() => navigator.mediaSession.playbackState);
  await entry(program.win, 'serie/musica.mp3').dblclick();
  await expect.poll(music).toBe('playing');
  const close = program.win.getByTitle('Fechar (Esc)').first();
  if (await close.isVisible()) await close.click();
  await entry(program.win, 'serie/ep4.flv').dblclick();
  await playing('ep4.flv');
  await expect.poll(music).toBe('paused');
  await player('quit');
});

test('o visualizador continua disponível pelo botão direito', async () => {
  await entry(program.win, 'serie/ep1.mkv').click({ button: 'right' });
  await program.win.getByRole('button', { name: 'Abrir no visualizador (marcar e cortar)' }).click();
  await expect(program.win.getByTitle('Fechar (Esc)').first()).toBeVisible();
  expect(program.errors).toEqual([]);
});

test('o player é uma janela do programa e arquivo que não carrega cai no visualizador', async () => {
  await program.win.getByTitle('Fechar (Esc)').first().click();
  await entry(program.win, 'serie/quebrado.mkv').dblclick();
  // Fallback: the viewer opens inside the program instead of a black window.
  await expect(program.win.getByTitle('Fechar (Esc)').first()).toBeVisible({ timeout: 30_000 });
  const windows = await program.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => w.getTitle())
  );
  expect(windows.filter((t) => t.includes('quebrado'))).toEqual([]);
});
