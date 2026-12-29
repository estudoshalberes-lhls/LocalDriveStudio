import { expect } from '@playwright/test';
import { openReal, test } from './real-folder';

test.use({ serviceWorkers: 'block' });

// Menus that live inside another menu: opening one must not close its parent.
const SUBMENUS = [
  { parent: 'Mais ações desta pasta', trigger: 'Abrir menu de ferramentas e estúdios da pasta', opens: /Ferramentas desta pasta/ },
  { parent: 'Mais opções de abas e painéis', trigger: 'Salvar ou restaurar perfis de sessão (abas e painel duplo)', opens: /Salvar/ },
  { parent: 'Mais opções de abas e painéis', trigger: 'Sincronização real com alterações feitas no Windows Explorer / Finder', opens: /Sincronização/ },
];

for (const menu of SUBMENUS) {
  test(`o submenu "${menu.trigger.split(' (')[0]}" abre dentro do menu`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'menus de reticências do computador');
    await openReal(page);
    await page.locator(`summary[title="${menu.parent}"]`).click();
    const popover = page.locator(`details[open]:has(> summary[title="${menu.parent}"])`);
    await popover.getByTitle(menu.trigger).click();
    await expect(popover).toHaveCount(1);
    const trigger = popover.getByTitle(menu.trigger);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // The submenu is on screen, not cut off by the parent menu.
    const panel = popover.locator('.ld-submenu');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(menu.opens);
    const [inner, outer] = [await panel.boundingBox(), await popover.locator(':scope > div').boundingBox()];
    expect(inner!.x).toBeGreaterThanOrEqual(outer!.x - 1);
    expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 1);
  });
}

test('os filtros abrem a partir do menu', async ({ page, isMobile }) => {
  test.skip(isMobile, 'menus de reticências do computador');
  await openReal(page);
  await page.locator('summary[title="Mais ações desta pasta"]').click();
  await page.getByTitle('Filtros avançados combináveis e pastas inteligentes').click();
  await expect(page.getByText(/Filtros avançados|Tamanho/).last()).toBeVisible();
});
