import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, launch, tempDir, test, write, type Running } from './app';

/** A second computer with its disk shared, and this one using it. */
const work = tempDir('rede');
const hd = path.join(work, 'HD-extra');
const SIZE = 200 * 1024 * 1024;

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** The program's processes on Windows: which ones, and with which profile. */
const processes = (): string => {
  if (process.platform !== 'win32') return '';
  const script = "Get-CimInstance Win32_Process -Filter \"Name='LocalDrive Studio.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine -replace '^.*?\\.exe\"?','' )\" }";
  return execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 160)).join(' || ');
};

type Desktop = {
  remote: {
    setEnabled: (on: boolean) => Promise<unknown>;
    addConnected: (name: string, samples: string[], writable: boolean) => Promise<unknown>;
    setAutoStart: (on: boolean) => Promise<unknown>;
    status: () => Promise<{ port: number; shares: unknown[]; pairing: { code: string } }>;
  };
};

test.setTimeout(420_000);

test('um computador guarda e acessa arquivos no HD do outro', async () => {
  write(path.join(hd, 'leia.txt'), 'arquivo que ja estava no computador extra');
  let extra: Running = await launch(path.join(work, 'extra'), [hd]);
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

    // The other computer restarts and nobody touches it: the link comes back.
    await extra.close();
    await win.waitForTimeout(2000);
    console.log('PROCESSOS antes de reabrir', processes());
    extra = await launch(path.join(work, 'extra'), null).catch(async (error: Error) => {
      console.log('NAO REABRIU', error.message.split('\n').slice(0, 40).join(' / ').slice(-3000));
      console.log('PROCESSOS depois da falha', processes());
      // Says whether it is a matter of time or happens every time.
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      const again = await launch(path.join(work, 'extra'), null);
      console.log('REABRIU na segunda tentativa');
      return again;
    });
    await win.getByRole('button', { name: 'Atualizar pasta' }).click();
    await expect(win.getByText('leia.txt')).toBeVisible({ timeout: 60_000 });
  } finally {
    await main.close();
    await extra.close();
  }
});
