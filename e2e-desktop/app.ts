/**
 * The real program, on a real folder of the disk. With LD_APP_EXE the installed
 * .exe is tested (Windows CI); without it, Electron opens desktop-app/.
 */
import { _electron as electron, test as base, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export { expect };

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INSTALLED = process.env.LD_APP_EXE || '';
const EXE = process.platform === 'win32' ? '.exe' : '';

/** The FFmpeg that ships with the program, also used to make the test videos. */
export const FFMPEG = INSTALLED
  ? path.join(path.dirname(INSTALLED), 'resources', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', `ffmpeg${EXE}`)
  : path.join(ROOT, 'desktop-app', 'node_modules', 'ffmpeg-static', `ffmpeg${EXE}`);

export const ffmpeg = (...args: string[]) => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

// Not under AppData, where os.tmpdir() is on Windows: the program and the
// browser refuse to open system folders. RUNNER_TEMP is outside it.
export const tempDir = (name: string) =>
  fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), `ld-${name}-`)));

/** A file with this modification date (noon, so no time zone changes the day). */
export function write(file: string, content: string | Buffer = 'x', day?: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (day) {
    const at = new Date(`${day}T12:00:00`);
    fs.utimesSync(file, at, at);
  }
}

export interface Running {
  app: ElectronApplication;
  win: Page;
  errors: string[];
  close: () => Promise<void>;
}

export async function launch(profile: string, knownFolders: string[] | null): Promise<Running> {
  fs.mkdirSync(profile, { recursive: true });
  if (knownFolders) fs.writeFileSync(path.join(profile, 'known-folders.json'), JSON.stringify(knownFolders));
  const flags = [`--user-data-dir=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
  const app = await electron.launch(
    INSTALLED
      ? { executablePath: INSTALLED, args: flags, timeout: 90_000 }
      : { executablePath: createRequire(import.meta.url)('electron') as string, args: [path.join(ROOT, 'desktop-app'), ...flags], timeout: 90_000 }
  );
  // Kept now: it cannot be asked for after the program has ended.
  const child = app.process();
  const output: string[] = [];
  child.stderr?.on('data', (data) => output.push(String(data)));
  child.stdout?.on('data', (data) => output.push(String(data)));
  const started = Date.now();
  let win: Page;
  try {
    win = await app.firstWindow({ timeout: 100_000 });
  } catch (error) {
    // Asking the main process fails too when a modal error box is blocking it.
    const state = await Promise.race([
      // What the person would see: asked to the program itself.
      app.evaluate(async ({ app: a, BrowserWindow }) => {
        const within = (p: Promise<unknown>) => Promise.race([p, new Promise((r) => setTimeout(() => r('sem resposta'), 5000))]).catch((e) => String(e));
        const w = BrowserWindow.getAllWindows()[0];
        const url = w?.webContents.getURL() ?? '';
        return {
          ready: a.isReady(),
          windows: BrowserWindow.getAllWindows().length,
          lock: a.hasSingleInstanceLock(),
          url,
          loading: w?.webContents.isLoading(),
          visible: w?.isVisible(),
          screen: await within(w ? w.webContents.executeJavaScript('document.body.innerText.slice(0, 200)') : Promise.resolve('')),
          server: await within(url ? fetch(url).then((r) => r.status) : Promise.resolve('sem endereço')),
        };
      }),
      new Promise((resolve) => setTimeout(() => resolve('processo principal não responde'), 20_000)),
    ]).catch((e: Error) => e.message);
    console.log('SEM JANELA', JSON.stringify({ state, exitCode: child.exitCode, output: output.join('').slice(-1500) }));
    child.kill();
    throw error;
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (seconds >= 10) console.log(`::notice title=Abertura lenta::a janela levou ${seconds} s para aparecer`);
  const errors: string[] = [];
  win.on('pageerror', (error) => errors.push(error.message));
  await win.waitForLoadState('domcontentloaded');
  try {
    await win.getByRole('button', { name: /Configurações/ }).first().waitFor({ timeout: 60_000 });
  } catch (error) {
    await report(win, errors, output);
    throw error;
  }
  return {
    app,
    win,
    errors,
    close: async () => {
      // Wait for the process to end: until then it holds the profile, and a
      // second start would give up without opening a window.
      const ended = child.exitCode !== null ? Promise.resolve() : new Promise((resolve) => child.once('exit', resolve));
      // exit(), not quit(): the program would otherwise hide in the tray.
      await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
      const stuck = setTimeout(() => child.kill(), 15_000);
      await ended;
      clearTimeout(stuck);
    },
  };
}

/** When the program does not start: what is on screen, written to the log. */
async function report(win: Page, errors: string[], output: string[]): Promise<void> {
  const seen = await win
    .evaluate(() => ({ url: location.href, size: `${innerWidth}x${innerHeight}`, text: document.body.innerText.slice(0, 600) }))
    .catch((e: Error) => ({ url: win.url(), size: '?', text: e.message }));
  console.log('NAO ABRIU', JSON.stringify({ ...seen, errors: errors.slice(0, 5), output: output.join('').slice(-800) }));
  const picture = await win.screenshot({ type: 'jpeg', quality: 35 }).catch(() => null);
  if (picture && !reported) console.log(`TELA-JPEG ${picture.toString('base64')}`);
  reported = true;
}
let reported = false;

/**
 * Opens the program as Windows does, with no test tool attached to it. Attached
 * while another computer is calling the program, Playwright sometimes leaves the
 * window unloaded; without it that did not happen once in 76 starts.
 */
export function startAsUsual(profile: string): { windowShown: () => boolean; close: () => Promise<void> } {
  const flags = [`--user-data-dir=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
  const child = INSTALLED
    ? spawn(INSTALLED, flags, { stdio: 'ignore' })
    : spawn(createRequire(import.meta.url)('electron') as string, [path.join(ROOT, 'desktop-app'), ...flags], { stdio: 'ignore' });
  const ended = new Promise((resolve) => child.once('exit', resolve));
  return {
    // Only Windows can be asked; elsewhere there is nothing to check.
    windowShown: () =>
      process.platform !== 'win32' ||
      execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).MainWindowHandle`]).toString().trim() !== '0',
    close: async () => {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      else child.kill('SIGKILL');
      await ended;
    },
  };
}

/** Connects a folder the way the person does: the program gets a real handle. */
export async function connect(win: Page, folder: string, first: string): Promise<void> {
  await win.evaluate(() => {
    const w = window as unknown as { __got?: Promise<unknown> };
    window.addEventListener('dragover', (e) => e.preventDefault(), true);
    window.addEventListener('drop', (e) => {
      if (w.__got) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      w.__got = (e.dataTransfer!.items[0] as unknown as { getAsFileSystemHandle: () => Promise<unknown> }).getAsFileSystemHandle();
    }, true);
  });
  const cdp = await win.context().newCDPSession(win);
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 600, y: 400, data: { items: [], files: [folder], dragOperationsMask: 1 } });
  }
  await win.evaluate(async () => {
    const handle = await (window as unknown as { __got: Promise<unknown> }).__got;
    (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => handle;
  });
  await win.getByRole('button', { name: /Conectar pasta do HD/ }).first().click();
  await entry(win, first).waitFor({ timeout: 60_000 });
  // The folder's index is still being built in the background.
  await win.waitForTimeout(2000);
}

export const entry = (win: Page, entryPath: string) => win.locator(`[data-entry-path="${entryPath}"]`).first();

export const back = (win: Page) => win.keyboard.press('Alt+ArrowLeft');

export const test = base;
