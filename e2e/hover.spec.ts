import { expect } from '@playwright/test';
import { openReal, test } from './real-folder';

test.use({ serviceWorkers: 'block' });

test('a prévia ao passar o mouse de novo não recarrega o arquivo', async ({ page, isMobile }) => {
  test.skip(isMobile, 'passar o mouse é do computador');
  await openReal(page);
  const row = page.locator('[data-entry-path="capa.png"]').first();
  const image = page.getByRole('tooltip').locator('img');
  const hover = async () => {
    const box = (await row.boundingBox())!;
    await page.mouse.move(box.x + 150, box.y + box.height / 2);
    await expect(image).toBeVisible();
    return image.getAttribute('src');
  };
  const first = await hover();
  await page.mouse.move(1, 1);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  expect(await hover()).toBe(first);
});
