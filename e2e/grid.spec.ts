import { expect, type Page } from '@playwright/test';
import { test } from './real-folder';

test.use({ serviceWorkers: 'block' });

/** A folder like a real "Downloads": many folders, then loose files. */
async function openMixedFolder(page: Page, zoom: number) {
  await page.addInitScript((z) => {
    window.localStorage.setItem('localdrive:layout-mockup:v2', '1');
    window.localStorage.setItem('localdrive:explorer-zoom-level:v1', String(z));
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Grade', { create: true });
  }, zoom);
  await page.goto('/');
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Grade', { create: true });
    for (let i = 1; i <= 7; i++) await root.getDirectoryHandle(`Pasta ${i} com um nome bem comprido`, { create: true });
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const files: Array<[string, Uint8Array | string]> = [
      ['Chave de Recuperação do disco.txt', 'x'], ['Xerife-TeleDisco-0.9.2.exe', 'x'], ['V-Clicker.exe', 'x'], ['códigos dos anéis das alianças.txt', 'x'],
      ['PUE Launcher.exe', 'x'], ['OPAutoClicker-4.2.exe', 'x'], ['ORGANIZAR_POR_DATA.bat', 'x'], ['foto.png', png], ['manual.pdf', '%PDF-1.4'],
    ];
    for (const [name, data] of files) {
      const w = await (await root.getFileHandle(name, { create: true })).createWritable();
      await w.write(data as FileSystemWriteChunkType);
      await w.close();
    }
  });
  await page.getByRole('button', { name: /Conectar pasta do HD/ }).first().click();
  await page.locator('[data-entry-path="manual.pdf"]').first().waitFor();
  // A new folder opens as a details list; the reports are about the icon grid.
  await page.getByRole('button', { name: 'Alternar visualização' }).first().click();
  await page.locator('.grid [data-entry-path="manual.pdf"]').first().waitFor();
  await page.waitForTimeout(700);
}

for (const zoom of [1, 2, 3, 4, 5]) {
  test(`grade no zoom ${zoom}: nada sobreposto, cortado ou fora de tamanho`, async ({ page, isMobile }) => {
    // Tall enough for every row: the list only draws what is on screen.
    await page.setViewportSize({ width: isMobile ? 412 : 1440, height: 4200 });
    await openMixedFolder(page, zoom);
    const report = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll<HTMLElement>('.grid [data-entry-path]')).filter((el) => !el.parentElement!.closest('[data-entry-path]') && el.getBoundingClientRect().width > 60);
      const boxes = items.map((el) => ({ el, name: el.dataset.entryPath!, r: el.getBoundingClientRect() }));
      const problems: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        if (a.el.scrollHeight > a.el.clientHeight + 1) problems.push(`conteúdo cortado: ${a.name} (+${a.el.scrollHeight - a.el.clientHeight}px)`);
        for (const b of boxes.slice(i + 1)) {
          if (a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) problems.push(`sobrepostos: ${a.name} / ${b.name}`);
        }
      }
      const folderHeights = new Set(boxes.filter((b) => b.name.startsWith('Pasta ')).map((b) => Math.round(b.r.height)));
      if (folderHeights.size > 1) problems.push(`pastas com alturas diferentes: ${[...folderHeights].join(', ')}`);
      for (const b of boxes.filter((x) => x.name.startsWith('Pasta '))) {
        const box = b.el.querySelector('button[aria-label^="Selecionar"]')?.getBoundingClientRect();
        for (const icon of Array.from(b.el.querySelectorAll('svg')).filter((s) => !s.closest('button'))) {
          const r = icon.getBoundingClientRect();
          if (box && r.width > 0 && box.left < r.right && r.left < box.right && box.top < r.bottom && r.top < box.bottom) problems.push(`caixa de seleção sobre o ícone: ${b.name}`);
        }
      }
      return { count: boxes.length, problems };
    });
    expect(report.count).toBe(16);
    expect(report.problems).toEqual([]);
  });
}
