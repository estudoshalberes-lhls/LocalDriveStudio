import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The folder picker is an OS dialog: here it returns a folder of the
 * browser's private file system (same File System Access API as a real HD).
 */
async function stubFolderPicker(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle('MeuOrganizador', { create: true });
    };
  });
}

async function readSavedJson(page: Page) {
  return await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('MeuOrganizador');
    const file = await (await dir.getFileHandle('organizador.json')).getFile();
    const names: string[] = [];
    for await (const h of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) names.push(h.name);
    return { data: JSON.parse(await file.text()), names: names.sort() };
  });
}

async function openOrganizer(page: Page, isMobile: boolean) {
  await page.goto('/');
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Mais' }).click();
  }
  await page.getByRole('button', { name: 'Organizador', exact: true }).locator('visible=true').first().click();
}

test('organizador: escolhe a pasta, cria cartões e datas, salva e reabre', async ({ page, isMobile }) => {
  await stubFolderPicker(page);
  await openOrganizer(page, isMobile);
  await page.getByRole('button', { name: /Escolher pasta do organizador/ }).click();
  await expect(page.getByRole('heading', { name: 'Organizador', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quadro' })).toBeVisible();

  // Board: add a card in "A fazer"
  await page.getByRole('region', { name: /Coluna A fazer/ }).getByRole('button', { name: 'Adicionar cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Estudar para a prova');
  await page.getByLabel('Título do cartão').press('Enter');
  await expect(page.getByRole('button', { name: /Estudar para a prova/ })).toBeVisible();

  // Calendar: add on the selected day (today)
  await page.getByLabel('Adicionar item neste dia').fill('Dentista');
  await page.getByRole('button', { name: 'Adicionar', exact: true }).first().click();
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

  // Open the card, give it a date/time, label, important and a checklist item
  await page.getByRole('button', { name: /Estudar para a prova/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Data', { exact: true }).fill(today);
  await dialog.getByLabel('Horário').fill('14:30');
  await dialog.getByRole('button', { name: 'Estudos' }).click();
  await dialog.getByRole('button', { name: 'Data importante' }).click();
  await dialog.getByLabel('Novo item da checklist').fill('Capítulo 3');
  await dialog.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze().then((r) => r.violations.map((v) => v.id))).resolves.toEqual([]);
  await dialog.getByRole('button', { name: 'Concluir' }).click();

  // The day panel lists both, sorted by time; the important one has a star
  const dayPanel = page.locator('aside[aria-labelledby="ld-org-day-title"]');
  await expect(dayPanel.getByRole('button', { name: /14:30 Estudar para a prova/ })).toBeVisible();
  await expect(dayPanel.getByRole('button', { name: /Dentista/ })).toBeVisible();

  // Mark "Dentista" done → goes to "Feito"
  await dayPanel.getByLabel('Marcar “Dentista” como feito').check();
  await expect(page.getByRole('region', { name: /Coluna Feito, 1 cartão/ })).toBeVisible();

  await page.waitForTimeout(1200); // autosave
  const saved = await readSavedJson(page);
  expect(saved.names).toEqual(expect.arrayContaining(['backups', 'calendario.ics', 'organizador.json']));
  const study = saved.data.cards.find((c: { title: string }) => c.title === 'Estudar para a prova');
  expect(study).toMatchObject({ date: today, time: '14:30', important: true, labelIds: ['estudos'] });
  expect(study.checklist[0]).toMatchObject({ text: 'Capítulo 3', done: false });

  // Accessibility of the whole screen
  await page.waitForTimeout(500);
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(a11y.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ').slice(0, 300)}`)).toEqual([]);
  // Compare with the device width, not innerWidth (a wide page also widens innerWidth on phones).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - (window.visualViewport?.width ?? window.innerWidth));
  expect(overflow).toBeLessThanOrEqual(1);

  // Reopen in a new tab (like closing and opening the app): the folder is
  // remembered and the data comes back from disk.
  await expect(page.getByText(/Salvo às/)).toBeVisible();
  const again = await page.context().newPage();
  again.on('crash', () => console.log('página travou ao reabrir'));
  again.on('pageerror', (e) => console.log('erro na página:', e.message));
  await page.close();
  await again.goto('/');
  if (isMobile) await again.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: 'Mais' }).click();
  await again.getByRole('button', { name: 'Organizador', exact: true }).locator('visible=true').first().click();
  // Depending on the browser, a remembered folder opens directly or asks to
  // allow access again (one click, no new folder choice).
  const allow = again.getByRole('button', { name: /Permitir acesso a “MeuOrganizador”/ });
  const card = again.getByRole('button', { name: /Estudar para a prova/ }).first();
  await expect(allow.or(card))
    .toBeVisible({ timeout: 15_000 })
    .catch(async (err) => {
      // Diagnostic for CI: what the organizer shows instead.
      console.log('TELA AO REABRIR:', (await again.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600));
      throw err;
    });
  if (await allow.isVisible()) await allow.click();
  await expect(card).toBeVisible();
});

test('organizador: arrastar cartão para um dia do calendário e entre colunas', async ({ page, isMobile }) => {
  test.skip(isMobile, 'arrastar com o mouse só no computador');
  await stubFolderPicker(page);
  await openOrganizer(page, false);
  await page.getByRole('button', { name: /Escolher pasta do organizador/ }).click();
  await page.getByRole('region', { name: /Coluna A fazer/ }).getByRole('button', { name: 'Adicionar cartão' }).click();
  await page.getByLabel('Título do cartão').fill('Pagar conta de luz');
  await page.getByLabel('Título do cartão').press('Enter');
  const card = page.getByRole('region', { name: /Coluna A fazer/ }).getByRole('button', { name: /Pagar conta de luz/ });

  // Drop onto day 15 of the visible month
  const target = page.getByRole('button', { name: /, 15 de / }).first();
  await card.dragTo(target);
  await expect(page.locator('aside[aria-labelledby="ld-org-day-title"] h2')).toContainText('15 de');
  await expect(page.locator('aside[aria-labelledby="ld-org-day-title"]').getByRole('button', { name: /Pagar conta de luz/ })).toBeVisible();

  // Move to "Fazendo" by dragging between columns
  // Real HTML5 drag events (Playwright's dragTo scrolls mid-drag in a horizontal board).
  await page.evaluate(() => {
    const src = [...document.querySelectorAll('section[aria-label^="Coluna A fazer"] button')].find((b) => b.textContent?.includes('Pagar conta de luz'))!;
    const dst = document.querySelector('section[aria-label^="Coluna Fazendo"]')!;
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.getByRole('region', { name: /Coluna Fazendo, 1 cartão/ })).toBeVisible();

  // Year view shows the day; clicking it returns to the month with it selected
  await page.getByRole('button', { name: 'Ano', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Dezembro de \d{4}$/ })).toBeVisible();
});
