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
  await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

test('abre documento, planilha e texto nos editores', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openFixture(page);
  await page.locator('[data-entry-path="Resumo.md"]').first().scrollIntoViewIfNeeded();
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
  const first = await page.locator('[data-entry-path]').first().boundingBox();
  const last = await page.locator('[data-entry-path]').last().boundingBox();
  expect(first && last).toBeTruthy();
  const x = first!.x - 6; // side padding, outside the rows
  await page.mouse.move(x, first!.y + 4);
  await page.mouse.down();
  // Large-icon grid: drag inside the visible area (no auto-scroll jump).
  await page.mouse.move(x + 300, Math.min(last!.y + last!.height - 4, first!.y + 320), { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText(/\d+ selecionados/).first()).toBeVisible();
  // The selection bar must not push the list (no layout jump).
  const after = await page.locator('[data-entry-path]').first().boundingBox();
  expect(Math.abs(after!.y - first!.y)).toBeLessThan(2);
});

test('ferramentas e paleta de comandos', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openFixture(page);
  await page.getByRole('button', { name: 'Ferramentas', exact: true }).first().click();
  await expect(page.getByText('Biblioteca de vídeos (Streaming)').first()).toBeVisible();
  await expectAccessible(page);
});
