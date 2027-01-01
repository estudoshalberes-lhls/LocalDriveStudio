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

    // The other computer restarts and nobody touches it: the link comes back.
    await extra.close();
    for (let round = 1; round <= 6; round += 1) {
      await win.waitForTimeout(2000);
      const before = Date.now();
      const restarted = startAsUsual(path.join(work, 'extra'));
      try {
        await expect.poll(() => restarted.windowShown(), { message: 'a janela aparece', timeout: 60_000 }).toBe(true);
        // Refreshing answers from the other computer, not from what was on screen.
        // Write once, then give each refresh time to finish: clicking again
        // every second restarted the listing on a slow runner, so the answer
        // never landed even though the other computer was responding.
        write(path.join(hd, `volta-${round}.txt`));
        await expect
          .poll(async () => {
            await win.getByRole('button', { name: 'Atualizar pasta' }).click({ timeout: 5_000 }).catch(() => {});
            return win
              .getByText(`volta-${round}.txt`)
              .waitFor({ state: 'visible', timeout: 10_000 })
              .then(() => true)
              .catch(() => false);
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
