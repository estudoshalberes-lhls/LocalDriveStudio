import { expect, type Page } from '@playwright/test';
import { openReal, test } from './real-folder';

test.skip(({ isMobile }) => isMobile, 'coberto no computador');

/** Every folder and file of the connected folder, as relative paths. */
const tree = (page: Page) =>
  page.evaluate(async () => {
    const out: string[] = [];
    const walk = async (dir: any, prefix: string) => {
      for await (const h of dir.values()) {
        out.push(prefix + h.name + (h.kind === 'directory' ? '/' : ''));
        if (h.kind === 'directory') await walk(h, prefix + h.name + '/');
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos'), '');
    return out.sort();
  });

async function organizeByDate(page: Page, unit: 'Ano' | 'Mês' | 'Dia', format?: string) {
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Ir para arquivo/).fill('organizar arquivos autom');
  await page.getByRole('button', { name: /Organizar arquivos automaticamente/ }).first().click();
  const dlg = page.getByRole('dialog').last();
  await dlg.getByRole('button', { name: /Pasta \+ subpastas/ }).click();
  await dlg.getByText('Por dia, mês ou ano').click();
  // Date only: drop the default "type" criterion.
  await dlg.getByRole('button', { name: /Tipo de arquivo/ }).first().click();
  await dlg.getByRole('group', { name: 'Separar datas por' }).getByRole('button', { name: unit }).click();
  if (format) await dlg.getByLabel('Formato das pastas de data').selectOption(format);
  await dlg.getByRole('button', { name: /^Organizar \d+ arquivos/ }).click();
  await expect(page.getByRole('dialog', { name: /Organizar arquivos/ })).toHaveCount(0);
  await page.waitForTimeout(2500);
}

test('com um PDF aberto, "Explorar pastas" volta para as pastas', async ({ page }) => {
  await openReal(page);
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await page.locator('[data-entry-path="Biologia/Apostila.pdf"]').first().dblclick();
  await expect(page.getByRole('dialog', { name: /Apostila\.pdf/ })).toBeVisible();
  // A real click: fails if the file name is drawn on top of the button.
  await page.getByRole('button', { name: /Explorar pastas/ }).click({ timeout: 5000 });
  await expect(page.getByRole('dialog', { name: /Apostila\.pdf/ })).toHaveCount(0);
  await expect(page.locator('[data-entry-path="Biologia/Apostila.pdf"]').first()).toBeVisible();
});

test('organizar por dia e depois por mês não deixa pasta vazia', async ({ page }) => {
  await openReal(page);
  const files = (t: string[]) => t.filter((p) => !p.endsWith('/'));
  const total = files(await tree(page)).length;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');

  await organizeByDate(page, 'Dia', 'day');
  const byDay = await tree(page);
  const day = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}/`;
  expect(byDay.filter((p) => p.endsWith('/'))).toEqual([day]);
  expect(files(byDay)).toHaveLength(total);

  await organizeByDate(page, 'Mês', 'month');
  const byMonth = await tree(page);
  expect(byMonth.filter((p) => p.endsWith('/'))).toEqual([`${now.getFullYear()}-${pad(now.getMonth() + 1)}/`]);
  expect(files(byMonth)).toHaveLength(total);
});
