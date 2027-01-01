import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

test('organizador: regra por nome PDF + palavra vence o preset tipo+data', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Ir para arquivo/).fill('organizar arquivos autom');
  await page.getByRole('button', { name: /Organizar arquivos automaticamente/ }).first().click();
  await page
    .getByRole('button', { name: 'Por tipo e data (ano-mês-dia)', exact: true })
    .click();

  // Regra por nome: PDF com "apostila" no nome → PDFs/Apostilas.
  await page.getByLabel('Palavra no nome').fill('apostila');
  await page.getByLabel('Tipo da regra por nome').selectOption('pdf');
  await page.getByLabel('Pasta destino da regra por nome').fill('PDFs/Apostilas');
  await page.getByRole('button', { name: 'Adicionar regra por nome' }).click();

  // Lista numerada por prioridade e prévia de→para com o selo da regra.
  await expect(page.getByText('#1')).toBeVisible();
  await expect(page.getByText('“apostila”')).toBeVisible();
  await expect(page.getByText('/PDFs/Apostilas').first()).toBeVisible();
  await expect(page.getByText('regra por nome', { exact: true })).toBeVisible();

  // Quem não casa a palavra segue o preset tipo+data.
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
  await expect(page.getByText(new RegExp(`Texto e Notas/${iso}`)).first()).toBeVisible();

  // A regra fica salva na rotina.
  await page.getByPlaceholder('Nome da rotina...').fill('Tipo+data com apostilas');
  await page.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(page.getByText(/1 regra por nome/)).toBeVisible();

  await page.getByRole('button', { name: /Organizar \d+ arquivos? em \d+ pastas?/ }).click();
  await expect(page.getByRole('dialog', { name: /Organizar arquivos/ })).toHaveCount(0);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
          try {
            const pdfs = await root.getDirectoryHandle('PDFs');
            const apostilas = await pdfs.getDirectoryHandle('Apostilas');
            await apostilas.getFileHandle('Apostila.pdf');
            return true;
          } catch {
            return false;
          }
        }),
      { timeout: 15_000 }
    )
    .toBe(true);
});
