import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

test('ícone por extensão na grade, com etiqueta no ícone grande', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);
  // A new folder opens as a details list; the icons are checked in the grid.
  await page.getByRole('button', { name: 'Alternar visualização' }).first().click();
  await page.locator('.grid [data-entry-path="Resumo.md"]').first().waitFor();

  const card = (path: string) => page.locator(`[data-entry-path="${path}"]`).first();

  // Raiz da fixture Estudos: texto, imagem e pasta comum.
  await expect(card('Resumo.md').locator('[data-file-icon="text"]').first()).toBeVisible();
  await expect(card('Resumo.md')).toContainText('MD');
  await expect(card('capa.png').locator('[data-file-icon="image"]').first()).toBeVisible();
  await expect(card('Biologia').locator('[data-file-icon="folder"]').first()).toBeVisible();

  // Vídeos entrou nas pastas conhecidas da lateral.
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav.locator('button', { hasText: 'Vídeos' }).first()).toBeVisible();

  // Dentro de Biologia: PDF e Word, cada um com o seu ícone.
  await card('Biologia').dblclick();
  await expect(card('Biologia/Apostila.pdf')).toBeVisible({ timeout: 15_000 });
  await expect(
    card('Biologia/Apostila.pdf').locator('[data-file-icon="pdf"]').first()
  ).toBeVisible();
  await expect(
    card('Biologia/Trabalho.docx').locator('[data-file-icon="document"]').first()
  ).toBeVisible();
  await expect(card('Biologia/Trabalho.docx')).toContainText('DOCX');
  await expect(
    card('Biologia/Foto da lousa.jpg').locator('[data-file-icon="image"]').first()
  ).toBeVisible();
});
