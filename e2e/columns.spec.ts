import { expect } from '@playwright/test';
import { openReal, test } from './real-folder';

test.use({ serviceWorkers: 'block' });

test('na exibição em colunas, arrastar move entre as colunas', async ({ page, isMobile }) => {
  test.skip(isMobile, 'arrastar é do computador');
  await openReal(page);
  const columns = page.getByRole('treegrid', { name: 'Visualização em colunas' });
  await page.getByTitle('Visualização em Colunas (Miller Columns)').first().click();
  await expect(columns).toBeVisible();
  const col = (path: string) => columns.locator(`[data-column-path="${path}"]`);
  await col('').locator('[data-entry-path="Biologia"]').click();
  await expect(col('Biologia')).toBeVisible();
  // From the open folder back to the root column, and from the root into a folder.
  const file = col('Biologia').locator('[data-entry-path]').first();
  const path = (await file.getAttribute('data-entry-path'))!;
  const name = path.split('/').pop()!;
  await file.dragTo(col(''), { targetPosition: { x: 100, y: 500 } });
  await expect(col('').locator(`[data-entry-path="${name}"]`)).toBeVisible();
  await expect(col('Biologia').locator(`[data-entry-path="${path}"]`)).toHaveCount(0);

  await col('').locator(`[data-entry-path="${name}"]`).dragTo(col('').locator('[data-entry-path="Biologia"]'));
  await expect(col('').locator(`[data-entry-path="${name}"]`)).toHaveCount(0);
  await expect(col('Biologia').locator(`[data-entry-path="${path}"]`)).toBeVisible();
});
