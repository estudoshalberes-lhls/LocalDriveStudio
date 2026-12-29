import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, launch, startAsUsual, tempDir, test, write } from './app';

/** A second computer with its disk shared, and this one using it. */
const work = tempDir('rede');
const hd = path.join(work, 'HD-extra');
const SIZE = 200 * 1024 * 1024;

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

type Desktop = {
  remote: {
    setEnabled: (on: boolean) => Promise<unknown>;
    addConnected: (name: string, samples: string[], writable: boolean) => Promise<unknown>;
    setAutoStart: (on: boolean) => Promise<unknown>;
    status: () => Promise<{ port: number; shares: unknown[]; pairing: { code: string } }>;
  };
};

test.setTimeout(600_000);

test('um computador guarda e acessa arquivos no HD do outro', async () => {
  write(path.join(hd, 'leia.txt'), 'arquivo que ja estava no computador extra');
  const extra = await launch(path.join(work, 'extra'), [hd]);
  const main = await launch(path.join(work, 'principal'), []);
  try {
    const status = await extra.win.evaluate(async () => {
      const { remote } = (window as unknown as { localDriveDesktop: Desktop }).localDriveDesktop;
      await remote.setEnabled(true);
      await remote.addConnected('HD-extra', ['leia.txt'], true);
      await remote.setAutoStart(true);
      return remote.status();
    });
    expect(status.shares).toHaveLength(1);

    const { win } = main;
    await win.getByRole('button', { name: /Compartilhar HD/ }).filter({ visible: true }).first().click();
    await win.getByRole('button', { name: /Conectar PC|Procurar e conectar PC/ }).first().click();
    await win.getByPlaceholder(/remoto\/parear/).fill(`http://127.0.0.1:${status.port}/remoto/parear/${status.pairing.code}`);
    await win.getByRole('button', { name: 'Conectar HD' }).last().click();
    await expect(win.getByText('leia.txt')).toBeVisible();

    const big = path.join(work, 'video-grande.mp4');
    fs.writeFileSync(big, crypto.randomBytes(SIZE));
    const chooser = win.waitForEvent('filechooser');
    await win.getByRole('button', { name: 'Enviar arquivos' }).first().click();
    const start = Date.now();
    await (await chooser).setFiles(big);
    const target = path.join(hd, 'video-grande.mp4');
    await expect.poll(() => fs.existsSync(target) && fs.statSync(target).size, { timeout: 120_000 }).toBe(SIZE);
    console.log(`::notice title=HD na rede::200 MB enviados em ${Date.now() - start} ms (na mesma maquina)`);
    expect(sha(target)).toBe(sha(big));

    // Delete goes to the other computer's recycle bin.
    await win.getByRole('button', { name: 'Excluir video-grande.mp4' }).click();
    await win.getByRole('button', { name: 'Mover para a lixeira' }).last().click();
    await expect.poll(() => fs.existsSync(target)).toBe(false);
    // And the answer has arrived: only then is the other computer switched off.
    await expect(win.getByText('Movido para a lixeira do outro computador')).toBeVisible();

    // TEMPORARY diagnosis
    const { execFileSync } = await import('node:child_process');
    let t0 = Date.now();
    const log = (m: string) => console.log(`DIAG ${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
    const ports = () => process.platform !== 'win32' ? '' : execFileSync('powershell', ['-NoProfile', '-Command', "(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -ge 47820 -and $_.LocalPort -le 47850 } | ForEach-Object { \"$($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)\" }) -join ' | '; ' procs=' + (Get-Process | Where-Object { $_.ProcessName -match 'LocalDrive|electron' }).Count"]).toString().trim();
    win.on('response', async (r) => {
      if (r.url().includes('/api/network-hd/') && !r.ok()) log(`HTTP ${r.status()} ${new URL(r.url()).pathname.slice(0, 60)} ${(await r.text().catch(() => '')).slice(0, 120)}`);
    });
    log(`antes: porta guardada=${status.port} ${ports()}`);

    // The other computer restarts and nobody touches it: the link comes back.
    await extra.close();
    for (let round = 1; round <= 40; round += 1) {
      await win.waitForTimeout(2000);
      const before = Date.now();
      t0 = Date.now();
      log(`rodada ${round} fechado: ${ports()}`);
      let polls = 0;
      const restarted = startAsUsual(path.join(work, 'extra'));
      try {
        await expect.poll(() => restarted.windowShown(), { message: 'a janela aparece', timeout: 60_000 }).toBe(true);
        // Refreshing answers from the other computer, not from what was on screen.
        await expect
          .poll(async () => {
            write(path.join(hd, `volta-${round}.txt`));
            await win.getByRole('button', { name: 'Atualizar pasta' }).click();
            if (++polls % 4 === 1) log(`rodada ${round} tentativa ${polls}: ${ports()}`);
            return win.getByText(`volta-${round}.txt`).isVisible();
          }, { message: 'o outro computador volta a responder', timeout: 60_000, intervals: [1000] })
          .toBe(true);
        console.log(`reaberto ${round} com outro computador conectado: ${Date.now() - before} ms`);
      } finally {
        await restarted.close();
      }
    }
  } finally {
    await main.close();
    await extra.close();
  }
});
