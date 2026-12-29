import fs from 'node:fs';
import path from 'node:path';
import { back, connect, entry, expect, launch, tempDir, test, write, type Running } from './app';

const work = tempDir('pastas');
const hd = path.join(work, 'HD');
let program: Running;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  for (let i = 0; i < 5000; i += 1) write(path.join(hd, 'muitos', `arquivo${String(i).padStart(5, '0')}.txt`), 'x'.repeat(100));
  write(path.join(hd, 'datas', 'antigo.txt'), 'a'.repeat(10), '2022-05-05');
  write(path.join(hd, 'datas', 'grande.txt'), 'a'.repeat(9000), '2023-05-05');
  write(path.join(hd, 'datas', 'novo.txt'), 'a'.repeat(100), '2025-05-05');
  write(path.join(hd, 'organizar', 'foto.jpg'), 'x', '2022-03-10');
  write(path.join(hd, 'organizar', 'nota.txt'), 'x', '2024-07-22');
  write(path.join(hd, 'destino', 'ja-estava.txt'));
  write(path.join(hd, 'mover', 'relatorio.txt'), 'conteudo do relatorio');
  write(path.join(hd, 'vigiada', 'ja-estava.txt'));
  program = await launch(path.join(work, 'perfil'), [hd]);
  await connect(program.win, hd, 'muitos');
});

test.afterAll(async () => {
  await program?.close();
});

const open = async (dir: string, first: string) => {
  const { win } = program;
  await entry(win, dir).dblclick();
  await entry(win, first).waitFor();
};

const goBack = async () => {
  await back(program.win);
  await entry(program.win, 'muitos').waitFor();
};

/** Time until the folder is on screen, measured inside the page. */
const timed = async (dir: string, first: string) =>
  program.win.evaluate(async ([d, f]) => {
    const has = () => !!document.querySelector(`[data-entry-path="${f}"]`);
    const start = performance.now();
    document.querySelector(`[data-entry-path="${d}"]`)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    while (!has() && performance.now() - start < 30_000) await new Promise((r) => setTimeout(r, 16));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return Math.round(performance.now() - start);
  }, [dir, first]);

test('pasta com 5.000 arquivos abre e reabre depressa', async () => {
  const first = await timed('muitos', 'muitos/arquivo00000.txt');
  await goBack();
  const second = await timed('muitos', 'muitos/arquivo00000.txt');
  await goBack();
  console.log(`::notice title=Pasta com 5000 arquivos::abrir ${first} ms, abrir de novo ${second} ms`);
  expect(first).toBeLessThan(2500);
  expect(second).toBeLessThan(1500);
});

test('classificar por data e por tamanho muda a ordem, e dá para inverter', async () => {
  const { win } = program;
  await open('datas', 'datas/antigo.txt');
  const order = () =>
    win.evaluate(() =>
      [...new Map([...document.querySelectorAll<HTMLElement>('[data-entry-path^="datas/"]')].map((e) => [e.dataset.entryPath!, e.getBoundingClientRect()]))]
        .filter(([, r]) => r.width > 0)
        .sort((a, b) => a[1].top - b[1].top || a[1].left - b[1].left)
        .map(([p]) => p.slice(6, -4))
        .join(' ')
    );
  const select = win.locator('select[aria-label="Classificar itens"]').first();
  await select.selectOption('lastModified');
  await expect.poll(order).toBe('novo grande antigo');
  await select.selectOption('size');
  await expect.poll(order).toBe('grande novo antigo');
  await win.getByRole('button', { name: 'Inverter ordem' }).first().click();
  await expect.poll(order).toBe('antigo novo grande');
  await select.selectOption('name');
  await goBack();
});

test('organizar por data usa a data do arquivo, não a de hoje', async () => {
  const { win } = program;
  await open('organizar', 'organizar/foto.jpg');
  await win.locator('summary[title="Mais ações e ferramentas"]').first().click();
  await win.getByRole('button', { name: 'Organizador de pastas' }).first().click();
  const dialog = win.getByRole('dialog').first();
  await dialog.getByRole('button', { name: /Data/ }).first().click();
  await dialog.getByRole('button', { name: /^(Organizar|Mover|Aplicar).*(arquivo|item)/i }).last().click();
  await expect.poll(() => fs.existsSync(path.join(hd, 'organizar', 'foto.jpg'))).toBe(false);
  const tree = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(path.join(dir, e.name)) : [path.relative(path.join(hd, 'organizar'), path.join(dir, e.name))]));
  const moved = tree(path.join(hd, 'organizar')).join(' | ');
  expect(moved).toMatch(/2022.*foto\.jpg/);
  expect(moved).toMatch(/2024.*nota\.txt/);
  await win.keyboard.press('Escape');
});
