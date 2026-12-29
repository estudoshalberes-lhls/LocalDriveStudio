import fs from 'node:fs';
import path from 'node:path';
import { back, connect, entry, expect, launch, tempDir, test, write, type Running } from './app';

const work = tempDir('arquivos');
const hd = path.join(work, 'HD');
const content = 'conteúdo do relatório\n'.repeat(5000);
let program: Running;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  write(path.join(hd, 'origem', 'relatorio.txt'), content);
  write(path.join(hd, 'origem', 'apagar.txt'), 'x');
  write(path.join(hd, 'destino', 'ja-estava.txt'));
  write(path.join(hd, 'vigiada', 'antigo.pdf'));
  write(path.join(hd, 'outra', 'nada.txt'));
  program = await launch(path.join(work, 'perfil'), [hd]);
  await connect(program.win, hd, 'origem');
});

test.afterAll(async () => {
  await program?.close();
});

const open = async (dir: string, first: string) => {
  await entry(program.win, dir).dblclick();
  await entry(program.win, first).waitFor();
};

const goBack = async () => {
  await back(program.win);
  await entry(program.win, 'origem').waitFor();
};

test('copiar e colar grava o arquivo igual no disco', async () => {
  const { win } = program;
  await open('origem', 'origem/relatorio.txt');
  await entry(win, 'origem/relatorio.txt').click();
  await win.keyboard.press('Control+c');
  await goBack();
  await open('destino', 'destino/ja-estava.txt');
  await win.keyboard.press('Control+v');
  const copy = path.join(hd, 'destino', 'relatorio.txt');
  await expect.poll(() => (fs.existsSync(copy) ? fs.readFileSync(copy, 'utf8') : '')).toBe(content);
  expect(fs.readFileSync(path.join(hd, 'origem', 'relatorio.txt'), 'utf8')).toBe(content);
  await goBack();
});

test('excluir tira o arquivo da pasta', async () => {
  const { win } = program;
  await open('origem', 'origem/apagar.txt');
  await entry(win, 'origem/apagar.txt').click();
  await win.keyboard.press('Delete');
  const confirm = win.getByRole('button', { name: /^(Excluir|Mover para a lixeira)/ }).filter({ visible: true }).last();
  await confirm.click();
  await expect.poll(() => fs.existsSync(path.join(hd, 'origem', 'apagar.txt'))).toBe(false);
  await goBack();
});

test('o vigia de pasta organiza o que chega, e só o que chega', async () => {
  const { win } = program;
  await open('vigiada', 'vigiada/antigo.pdf');
  await win.locator('summary[title="Mais ações e ferramentas"]').first().click();
  await win.getByRole('button', { name: 'Organizador de pastas' }).first().click();
  const dialog = win.getByRole('dialog').first();
  await dialog.getByRole('button', { name: /Vigias/ }).first().click();
  await dialog.getByRole('button', { name: 'Ativar vigia nesta pasta' }).click();
  await dialog.getByRole('button', { name: 'Fechar' }).last().click();
  await goBack();
  await open('outra', 'outra/nada.txt');
  const folder = path.join(hd, 'vigiada');
  write(path.join(folder, 'novo.pdf'), 'conteudo');
  write(path.join(folder, 'baixando.pdf.crdownload'), 'meio');
  await expect.poll(() => fs.existsSync(path.join(folder, 'novo.pdf')), { timeout: 60_000 }).toBe(false);
  const found = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? found(path.join(dir, e.name)) : [path.relative(folder, path.join(dir, e.name))]));
  expect(found(folder).filter((f) => f.endsWith('novo.pdf'))).toHaveLength(1);
  expect(fs.existsSync(path.join(folder, 'baixando.pdf.crdownload'))).toBe(true);
  expect(fs.existsSync(path.join(folder, 'antigo.pdf'))).toBe(true);
  expect(program.errors).toEqual([]);
});

// Last: it leaves the explorer in the columns view.
test('em colunas, arrastar move o arquivo para a outra pasta', async () => {
  const { win } = program;
  await entry(win, 'origem').waitFor().catch(() => {});
  await win.getByTitle('Visualização em Colunas (Miller Columns)').first().click();
  const columns = win.getByRole('treegrid', { name: 'Visualização em colunas' });
  const column = (dir: string) => columns.locator(`[data-column-path="${dir}"]`);
  await column('').locator('[data-entry-path="destino"]').click();
  await column('destino').locator('[data-entry-path="destino/relatorio.txt"]').dragTo(column(''), { targetPosition: { x: 80, y: 420 } });
  await expect.poll(() => fs.existsSync(path.join(hd, 'relatorio.txt'))).toBe(true);
  expect(fs.existsSync(path.join(hd, 'destino', 'relatorio.txt'))).toBe(false);
});
