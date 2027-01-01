import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

test('estrela numa pasta vai para o Acesso rápido e abre por lá', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  // Empty state explains how to star a folder.
  await nav.getByRole('button', { name: 'Acesso rápido', exact: true }).click();
  await expect(page.getByText(/Nenhuma pasta preferida ainda/)).toBeVisible();
  await page.keyboard.press('Escape');

  // Star the Biologia folder from the grid (hover star).
  const folder = page.locator('[data-entry-path="Biologia"]').first();
  await folder.hover();
  await folder.getByRole('button', { name: 'Favoritar Biologia' }).click();

  // It is now listed in the Acesso rápido panel; clicking opens it.
  await nav.getByRole('button', { name: /Acesso rápido/ }).first().click();
  const panel = page.getByRole('menu', { name: 'Pastas preferidas do Acesso rápido' });
  await expect(panel.getByRole('menuitem', { name: /Biologia/ })).toBeVisible();
  await panel.getByRole('menuitem', { name: /Biologia/ }).click();
  await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible({
    timeout: 15_000,
  });

  // Unstar from the panel: back to the empty state.
  await nav.getByRole('button', { name: /Acesso rápido/ }).first().click();
  await panel.hover();
  await panel.getByRole('button', { name: 'Remover Biologia das preferidas' }).click();
  await expect(page.getByText(/Nenhuma pasta preferida ainda/)).toBeVisible();
});

test('organizador: prévia e aplicar Por tipo e data (ano-mês-dia)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Ir para arquivo/).fill('organizar arquivos autom');
  await page.getByRole('button', { name: /Organizar arquivos automaticamente/ }).first().click();
  await page
    .getByRole('button', { name: 'Por tipo e data (ano-mês-dia)', exact: true })
    .click();

  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
  // Preview shows the de→para plan before anything moves.
  await expect(page.getByText(new RegExp(`Texto e Notas/${iso}`)).first()).toBeVisible();

  await page.getByRole('button', { name: /Organizar \d+ arquivos? em \d+ pastas?/ }).click();
  await expect(page.getByRole('dialog', { name: /Organizar arquivos/ })).toHaveCount(0);
  await expect
    .poll(
      () =>
        page.evaluate(async (isoDay) => {
          const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
          try {
            const tipo = await root.getDirectoryHandle('Texto e Notas');
            const dia = await tipo.getDirectoryHandle(isoDay);
            await dia.getFileHandle('Resumo.md');
            return true;
          } catch {
            return false;
          }
        }, iso),
      { timeout: 15_000 }
    )
    .toBe(true);
});
