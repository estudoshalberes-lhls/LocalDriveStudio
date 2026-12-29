import { execFileSync } from 'node:child_process';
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
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=25', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(dir, 'vermelho.mp4'));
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

/** Colour of one point of the real screen, as the person sees it. */
const screenPixel = (x: number, y: number): number[] => {
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap 1,1; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(${x}, ${y}, 0, 0, $b.Size); $c = $b.GetPixel(0,0); "$($c.R) $($c.G) $($c.B)"`;
    return execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim().split(' ').map(Number);
  }
  return [...execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'x11grab', '-video_size', '1x1', '-i', `${process.env.DISPLAY}+${x},${y}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
};

/** The real pointer, moved to one point of the screen. */
const realMove = (x: number, y: number) => {
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name M -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);'; [W.M]::SetCursorPos(${x}, ${y})`]);
  } else execFileSync('xdotool', ['mousemove', String(x), String(y)]);
};

/** A key pressed on the real keyboard: it reaches whatever has the focus. */
const realKey = (key: 'Escape' | 'Right') => {
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys('${key === 'Escape' ? '{ESC}' : '{RIGHT}'}')`]);
  } else execFileSync('xdotool', ['key', key]);
};

/** A real left click at one point of the screen. */
const realClick = (x: number, y: number) => {
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Add-Type -Name M -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);'; [W.M]::SetCursorPos(${x}, ${y}); Start-Sleep -Milliseconds 300; [W.M]::mouse_event(2,0,0,0,[System.UIntPtr]::Zero); [W.M]::mouse_event(4,0,0,0,[System.UIntPtr]::Zero)`,
    ]);
  } else execFileSync('xdotool', ['mousemove', String(x), String(y), 'click', '1']);
};

test('o vídeo aparece dentro da janela do programa e fecha com Esc', async () => {
  const bounds = await program.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.getParentWindow())!.getContentBounds());
  const centre = () => screenPixel(Math.round(bounds.x + bounds.width / 2), Math.round(bounds.y + bounds.height / 2));
  const red = () => {
    const [r, g, b] = centre();
    return r > 180 && g < 80 && b < 80 ? 'vermelho' : `${r},${g},${b}`;
  };
  await entry(program.win, 'serie/vermelho.mp4').dblclick();
  await playing('vermelho.mp4');
  await expect.poll(red, { timeout: 15_000 }).toBe('vermelho');
  // The video is part of the program's window, not a window of its own.
  const host = await program.app.evaluate(({ BrowserWindow }) => {
    const child = BrowserWindow.getAllWindows().find((w) => w.getParentWindow());
    return child ? child.getContentBounds() : null;
  });
  expect(host).toEqual(bounds);
  // Clicking the picture reaches the player: it must not fall through to the program behind.
  realClick(Math.round(bounds.x + bounds.width / 2), Math.round(bounds.y + bounds.height / 2));
  await expect.poll(() => get('pause'), { timeout: 8000 }).toBe(true);
  // Moving the pointer reaches it too (that is what brings up its controls)...
  realMove(bounds.x + 200, bounds.y + 150);
  await expect.poll(() => get('mouse-pos'), { timeout: 8000 }).toMatchObject({ x: 200, y: 150 });
  // ...and so do the keyboard's arrows.
  const before = Number(await get('time-pos'));
  realKey('Right');
  await expect.poll(() => get('time-pos'), { timeout: 8000 }).toBeGreaterThan(before + 3);
  realKey('Escape');
  await expect.poll(() => get('filename')).toBeFalsy();
  await expect.poll(red).not.toBe('vermelho');
});

test('minimizar pausa o vídeo; fechar o programa encerra, para não sobrar som escondido', async () => {
  const main = (action: 'minimize' | 'close' | 'show') =>
    program.app.evaluate(({ BrowserWindow }, what) => {
      const window = BrowserWindow.getAllWindows().find((w) => !w.getParentWindow())!;
      if (what === 'show') {
        window.show();
        window.restore();
      } else window[what]();
    }, action);
  await entry(program.win, 'serie/vermelho.mp4').dblclick();
  await playing('vermelho.mp4');
  // The virtual display used on Linux has no window manager, so nothing minimises there.
  if (process.platform === 'win32') {
    await main('minimize');
    await expect.poll(() => get('pause'), { timeout: 8000 }).toBe(true);
    await main('show');
  }
  await main('close');
  await expect.poll(() => get('filename'), { timeout: 8000 }).toBeFalsy();
  await main('show');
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
