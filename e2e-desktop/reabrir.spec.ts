import path from 'node:path';
import { expect, launch, tempDir, test, write } from './app';

/** Closing and opening again at once, with the folder shared on the network. */
const work = tempDir('reabrir');
const hd = path.join(work, 'HD');

test.setTimeout(900_000);

type Desktop = {
  remote: {
    setEnabled: (on: boolean) => Promise<unknown>;
    addConnected: (name: string, samples: string[], writable: boolean) => Promise<unknown>;
    setAutoStart: (on: boolean) => Promise<unknown>;
    status: () => Promise<{ enabled?: boolean; shares: unknown[] }>;
  };
};

test('o programa reabre logo depois de fechado', async () => {
  write(path.join(hd, 'leia.txt'), 'x');
  const profile = path.join(work, 'perfil');
  let program = await launch(profile, [hd]);
  await program.win.evaluate(async () => {
    const { remote } = (window as unknown as { localDriveDesktop: Desktop }).localDriveDesktop;
    await remote.setEnabled(true);
    await remote.addConnected('HD', ['leia.txt'], true);
    await remote.setAutoStart(true);
  });
  const times: number[] = [];
  for (let round = 1; round <= 8; round += 1) {
    await program.close();
    const start = Date.now();
    program = await launch(profile, null);
    times.push(Date.now() - start);
    console.log(`reabriu ${round}: ${times.at(-1)} ms`);
  }
  console.log(`::notice title=Fechar e reabrir na hora::8 vezes; a mais demorada levou ${Math.max(...times)} ms`);
  const status = await program.win.evaluate(() => (window as unknown as { localDriveDesktop: Desktop }).localDriveDesktop.remote.status());
  expect(status.shares).toHaveLength(1);
  await program.close();
});
