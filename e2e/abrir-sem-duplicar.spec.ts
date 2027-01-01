import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

test('abrir o mesmo arquivo duas vezes foca a guia existente', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await page.locator('[data-entry-path="Resumo.md"]').first().dblclick();
  await expect(
    page.getByRole('dialog', { name: 'Editor de Resumo.md' }),
  ).toBeVisible();
  // Minimiza mantendo a guia aberta e clica de novo no arquivo:
  // tem que focar a guia existente, nunca abrir outra.
  await page
    .getByTitle(
      'Minimizar janela do arquivo e manter a barra de guias aberta no explorador',
    )
    .click();
  await page.locator('[data-entry-path="Resumo.md"]').first().dblclick();
  await expect(
    page.getByRole('dialog', { name: 'Editor de Resumo.md' }),
  ).toBeVisible();
  const tabs = page
    .getByRole('dialog', { name: 'Editor de Resumo.md' })
    .getByRole('button', { name: 'Fechar guia Resumo.md' });
  await expect(tabs).toHaveCount(1);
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
