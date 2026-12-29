import { expect, test, type Page } from '@playwright/test';
import { openReal } from './real-folder';

test.skip(({ isMobile }) => isMobile, 'arrastar e soltar é coberto no computador');

/** segredo.txt, password "senha123" (7z a -psenha123). */
const PROTECTED_ZIP =
  'UEsDBBQAAQAAAEUBnV2uswNEHQAAABEAAAALAAAAc2VncmVkby50eHTUFD5QT3ddBrSA3eAIYGVCBeCgBfQsfH1XP/WaiVBLAQI/AxQAAQAAAEUBnV2uswNEHQAAABEAAAALACQAAAAAAAAAIICkgQAAAABzZWdyZWRvLnR4dAoAIAAAAAAAAQAYAEwWH/col90BAAAAAAAAAAAAAAAAAAAAAFBLBQYAAAAAAQABAF0AAABGAAAAAAA=';

/** Drops a file on the file list, the way an archive tool that has not extracted yet delivers it. */
async function dropEmpty(page: Page, name: string, type: string) {
  await page.locator('[data-entry-path="Biologia"]').first().evaluate(
    (row, [fileName, mime]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([], fileName, { type: mime }));
      const list = (row as HTMLElement).closest(".ld-explorer-root") as HTMLElement;
      for (const kind of ['dragenter', 'dragover', 'drop']) {
        list.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    },
    [name, type]
  );
}

const exists = (page: Page, name: string) =>
  page.evaluate(async (fileName) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    return root.getFileHandle(fileName).then(
      () => true,
      () => false
    );
  }, name);

test('arquivo que chega vazio não é gravado sem a pessoa pedir', async ({ page }) => {
  await openReal(page);
  await dropEmpty(page, 'anotacao.txt', 'text/plain');
  await expect(page.getByText('"anotacao.txt" chegou vazio').first()).toBeVisible();
  await page.waitForTimeout(2500);
  expect(await exists(page, 'anotacao.txt')).toBe(false);
  await page.getByRole('button', { name: 'Criar vazio assim mesmo' }).first().click();
  await expect.poll(() => exists(page, 'anotacao.txt')).toBe(true);
});

test('PDF vazio nunca oferece criação', async ({ page }) => {
  await openReal(page);
  await dropEmpty(page, 'contrato.pdf', 'application/pdf');
  await expect(page.getByText('"contrato.pdf" chegou vazio').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Criar vazio assim mesmo' })).toHaveCount(0);
  expect(await exists(page, 'contrato.pdf')).toBe(false);
});

test('abrir um ZIP com senha explica o que fazer', async ({ page }) => {
  await openReal(page);
  await page.evaluate(async (b64) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    const w = await (await root.getFileHandle('protegido.zip', { create: true })).createWritable();
    await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    await w.close();
  }, PROTECTED_ZIP);
  await page.keyboard.press('F5');
  await page.locator('[data-entry-path="protegido.zip"]').first().dblclick();
  await expect(page.getByText(/Este ZIP é protegido por senha/)).toBeVisible();
});
