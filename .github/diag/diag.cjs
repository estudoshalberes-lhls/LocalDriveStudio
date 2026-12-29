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

const idb = (read) => raw(`(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Estudos');
  const db = await new Promise((ok) => { const r = indexedDB.open('diag', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => ok(r.result); });
  await new Promise((ok) => { const t = db.transaction('s', 'readwrite'); t.objectStore('s').put(d, 'h'); t.oncomplete = ok; });
  ${read ? "await new Promise((ok) => { db.transaction('s').objectStore('s').get('h').onsuccess = ok; });" : ''}
})()`);

const variants = {
  'só gravar': idb(false),
  'gravar e ler': idb(true),
  'app: conectar': connect(),
};

(async () => {
  for (const profile of ['memória', 'disco']) {
    for (const [name, run] of Object.entries(variants)) {
      let browser = null;
      let context;
      if (profile === 'disco') {
        context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(require('os').tmpdir(), 'diag-')), {});
      } else {
        browser = await chromium.launch();
        context = await browser.newContext();
      }
      let closed = false;
      const page = await context.newPage();
      context.on('close', () => { closed = true; });
      let result = 'OK';
      try { await run(page); } catch (e) { result = `FALHOU: ${e.message.split('\n')[0]}`; }
      console.log(`### perfil em ${profile} | ${name} | ${result} | ${closed ? 'FECHOU' : 'vivo'}`);
      await context.close().catch(() => {});
      await browser?.close().catch(() => {});
    }
  }
})();
