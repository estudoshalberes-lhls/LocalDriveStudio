import { expect, type Page } from '@playwright/test';
import { test } from './real-folder';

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

test.describe('visualizador', () => {
  /** Pictures mixed with text files, so that stepping has something to skip. */
  async function openPictures(page: Page) {
    await openFolder(page);
    await page.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Ux');
      for (const name of ['praia.png', 'serra.png', 'campo.png']) {
        const canvas = new OffscreenCanvas(320, 200);
        const paint = canvas.getContext('2d')!;
        paint.fillStyle = '#2563eb';
        paint.fillRect(0, 0, 320, 200);
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(await canvas.convertToBlob({ type: 'image/png' }));
        await w.close();
      }
    });
    await page.keyboard.press('F5');
    await row(page, 'praia.png').waitFor();
  }
  // The viewer has its own tab bar.
  const tabs = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^Fechar guia / });
  const shown = (page: Page, name: string) => expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  const open = async (page: Page, name: string, isMobile: boolean) => {
    if (isMobile) await row(page, name).click();
    else await row(page, name).dblclick();
    await shown(page, name);
  };

  test('a seta passa para a próxima imagem na mesma guia, só entre imagens', async ({ page, isMobile }) => {
    await openPictures(page);
    await open(page, 'campo.png', isMobile);
    for (const next of ['praia.png', 'serra.png', 'campo.png']) {
      await page.keyboard.press('ArrowRight');
      await shown(page, next);
    }
    await page.keyboard.press('ArrowLeft');
    await shown(page, 'serra.png');
    await expect(tabs(page)).toHaveCount(1);
  });

  test('os botões sobre a imagem também passam, inclusive no celular', async ({ page, isMobile }) => {
    await openPictures(page);
    await open(page, 'campo.png', isMobile);
    await page.getByRole('button', { name: 'Próxima imagem' }).click();
    await shown(page, 'praia.png');
    await page.getByRole('button', { name: 'Imagem anterior' }).click();
    await shown(page, 'campo.png');
  });

  test('passar entre documentos troca o arquivo na mesma guia', async ({ page, isMobile }) => {
    test.skip(isMobile, 'atalho de teclado');
    await openFolder(page);
    await open(page, 'dois.txt', false);
    await page.keyboard.press('Alt+ArrowRight');
    await shown(page, LONG_NAME);
    await expect(tabs(page)).toHaveCount(1);
  });
});

test('abrir um FLV carrega o arquivo uma vez, não sem parar', async ({ page, isMobile }) => {
  await openFolder(page);
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Ux');
    // Header plus one H.264 tag: enough for the codec probe that caused the loop.
    const flv = new Uint8Array([
      0x46, 0x4c, 0x56, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0,
      9, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0x17, 0, 0, 0, 0, 0, 0, 0, 16,
    ]);
    const w = await (await dir.getFileHandle('antigo.flv', { create: true })).createWritable();
    await w.write(flv);
    await w.close();
  });
  await page.keyboard.press('F5');
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    (window as any).__urls = 0;
    URL.createObjectURL = (value: Blob | MediaSource) => {
      (window as any).__urls += 1;
      return create(value as Blob);
    };
  });
  if (isMobile) await row(page, 'antigo.flv').click();
  else await row(page, 'antigo.flv').dblclick();
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => (window as any).__urls)).toBeLessThan(12);
});
