import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base, type Page } from '@playwright/test';

/**
 * For tests that connect a real folder: the browser profile lives on disk, as
 * in the installed app. In the default in-memory profile, Chromium itself
 * crashes (SIGTRAP, seen on the GitHub runners) when a private-file-system
 * folder handle is read back from IndexedDB, which the app does on connecting.
 */
export const test = base.extend({
  context: async (
    { playwright, baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, serviceWorkers, contextOptions, launchOptions },
    use
  ) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-perfil-'));
    const context = await playwright.chromium.launchPersistentContext(profile, {
      ...launchOptions,
      ...contextOptions,
      baseURL,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      serviceWorkers,
    });
    await use(context);
    await context.close();
    // Windows lets go of the browser's files a moment after it closes.
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  },
});
const ROOT = path.join(import.meta.dirname, 'fixtures', 'Estudos');
function walk(dir: string, rel = ''): Array<{ p: string; b64: string | null }> {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [{ p: r, b64: null }, ...walk(path.join(dir, e.name), r)] : [{ p: r, b64: fs.readFileSync(path.join(dir, e.name)).toString('base64') }];
  });
}
/** A real (writable) folder handle, from the browser's private file system. */
export async function openReal(page: Page) {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos', { create: true });
  });
  await page.goto('/');
  await page.evaluate(async (files) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos', { create: true });
    for (const f of files) {
      const parts = f.p.split('/');
      let d = root;
      for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true });
      if (f.b64 === null) await d.getDirectoryHandle(parts.at(-1)!, { create: true });
      else {
        const w = await (await d.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
        await w.write(Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)));
        await w.close();
      }
    }
  }, walk(ROOT));
  await page.getByRole('button', { name: /Conectar pasta do HD/ }).first().click();
  await page.locator('[data-entry-path="Biologia"]').first().waitFor();
}
