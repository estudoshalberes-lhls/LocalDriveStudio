import { expect, type Page } from '@playwright/test';
import { test, openReal } from './real-folder';

async function openWorkspaceMenu(page: Page) {
  const entry = page.locator('aside [data-workspace-name="Estudos"]');
  await expect(entry).toBeVisible();
  await entry.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Ações da pasta Estudos em Este PC' });
  await expect(menu).toBeVisible();
  return menu;
}

test('lateral Este PC: menu completo do botão direito na pasta', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  const menu = await openWorkspaceMenu(page);
  for (const label of [
    'Abrir',
    'Abrir em nova guia',
    'Fixar no Acesso rápido',
    'Organizar esta pasta',
    /Rotina automática: ativar/,
    'Propriedades',
    'Remover pasta do programa (não apaga do disco)',
  ]) {
    await expect(
      menu.getByRole('menuitem', { name: label, exact: typeof label === 'string' })
    ).toBeVisible();
  }
  // Sem suporte real no navegador: desabilitado com o motivo, nunca botão morto.
  await expect(menu.getByRole('menuitem', { name: /Copiar caminho/ })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: /Abrir no Explorador do Windows/ })).toBeDisabled();
  await expect(menu.getByText(/Só no aplicativo instalado/).first()).toBeVisible();

  // Propriedades: tamanho total, arquivos e subpastas da fixture.
  await menu.getByRole('menuitem', { name: 'Propriedades' }).click();
  await expect(menu.getByText('Tamanho total')).toBeVisible();
  await expect(menu.getByText('Arquivos')).toBeVisible();
  await expect(menu.getByText('7', { exact: true })).toBeVisible();
  await expect(menu.getByText('Subpastas')).toBeVisible();
  await expect(menu.getByText('2', { exact: true })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Voltar' }).click();

  // Fixar no Acesso rápido (e o menu passa a oferecer desafixar).
  await menu.getByRole('menuitem', { name: 'Fixar no Acesso rápido' }).click();
  await expect(page.getByText('Pasta fixada no acesso rápido')).toBeVisible();
  const menu2 = await openWorkspaceMenu(page);
  await expect(menu2.getByRole('menuitem', { name: 'Desafixar do Acesso rápido' })).toBeVisible();
  await menu2.getByRole('menuitem', { name: 'Desafixar do Acesso rápido' }).click();
  await expect(page.getByText('Removido do acesso rápido')).toBeVisible();

  // Organizar esta pasta: organizador já apontado nela.
  const menu3 = await openWorkspaceMenu(page);
  await menu3.getByRole('menuitem', { name: 'Organizar esta pasta' }).click();
  const dialog = page.getByRole('dialog', { name: /Organizar arquivos/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Estudos/).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await expect(dialog).toHaveCount(0);

  // Rotina automática sem regra ainda: abre o organizador na aba da vigia.
  const menu4 = await openWorkspaceMenu(page);
  await menu4.getByRole('menuitem', { name: /Rotina automática: ativar/ }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Pasta vigiada/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ativar vigia nesta pasta' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await expect(dialog).toHaveCount(0);
});

test('lateral Este PC: remover pasta do programa sem apagar do disco, persistindo', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  const menu = await openWorkspaceMenu(page);
  await menu
    .getByRole('menuitem', { name: 'Remover pasta do programa (não apaga do disco)' })
    .click();

  // Confirmação deixa claro que é só sair do programa/lateral.
  await expect(menu.getByText(/não apaga nada do disco/)).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Remover do programa' }).click();

  await expect(page.locator('aside [data-workspace-name="Estudos"]')).toHaveCount(0);

  // Os arquivos continuam no disco (OPFS aqui faz o papel do HD).
  const stillThere = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    const biologia = await root.getDirectoryHandle('Biologia');
    await biologia.getFileHandle('Apostila.pdf');
    return true;
  });
  expect(stillThere).toBe(true);

  // A remoção persiste: recarregando, a pasta não volta para a lateral.
  await page.reload();
  await expect(page.locator('aside [data-workspace-name="Estudos"]')).toHaveCount(0);
});
