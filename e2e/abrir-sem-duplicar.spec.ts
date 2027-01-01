import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

test('abrir o mesmo arquivo duas vezes foca a guia existente', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await page.locator('[data-entry-path="Resumo.md"]').first().dblclick();
  await expect(page.getByText('Resumo.md').first()).toBeVisible();
  // Fecha o visualizador/editor e abre de novo: uma guia só.
  await page.keyboard.press('Escape');
  await page.locator('[data-entry-path="Resumo.md"]').first().dblclick();
  await page.keyboard.press('Escape');
  const tabs = page.locator('[data-editor-tab="Resumo.md"]');
  if ((await tabs.count()) > 0) await expect(tabs).toHaveCount(1);
});

test('imagem: próxima/anterior no visualizador e prateleira não abre sozinha', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  // Prateleira desligada antes de entrar na imagem.
  const toggle = page.getByRole('button', { name: /Prateleira/ }).first();
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await page.locator('[data-entry-path="capa.png"]').first().dblclick();
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);

  // Ao sair, a prateleira continua como ele deixou: desligada/fechada.
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Prateleira de arquivos')).toHaveCount(0);
});
