import { expect } from '@playwright/test';
import { openReal, test } from './real-folder';

test.use({ serviceWorkers: 'block' });

for (const width of [1600, 1280, 1024]) {
  test(`editar caminho a ${width}px: as sugestões ficam por cima de tudo`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'barra de caminho do computador');
    await page.setViewportSize({ width, height: 720 });
    await openReal(page);
    const nav = page.getByRole('navigation', { name: 'Caminho da pasta' });
    const box = (await nav.boundingBox())!;
    await nav.click({ position: { x: box.width - 4, y: box.height / 2 } });
    const list = page.getByRole('listbox').filter({ has: page.getByRole('button', { name: /Biologia/ }) });
    await expect(list).toBeVisible();
    // Every suggestion can be seen and clicked: nothing lies on top of it.
    const covered = await list.evaluate((el) =>
      Array.from(el.querySelectorAll('button')).slice(0, 6).flatMap((b) => {
        const r = b.getBoundingClientRect();
        return [r.left + 8, r.left + r.width / 2, r.right - 16]
          .filter((x) => !b.contains(document.elementFromPoint(x, r.top + r.height / 2)))
          .map((x) => `${b.textContent} em x=${Math.round(x)}`);
      })
    );
    expect(covered).toEqual([]);
  });
}
