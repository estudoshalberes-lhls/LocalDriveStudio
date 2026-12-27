import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'Estudos');

async function openFixture(page: Page) {
  await page.goto('/');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: /Abrir (pasta )?em modo cópia/ }).first().click(),
  ]);
  await chooser.setFiles(FIXTURE);
  await expect(page.locator('[data-entry-path="Biologia"]').first()).toBeVisible({ timeout: 15_000 });
}

async function expectAccessible(page: Page) {
  await page.waitForTimeout(700); // let transitions settle
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.map((n) => n.target.join(' ') + ' → ' + (n.any[0]?.message ?? '')).join(' | ').slice(0, 600)}`)).toEqual([]);
}

async function expectNoHorizontalScroll(page: Page) {
  // Device width, not innerWidth (a wide page also widens innerWidth on phones).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - (window.visualViewport?.width ?? window.innerWidth));
  expect(overflow).toBeLessThanOrEqual(1);
}

test('página inicial abre sem erros e acessível', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Abrir (pasta )?em modo cópia/ }).first()).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
});

test('explorador lista a pasta e entra nas subpastas', async ({ page, isMobile }) => {
  await openFixture(page);
  await expect(page.locator('[data-entry-path="Matematica"]').first()).toBeVisible();
  await expect(page.locator('[data-entry-path="Resumo.md"]').first()).toBeVisible();
  const folder = page.locator('[data-entry-path="Biologia"]').first();
  if (isMobile) await folder.tap();
  else {
    // Two-click mode (default): one click only highlights.
    await folder.click();
    await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]')).toHaveCount(0);
    await folder.dblclick();
  }
  // Virtualized grid: scroll the entry into view before asserting, like
  // the editor test below (a mounted-but-offscreen row is not visible).
  await expect(async () => {
    await page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first().scrollIntoViewIfNeeded({ timeout: 2000 });
    await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  if (isMobile) {
    // Tapping a folder must navigate, not summon the details overlay over
    // the folder just opened (it only appears on explicit request).
    await expect(page.locator('.ld-details-overlay')).toBeHidden();
  }
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

test('abre documento, planilha e texto nos editores', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openFixture(page);
  // Virtualized grid can remount the row while scrolling: retry until stable.
  await expect(async () => {
    await page.locator('[data-entry-path="Resumo.md"]').first().scrollIntoViewIfNeeded({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await page.locator('[data-entry-path="Resumo.md"]').first().dblclick();
  const editor = page.getByRole('dialog', { name: /Editor de Resumo\.md/ });
  await expect(editor).toBeVisible();
  // Esc right after opening can arrive before the editor is ready: repeat until it closes.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.locator('[data-entry-path="Matematica"]').first().dblclick();
  await page.locator('[data-entry-path="Matematica/notas.csv"]').first().dblclick();
  await expect(page.getByRole('dialog').first()).toBeVisible();
  await expectAccessible(page);
});

test('seleção arrastando o mouse marca vários itens', async ({ page, isMobile }) => {
  test.skip(isMobile, 'arrastar com o mouse só no computador');
  await openFixture(page);
  // Wait for the grid layout to settle (fonts/thumbnails) before measuring,
  // so a late 6px reflow is not mistaken for a selection-bar layout jump.
  await expect(async () => {
    const a = await page.locator('[data-entry-path]').first().boundingBox();
    await page.waitForTimeout(250);
    const b = await page.locator('[data-entry-path]').first().boundingBox();
    expect(a && b && Math.abs(a.y - b.y)).toBeLessThan(1);
  }).toPass({ timeout: 10_000 });
  const first = await page.locator('[data-entry-path]').first().boundingBox();
  const last = await page.locator('[data-entry-path]').last().boundingBox();
  expect(first && last).toBeTruthy();
  const x = first!.x - 6; // side padding, outside the rows
  await page.mouse.move(x, first!.y + 4);
  await page.mouse.down();
  // Medium-icon grid: drag across several items inside the visible area.
  await page.mouse.move(x + 560, Math.min(last!.y + last!.height - 4, first!.y + 420), { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.ld-bar-status').getByText(/\d+ itens selecionados/)).toBeVisible();
  // The selection bar must not push the list (no layout jump).
  const after = await page.locator('[data-entry-path]').first().boundingBox();
  expect(Math.abs(after!.y - first!.y)).toBeLessThan(2);
});

test('ferramentas e paleta de comandos', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openFixture(page);
  // Ferramentas lives inside the collapsed "Mais ferramentas" section.
  await page.getByRole('button', { name: 'Mais ferramentas' }).first().click();
  await page.getByRole('button', { name: 'Ferramentas', exact: true }).first().click();
  await expect(page.getByText('Biblioteca de vídeos (Streaming)').first()).toBeVisible();
  await expectAccessible(page);
});

test('estrutura do mockup: logo e aba na mesma barra, grade mista, lateral enxuto', async ({ page, isMobile }) => {
  test.skip(isMobile, 'estrutura de computador');
  await openFixture(page);
  // Logo + folder tab share the top bar (same vertical band).
  // Scope to the brand/tabs bar with exact text: the status bar also
  // contains "LocalDrive Studio conectado", which made the bare
  // getByText ambiguous (strict mode violation) in CI.
  const logo = await page.locator('.ld-bar-brandtabs').getByText('LocalDrive Studio', { exact: true }).boundingBox();
  const tab = await page.locator('.ld-bar-tabs').getByText('Estudos').first().boundingBox();
  expect(logo && tab).toBeTruthy();
  expect(Math.abs(logo!.y - tab!.y)).toBeLessThan(24);
  // Mixed grid: no Pastas/Arquivos section headers, no visible select-all row.
  await expect(page.getByText('Selecionar todos', { exact: true }).first()).toBeHidden();
  // Slim sidebar: quick access visible, extras collapsed behind Mais ferramentas.
  await expect(page.getByRole('button', { name: 'Mais ferramentas' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ferramentas', exact: true }).first()).toBeHidden();
  // Item count derived from the entries actually rendered, not a rigid
  // fixture size: the repo fixture root has 4 items (2 folders + 2 files),
  // and a hard-coded "6 itens" only passed against a divergent local copy.
  const entryPaths = await page.locator('[data-entry-path]').evaluateAll((nodes) => [
    ...new Set(nodes.map((n) => n.getAttribute('data-entry-path'))),
  ]);
  expect(entryPaths.length).toBeGreaterThan(0);
  await expect(
    page.locator('.ld-bar-status').getByText(new RegExp(`^${entryPaths.length} itens?$`)).first(),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test('popovers fecham ao clicar fora, no Esc e ao escolher; lateral marca um item só', async ({ page, isMobile }) => {
  test.skip(isMobile, 'menus da barra de comandos no computador');
  await openFixture(page);

  // Sidebar: exactly one highlighted entry (the open workspace under
  // Este PC); "Acesso rápido" must not stay lit for every folder.
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(nav.locator('[aria-current="page"]')).toContainText('Estudos');
  await expect(
    nav.getByRole('button', { name: 'Acesso rápido', exact: true }),
  ).not.toHaveClass(/ld-nav-item-active/);

  const openPopovers = page.locator('details[data-ld-popover][open]');
  const sortMenu = page.locator('details[data-ld-popover]', {
    has: page.locator('summary[title="Ordenar itens"]'),
  });

  // Ordenar: opens, outside click closes.
  await sortMenu.locator('summary').click();
  await expect(sortMenu.getByRole('button', { name: 'Tamanho' })).toBeVisible();
  await page.getByRole('heading', { name: 'Estudos' }).first().click();
  await expect(openPopovers).toHaveCount(0);

  // Ordenar: choosing an option applies and closes.
  await sortMenu.locator('summary').click();
  await sortMenu.getByRole('button', { name: 'Tamanho' }).click();
  await expect(openPopovers).toHaveCount(0);

  // Ordenar: Escape closes.
  await sortMenu.locator('summary').click();
  await expect(openPopovers).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(openPopovers).toHaveCount(0);

  // Only one popover at a time: opening "..." closes Ordenar.
  await sortMenu.locator('summary').click();
  await page.locator('summary[title="Mais ações e ferramentas"]').click();
  await expect(openPopovers).toHaveCount(1);
  await expect(sortMenu).not.toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(openPopovers).toHaveCount(0);

  // Search suggestions popover: outside click closes it too.
  await page.getByLabel('Buscar arquivos').click();
  await expect(page.getByText('Operadores:')).toBeVisible();
  await page.getByRole('heading', { name: 'Estudos' }).first().click();
  await expect(page.getByText('Operadores:')).toBeHidden();

  // TopBar "..." overflow: outside click closes it.
  await page.getByRole('button', { name: /Mais opções: comandos/ }).click();
  await expect(page.getByRole('button', { name: /Abrir paleta de comandos/ })).toBeVisible();
  await page.getByRole('heading', { name: 'Estudos' }).first().click();
  await expect(page.getByRole('button', { name: /Abrir paleta de comandos/ })).toBeHidden();
});
