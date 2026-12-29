// Temporary: which browser feature closes Chromium on the GitHub runner?
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const BASE = 'http://localhost:4173';
const files = (dir, rel = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const r = rel ? `${rel}/${e.name}` : e.name;
  return e.isDirectory()
    ? [{ p: r, b64: null }, ...files(path.join(dir, e.name), r)]
    : [{ p: r, b64: fs.readFileSync(path.join(dir, e.name)).toString('base64') }];
});
const fixtures = files(path.join(__dirname, '..', '..', 'e2e', 'fixtures', 'Estudos'));

const seed = (page) => page.evaluate(async (list) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos', { create: true });
  for (const f of list) {
    const parts = f.p.split('/');
    let d = root;
    for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true });
    if (f.b64 === null) await d.getDirectoryHandle(parts.at(-1), { create: true });
    else {
      const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)));
      await w.close();
    }
  }
}, fixtures);

const connect = (before) => async (page) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos', { create: true });
  });
  if (before) await page.addInitScript(before);
  await page.goto(BASE);
  await seed(page);
  await page.getByRole('button', { name: /Conectar pasta do HD/ }).first().click();
  await page.locator('[data-entry-path="Biologia"]').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => 1);
};

const raw = (code) => async (page) => {
  await page.goto(BASE + '/manifest.webmanifest').catch(() => page.goto(BASE));
  await seed(page);
  await page.evaluate(code);
  await page.waitForTimeout(3000);
  await page.evaluate(() => 1);
};

const variants = {
  'app: conectar': connect(),
  'app: conectar sem FileSystemObserver': connect(() => { delete window.FileSystemObserver; }),
  'app: conectar sem Worker': connect(() => { delete window.Worker; }),
  'app: conectar sem IndexedDB': connect(() => { IDBObjectStore.prototype.put = function () { throw new Error('off'); }; }),
  'só o observador': raw(async () => {
    if (!('FileSystemObserver' in window)) return 'ausente';
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    await new window.FileSystemObserver(() => {}).observe(d, { recursive: true });
  }),
  'só guardar no IndexedDB': raw(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    const db = await new Promise((ok) => { const r = indexedDB.open('diag', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => ok(r.result); });
    await new Promise((ok) => { const t = db.transaction('s', 'readwrite'); t.objectStore('s').put(d, 'h'); t.oncomplete = ok; });
    await new Promise((ok) => { db.transaction('s').objectStore('s').get('h').onsuccess = ok; });
  }),
  'só permissão': raw(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    await d.queryPermission?.({ mode: 'readwrite' });
    await d.requestPermission?.({ mode: 'readwrite' });
  }),
  'só listar': raw(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
    for await (const [, h] of d.entries()) if (h.kind === 'file') await h.getFile();
  }),
};

(async () => {
  for (const channel of [undefined, 'chromium']) {
    for (const [name, run] of Object.entries(variants)) {
      if (channel && !name.startsWith('app: conectar')) continue;
      const browser = await chromium.launch(channel ? { channel } : {});
      const page = await browser.newPage();
      const started = Date.now();
      let result = 'OK';
      try { await run(page); } catch (e) { result = `FALHOU: ${e.message.split('\n')[0]}`; }
      console.log(`### ${channel ?? 'headless-shell'} | ${name} | ${result} | navegador ${browser.isConnected() ? 'vivo' : 'FECHOU'} | ${Date.now() - started}ms`);
      await browser.close().catch(() => {});
    }
  }
})();
