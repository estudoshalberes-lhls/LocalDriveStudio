import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

async function openAppearance(page: import('@playwright/test').Page) {
  const themeButton = page.getByRole('button', { name: 'Selecionar tema da interface' }).first();
  if (!(await themeButton.isVisible().catch(() => false))) {
    await page
      .getByRole('button', { name: 'Mais opções: comandos, histórico, novo arquivo e aparência' })
      .first()
      .click();
  }
  await themeButton.click();
  await expect(page.getByRole('menu', { name: 'Escolher tema' })).toBeVisible();
}

function rgbOf(color: string): [number, number, number] {
  const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
  // Chromium may serialize color-mix results as color(srgb r g b) in 0..1.
  if (color.startsWith('color(')) return [parts[0] * 255, parts[1] * 255, parts[2] * 255];
  return [parts[0], parts[1], parts[2]];
}

test('cor de destaque recolore o azul: ember avermelha, esmeralda esverdeia', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  // O botão ativo da prateleira é um elemento "azul" (text-blue-600).
  const shelf = page.getByRole('button', { name: /Prateleira/ }).first();
  await expect(shelf).toHaveAttribute('aria-pressed', 'true');

  await openAppearance(page);
  await page.getByRole('radio', { name: 'Destaque Rusty Ember' }).click();
  await page.keyboard.press('Escape');
  const ember = rgbOf(await shelf.evaluate((el) => getComputedStyle(el).color));
  expect(ember[0]).toBeGreaterThan(120); // vermelho dominante
  expect(ember[0]).toBeGreaterThan(ember[2] + 40); // nada de azul

  await openAppearance(page);
  await page.getByRole('radio', { name: 'Destaque Esmeralda' }).click();
  await page.keyboard.press('Escape');
  const emerald = rgbOf(await shelf.evaluate((el) => getComputedStyle(el).color));
  expect(emerald[1]).toBeGreaterThan(emerald[0] + 15); // verde dominante
  expect(emerald[1]).toBeGreaterThan(emerald[2] + 15);
});

test('tema claro não deixa moldura preta, nem com superfície OLED', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await openAppearance(page);
  // Superfície OLED + tema claro: o entorno acompanha o claro.
  const oled = page.getByRole('button', { name: /OLED/ }).first();
  if (await oled.count()) await oled.click();
  await page.getByRole('menuitemradio', { name: /^Claro/ }).first().click();
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('dark')
  );
  await page.keyboard.press('Escape');

  const light = await page.evaluate(() => ({
    body: getComputedStyle(document.body).backgroundColor,
    dark: document.documentElement.classList.contains('dark'),
  }));
  expect(light.dark).toBe(false);
  const [r, g, b] = rgbOf(light.body);
  expect(r).toBeGreaterThan(180);
  expect(g).toBeGreaterThan(180);
  expect(b).toBeGreaterThan(180);

  // E o caminho inverso: escuro volta a escurecer o entorno.
  await openAppearance(page);
  await page.getByRole('menuitemradio', { name: /^Escuro/ }).first().click();
  await page.waitForFunction(() =>
    document.documentElement.classList.contains('dark')
  );
  await page.keyboard.press('Escape');
  const darkBg = rgbOf(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  );
  expect(darkBg[0]).toBeLessThan(60);
  expect(darkBg[1]).toBeLessThan(60);
  expect(darkBg[2]).toBeLessThan(80);
});

test('perfil Essencial esconde ferramentas avançadas e Estúdio traz de volta', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  const toolsMenu = page.locator('summary[title="Mais ações e ferramentas"]');
  const sidebarTools = page.getByRole('button', { name: /Compartilhar HD/ });
  await expect(toolsMenu).toBeVisible();
  await expect(sidebarTools.first()).toBeVisible();

  await openAppearance(page);
  await page
    .getByRole('group', { name: 'Perfil de interface' })
    .getByRole('button', { name: 'Essencial' })
    .click();
  await page.keyboard.press('Escape');

  // Efeito visível na hora: some o "..." de ferramentas e o Ferramentas da
  // lateral; pastas, busca, prateleira e Organizador continuam.
  await expect(toolsMenu).toHaveCount(0);
  await expect(sidebarTools).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Prateleira/ }).first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-ui-profile', 'essential');

  await openAppearance(page);
  await page
    .getByRole('group', { name: 'Perfil de interface' })
    .getByRole('button', { name: 'Estúdio' })
    .click();
  await page.keyboard.press('Escape');
  await expect(toolsMenu).toBeVisible();
  await expect(sidebarTools.first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-ui-profile', 'studio');
});

test('botão direito no Acesso rápido altera a pasta de abertura', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  // O seletor de pasta devolve a pasta Biologia da fixture.
  await page.evaluate(() => {
    (window as any).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const estudos = await root.getDirectoryHandle('Estudos');
      return estudos.getDirectoryHandle('Biologia');
    };
  });

  const imagens = page.getByRole('button', { name: 'Imagens', exact: true }).first();
  await imagens.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: /Ações de Imagens/ });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Alterar pasta de abertura...' }).click();
  await expect(page.getByText('Pasta de abertura alterada')).toBeVisible();

  // Agora o item abre a nova pasta.
  await imagens.click();
  await expect(
    page.locator('[data-entry-path="Biologia/Trabalho.docx"], [data-entry-path="Trabalho.docx"]').first()
  ).toBeVisible({ timeout: 15_000 });
});
