import { expect } from '@playwright/test';
import { test, openReal } from './real-folder';

const tabStrip = (page: import('@playwright/test').Page) =>
  page.getByRole('group', { name: 'Abas de pastas' });

test('abrir pasta que já tem aba foca nela, sem duplicar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible();
  await expect(tabStrip(page).getByRole('button', { name: 'Biologia', exact: true })).toHaveCount(1);

  // Fixa a aba, volta para a raiz e abre a mesma pasta de novo: uma aba só.
  await tabStrip(page).getByRole('button', { name: 'Fixar aba Biologia' }).click();
  await page.getByRole('button', { name: 'Voltar' }).first().click();
  await expect(page.locator('[data-entry-path="Biologia"]').first()).toBeVisible();
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible();
  const biologiaTabs = tabStrip(page).getByRole('button', { name: 'Biologia', exact: true });
  await expect(biologiaTabs).toHaveCount(1);
  await expect(biologiaTabs.first()).toHaveAttribute('aria-current', 'page');

  // E de novo, pelo voltar/avançar: continua uma só.
  await page.getByRole('button', { name: 'Voltar' }).first().click();
  await expect(page.locator('[data-entry-path="Biologia"]').first()).toBeVisible();
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await expect(biologiaTabs).toHaveCount(1);
});

test('prateleira: ícone após o "..." liga/desliga e move arquivos entre pastas', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  const toggle = page.getByRole('button', { name: /Prateleira/ }).first();
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  // Desativa: a bandeja some; reativa: ela volta.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Prateleira de arquivos')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Prateleira de arquivos')).toBeVisible();

  // Guarda o Resumo.md pelo menu de contexto, navega e move para Biologia.
  await page.locator('[data-entry-path="Resumo.md"]').first().click({ button: 'right' });
  await page.getByRole('button', { name: 'Adicionar à prateleira' }).click();
  await expect(page.getByText('Resumo.md').last()).toBeVisible();
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  await expect(page.locator('[data-entry-path="Biologia/Trabalho.docx"]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Mover aqui' }).click();
  await expect(page.locator('[data-entry-path="Biologia/Resumo.md"]').first()).toBeVisible({
    timeout: 15_000,
  });
});

test('vídeo abre no visualizador interno, sem nova janela', async ({ page, isMobile }) => {
  test.skip(isMobile, 'coberto no computador');
  await openReal(page);

  // Um WebM de verdade, gravado no navegador e guardado na pasta.
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    recorder.start();
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `hsl(${i * 36}, 80%, 50%)`;
      ctx.fillRect(0, 0, 320, 180);
      await new Promise((r) => setTimeout(r, 100));
    }
    recorder.stop();
    await done;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    const bio = await root.getDirectoryHandle('Biologia');
    const w = await (await bio.getFileHandle('aula.webm', { create: true })).createWritable();
    await w.write(new Blob(chunks, { type: 'video/webm' }));
    await w.close();
  });
  await page.reload();
  await page.locator('[data-entry-path="Biologia"]').first().dblclick();
  const videoEntry = page.locator('[data-entry-path="Biologia/aula.webm"]').first();
  await expect(videoEntry).toBeVisible({ timeout: 15_000 });
  const pagesBefore = page.context().pages().length;
  await videoEntry.dblclick();

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          // O vídeo do visualizador, não uma prévia: o maior na tela.
          const v = [...document.querySelectorAll('video')]
            .map((el) => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0 && r.height > 0)
            .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]?.el;
          return Boolean(v && v.videoWidth > 0 && v.readyState >= 2 && !v.paused && v.currentTime > 0.3);
        }),
      { timeout: 30_000 }
    )
    .toBe(true);
  // Nenhuma janela nova: continua uma página só.
  expect(page.context().pages()).toHaveLength(pagesBefore);
});
