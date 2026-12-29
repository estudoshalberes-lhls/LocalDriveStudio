import { expect, test, type Page } from '@playwright/test';
import { openReal } from './real-folder';

test.skip(({ isMobile }) => isMobile, 'o aplicativo instalado é só no computador');

/**
 * Pretends to be the installed app: the native calls act on the same private
 * folder the page uses, under the fake disk path /disco/Estudos.
 */
async function fakeDesktop(page: Page, opts: { wrongFolder?: boolean } = {}) {
  await page.addInitScript(({ wrongFolder }) => {
    const calls = { listDir: 0, copyFile: 0 };
    const locate = async (abs: string) => {
      if (!abs.startsWith('/disco/Estudos')) throw new Error('fora da pasta');
      const parts = abs.slice('/disco/Estudos'.length).split('/').filter(Boolean);
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
      return { dir, name: parts.at(-1) };
    };
    const open = async (abs: string) => {
      const { dir, name } = await locate(abs);
      if (!name) return dir;
      return dir.getFileHandle(name).catch(() => dir.getDirectoryHandle(name));
    };
    (window as any).nativeCalls = calls;
    (window as any).localDriveDesktop = {
      resolveFolder: async () => '/disco/Estudos',
      nativeFs: {
        async listDir(abs: string) {
          calls.listDir++;
          const dir: any = await open(abs);
          const out = [];
          for await (const h of dir.values()) {
            const file = h.kind === 'file' ? await h.getFile() : null;
            out.push({ name: h.name, kind: h.kind, size: file?.size ?? 0, lastModified: file?.lastModified ?? 0 });
          }
          return out;
        },
        async stat(abs: string) {
          if (wrongFolder) throw new Error('não encontrado');
          await open(abs);
          return { isDirectory: false, size: 0, lastModified: 0 };
        },
        async copyFile(src: string, dest: string) {
          calls.copyFile++;
          const file = await ((await open(src)) as FileSystemFileHandle).getFile();
          const { dir, name } = await locate(dest);
          const w = await (await dir.getFileHandle(name!, { create: true })).createWritable();
          await w.write(file);
          await w.close();
          return { ok: true, size: file.size, lastModified: file.lastModified };
        },
      },
    };
  }, opts);
}

const read = (page: Page, parts: string[]) =>
  page.evaluate(async (path) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    for (const p of path.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    return (await (await dir.getFileHandle(path.at(-1)!)).getFile()).size;
  }, parts);

async function duplicateApostila(page: Page) {
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await page.locator('[data-entry-path="Biologia/Apostila.pdf"]').first().click({ button: 'right' });
  await page.getByText('Fazer uma cópia').click();
  await expect(page.locator('[data-entry-path*="Apostila ("], [data-entry-path*="Apostila - "], [data-entry-path*="Apostila copy"]').first()).toBeVisible();
}

const copyOf = (page: Page) =>
  page.locator('[data-entry-path*="Apostila"]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-entry-path')!).find((p) => !p.endsWith('/Apostila.pdf'))!
  );

test('no app instalado a listagem usa uma consulta só e a cópia vai direto', async ({ page }) => {
  await fakeDesktop(page);
  await openReal(page);
  await duplicateApostila(page);
  const calls = await page.evaluate(() => (window as any).nativeCalls);
  expect(calls.listDir).toBeGreaterThan(0);
  expect(calls.copyFile).toBe(1);
  const copy = (await copyOf(page)).split('/');
  expect(await read(page, copy)).toBe(await read(page, ['Biologia', 'Apostila.pdf']));
});

test('se o caminho no disco não confere, copia pelo navegador', async ({ page }) => {
  await fakeDesktop(page, { wrongFolder: true });
  await openReal(page);
  await duplicateApostila(page);
  expect((await page.evaluate(() => (window as any).nativeCalls)).copyFile).toBe(0);
  const copy = (await copyOf(page)).split('/');
  expect(await read(page, copy)).toBe(await read(page, ['Biologia', 'Apostila.pdf']));
});
