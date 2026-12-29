import { expect, test, type Page } from '@playwright/test';

// The service worker would answer for the blocked chunk below.
test.use({ serviceWorkers: 'block' });

const LONG_NAME = 'relatorio-mensal-2026.txt';

/** A real (writable) folder with a few files, already connected. */
async function openFolder(page: Page) {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Ux', { create: true });
  });
  await page.goto('/');
  await page.evaluate(async (long) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Ux', { create: true });
    for (const name of ['um.txt', 'dois.txt', long]) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write('conteudo de ' + name);
      await w.close();
    }
    await dir.getDirectoryHandle('Pasta', { create: true });
  }, LONG_NAME);
  await page.getByRole('button', { name: /Conectar pasta do HD/ }).first().click();
  await row(page, 'um.txt').waitFor();
}

const row = (page: Page, name: string) => page.locator(`[data-entry-path="${name}"]`).first();
const toolbar = (page: Page, title: string) => page.locator(`button[title="${title}"]`);
const details = (page: Page) => page.getByRole('complementary', { name: /Detalhes/ });

test('um editor que falha ao carregar não derruba o programa', async ({ page, isMobile }) => {
  await page.route(/TextCodeEditor-.*\.js/, (route) => route.abort());
  await openFolder(page);
  if (isMobile) await row(page, 'um.txt').click();
  else await row(page, 'um.txt').dblclick();

  const alert = page.getByRole('alert').filter({ hasText: 'Algo deu errado' });
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Fechar' }).click();
  await expect(alert).toBeHidden();
  await expect(row(page, 'dois.txt')).toBeVisible();
});

test.describe('computador', () => {
  test.skip(({ isMobile }) => isMobile, 'mouse e painel lateral');

  test('um clique seleciona o item e libera os botões', async ({ page }) => {
    await openFolder(page);
    await row(page, 'um.txt').click();
    for (const title of ['Recortar (Ctrl+X)', 'Copiar (Ctrl+C)', 'Renomear (F2)', 'Compartilhar com celular/PC na rede']) {
      await expect(toolbar(page, title)).toBeEnabled();
    }
    await expect(page.getByText('1 item selecionado').filter({ visible: true }).first()).toBeVisible();

    await row(page, 'dois.txt').click({ modifiers: ['Control'] });
    await expect(page.getByText('2 itens selecionados').filter({ visible: true }).first()).toBeVisible();
    await row(page, LONG_NAME).click();
    await expect(page.getByText('1 item selecionado').filter({ visible: true }).first()).toBeVisible();

    await row(page, 'um.txt').dblclick();
    await expect(page.locator('.cm-content, textarea').first()).toBeVisible();
  });

  test('o painel Detalhes mostra e usa todos os itens marcados', async ({ page }) => {
    await openFolder(page);
    await row(page, 'um.txt').click();
    await row(page, 'dois.txt').click({ modifiers: ['Control'] });
    await row(page, 'Pasta').click({ modifiers: ['Control'] });

    await expect(details(page).getByText('3 itens selecionados')).toBeVisible();
    await expect(details(page).getByText('2 arquivos · 1 pasta')).toBeVisible();
    await details(page).getByRole('button', { name: 'Excluir' }).click();
    await expect(page.getByRole('dialog').last()).toContainText('Remover 3 itens');
    await page.keyboard.press('Escape');
    await details(page).getByRole('button', { name: 'Limpar seleção' }).click();
    await expect(details(page).getByText('itens selecionados')).toBeHidden();
  });

  test('a barra de comandos não invade o painel Detalhes', async ({ page }) => {
    await openFolder(page);
    await row(page, 'um.txt').click();
    const panel = (await details(page).boundingBox())!;
    const search = (await page.getByPlaceholder(/Pesquisar em/).boundingBox())!;
    const bar = await page.getByPlaceholder(/Pesquisar em/).evaluate((input) => {
      // The framed box around the command buttons and the search field.
      let el: HTMLElement | null = input as HTMLElement;
      while (el && !(parseFloat(getComputedStyle(el).borderTopWidth) > 0 && el.getBoundingClientRect().width > 600)) el = el.parentElement;
      return el!.getBoundingClientRect().right;
    });
    expect(search.x + search.width).toBeLessThanOrEqual(panel.x);
    expect(bar).toBeLessThanOrEqual(panel.x + 1);
  });
});

test.describe('notebook', () => {
  test.skip(({ isMobile }) => isMobile, 'larguras de computador');

  for (const width of [1440, 1366, 1280, 1024]) {
    test(`com o painel Detalhes aberto, a ${width}px o nome aparece e a barra cabe`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await openFolder(page);
      await row(page, LONG_NAME).click();
      await expect(details(page)).toBeVisible();
      const name = row(page, LONG_NAME).getByTitle(LONG_NAME);
      expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      const panel = (await details(page).boundingBox())!;
      const search = (await page.getByPlaceholder(/Pesquisar em/).boundingBox())!;
      expect(search.x + search.width).toBeLessThanOrEqual(panel.x);
      expect(search.width).toBeGreaterThan(100);
    });
  }
});

test('as guias abertas não invadem o painel Detalhes', async ({ page, isMobile }) => {
  test.skip(isMobile, 'painel lateral');
  await openFolder(page);
  await row(page, 'um.txt').dblclick();
  await page.getByRole('button', { name: 'Voltar', exact: false }).first().waitFor();
  await page.keyboard.press('Escape');
  const strip = page.getByRole('navigation', { name: 'Guias de arquivos abertos' });
  await expect(strip).toBeVisible();
  const panel = (await details(page).boundingBox())!;
  const box = (await strip.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x + 1);
});

test('na tela estreita o nome usa o espaço livre', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'tela estreita');
  await openFolder(page);
  const name = row(page, LONG_NAME).getByTitle(LONG_NAME);
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
