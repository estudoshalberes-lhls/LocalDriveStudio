import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { registerRemoteAccess, resolveInside, safeSegment, type RemoteController } from '../server/remoteAccess.ts';

describe('remote access helpers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-paths-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-outside-'));
  fs.mkdirSync(path.join(root, 'Filmes'));
  fs.writeFileSync(path.join(root, 'Filmes', 'a.mp4'), 'x');
  fs.writeFileSync(path.join(outside, 'segredo.txt'), 'x');
  try {
    fs.symlinkSync(outside, path.join(root, 'atalho'), 'junction');
  } catch {
    // symlinks may be unavailable; the check below then just skips
  }

  it('keeps every path inside the shared folder', async () => {
    assert.equal(await resolveInside(root, 'Filmes/a.mp4'), fs.realpathSync.native(path.join(root, 'Filmes', 'a.mp4')));
    assert.equal(await resolveInside(root, ''), fs.realpathSync.native(root));
    for (const bad of ['../x', 'Filmes/../../x', '..\\x', 'C:/Windows', '/etc/passwd']) {
      const r = await resolveInside(root, bad);
      assert.ok(r === null || r.startsWith(fs.realpathSync.native(root)), bad);
    }
    if (fs.existsSync(path.join(root, 'atalho'))) {
      assert.equal(await resolveInside(root, 'atalho/segredo.txt'), null);
    }
    assert.equal(await resolveInside(root, 'Filmes/novo.txt'), null);
    assert.ok((await resolveInside(root, 'Filmes/novo.txt', false))?.endsWith('novo.txt'));
  });

  it('cleans names for Windows', () => {
    assert.equal(safeSegment('a<b>:c?.txt'), 'a_b__c_.txt');
    assert.equal(safeSegment('..'), '');
    assert.equal(safeSegment('nome. '), 'nome');
    assert.equal(safeSegment('CON.txt'), '_CON.txt');
    assert.equal(safeSegment('pasta/arquivo'), 'pasta_arquivo');
  });
});

describe('remote access server', () => {
  let server: Server;
  let base = '';
  let ctl: RemoteController;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-share-'));
  const trashed: string[] = [];
  let cookie = '';

  before(async () => {
    fs.mkdirSync(path.join(root, 'Series', 'Show', 'Temporada 1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Series', 'Show', 'Temporada 1', 'Show S01E01.mp4'), Buffer.alloc(1000, 7));
    fs.writeFileSync(path.join(root, 'nota.txt'), 'original');
    const app = express();
    ctl = registerRemoteAccess(app, {
      trashItem: async (p) => {
        trashed.push(p);
        fs.rmSync(p, { recursive: true, force: true });
      },
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.close();
  });

  const get = (p: string, headers: Record<string, string> = {}) => fetch(base + p, { headers: { cookie, ...headers }, redirect: 'manual' });

  it('is closed until the desktop app turns it on, then needs pairing', async () => {
    assert.equal((await get('/api/remote/session')).status, 503);
    const st = ctl.enable({ shares: [{ id: 's1', name: 'HD', absPath: root, writable: true }] });
    assert.equal(st.enabled, true);
    assert.equal((await get('/api/remote/session')).status, 401);
    assert.equal((await get('/remoto/parear/' + 'f'.repeat(32))).status, 410);
  });

  it('pairs with the one-time code and sets an HttpOnly cookie', async () => {
    const code = ctl.newPairingCode().pairing?.path.split('/').pop() ?? '';
    assert.match(code, /^[a-f0-9]{32}$/);
    const res = await get(`/remoto/parear/${code}`);
    assert.equal(res.status, 302);
    const set = res.headers.get('set-cookie') || '';
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    assert.match(set, /Max-Age=7776000/, '90 days, not 1 year');
    assert.doesNotMatch(set, /Secure/, 'paired over http: no Secure flag yet');
    cookie = set.split(';')[0];
    assert.equal((await get(`/remoto/parear/${code}`)).status, 410, 'code works only once');
    const s = await (await get('/api/remote/session')).json();
    assert.deepEqual(s.shares, [{ id: 's1', name: 'HD', writable: true }]);
  });

  it('lists, streams with Range, writes safely and trashes', async () => {
    const list = await (await get('/api/remote/list?share=s1&path=')).json();
    assert.deepEqual(list.entries.map((e: { name: string }) => e.name).sort(), ['Series', 'nota.txt']);
    assert.equal((await get('/api/remote/list?share=s1&path=..')).status, 404);
    assert.equal((await get('/api/remote/list?share=nope&path=')).status, 404);

    const idx = await (await get('/api/remote/media-index?share=s1')).json();
    assert.deepEqual(idx.files.map((f: { path: string }) => f.path), ['Series/Show/Temporada 1/Show S01E01.mp4']);

    const part = await get('/api/remote/file?share=s1&path=' + encodeURIComponent('Series/Show/Temporada 1/Show S01E01.mp4'), { Range: 'bytes=10-19' });
    assert.equal(part.status, 206);
    assert.equal((await part.arrayBuffer()).byteLength, 10);

    // Writes need the custom header.
    const noHeader = await fetch(`${base}/api/remote/file?share=s1&path=nota.txt&mode=replace`, { method: 'PUT', headers: { cookie }, body: 'x' });
    assert.equal(noHeader.status, 400);
    const put = await fetch(`${base}/api/remote/file?share=s1&path=nota.txt&mode=replace`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1' },
      body: 'editado no celular',
    });
    assert.equal(put.status, 200);
    assert.equal(fs.readFileSync(path.join(root, 'nota.txt'), 'utf8'), 'editado no celular');
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('.ld-remote-')), []);

    const upload = await fetch(`${base}/api/remote/file?share=s1&path=nota.txt&mode=new`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1' },
      body: 'foto',
    });
    assert.equal((await upload.json()).name, 'nota (2).txt');

    const escape = await fetch(`${base}/api/remote/file?share=s1&path=${encodeURIComponent('../fora.txt')}&mode=new`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1' },
      body: 'x',
    });
    assert.notEqual(escape.status, 200);
    assert.equal(fs.existsSync(path.join(root, '..', 'fora.txt')), false);

    const del = await fetch(`${base}/api/remote/delete?share=s1&path=${encodeURIComponent('nota (2).txt')}`, {
      method: 'POST',
      headers: { cookie, 'X-LocalDrive-Remote': '1' },
    });
    assert.equal(del.status, 200);
    assert.equal(trashed.length, 1);

    // Shared watch progress: phone writes, computer reads (and the other way round).
    const ep = 'Series/Show/Temporada 1/Show S01E01.mp4';
    const putP = await fetch(`${base}/api/remote/progress?share=s1&path=${encodeURIComponent(ep)}`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ position: 42, duration: 100, updatedAt: 2000 }),
    });
    assert.equal(putP.status, 200);
    const absEp = fs.realpathSync.native(path.join(root, ...ep.split('/')));
    assert.equal(ctl.progressUnder(fs.realpathSync.native(root))[absEp]?.position, 42);
    ctl.putProgress(absEp, { position: 10, duration: 100, updatedAt: 1000 }); // older: ignored
    ctl.putProgress(absEp, { position: 60, duration: 100, updatedAt: 3000 });
    const prog = await (await get('/api/remote/progress?share=s1')).json();
    assert.equal(prog.progress[ep].position, 60);

    // Read-only share refuses writes.
    ctl.setShares([{ id: 's1', name: 'HD', absPath: root, writable: false }]);
    const ro = await fetch(`${base}/api/remote/mkdir?share=s1&path=&name=Nova`, { method: 'POST', headers: { cookie, 'X-LocalDrive-Remote': '1' } });
    assert.equal(ro.status, 403);

    // Organizer: hidden until the desktop shares it; writes need the base mtime.
    const orgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-org-'));
    fs.writeFileSync(path.join(orgDir, 'organizador.json'), JSON.stringify({ version: 2, boards: [], cards: [] }));
    assert.equal((await get('/api/remote/organizer')).status, 404);
    ctl.setOrganizerDir(orgDir);
    assert.equal((await (await get('/api/remote/session')).json()).organizer, true);
    const org = await (await get('/api/remote/organizer')).json();
    assert.match(org.text, /"boards"/);
    const putOrg = (text: string, baseMtime: number, headers: Record<string, string> = { 'X-LocalDrive-Remote': '1' }) =>
      fetch(`${base}/api/remote/organizer`, { method: 'PUT', headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ text, baseMtime }) });
    assert.equal((await putOrg('{"boards":[]}', org.mtime, {})).status, 400, 'needs the write header');
    assert.equal((await putOrg('não é json', org.mtime)).status, 400);
    const ok = await putOrg(JSON.stringify({ version: 2, boards: [], cards: [{ id: 'x' }] }), org.mtime);
    assert.equal(ok.status, 200);
    const stale = await putOrg('{"boards":[]}', org.mtime);
    assert.equal(stale.status, 409);
    assert.match((await stale.json()).text, /"x"/);
    const enc = await putOrg(JSON.stringify({ format: 'localdrive-organizador-protegido', v: 1, data: 'abc' }), (await ok.json()).mtime);
    assert.equal(enc.status, 200, 'accepts a password-protected file as is');
    ctl.setOrganizerDir('');
    assert.equal((await get('/api/remote/organizer')).status, 404);

    // Revoked device loses access; turning off closes everything.
    const dev = ctl.status().devices[0];
    ctl.revokeDevice(dev.id);
    assert.equal((await get('/api/remote/session')).status, 401);
    ctl.disable();
    assert.equal((await get('/api/remote/session')).status, 503);
  });
});

describe('remote device expiry and secureOnly (state-file manipulation)', () => {
  // No real TLS needed: expiry/secureOnly live in the persisted device state,
  // so editing the state file between enable() calls (which reloads it)
  // exercises the same deviceOnly paths an HTTPS pairing/promotion produces.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-state-'));
  const stateFile = path.join(dir, 'remote.json');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-remote-share2-'));
  let server: Server;
  let base = '';
  let ctl: RemoteController;
  let cookie = '';

  before(async () => {
    const app = express();
    ctl = registerRemoteAccess(app, {});
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    ctl.disable();
    server.close();
  });

  const session = () => fetch(`${base}/api/remote/session`, { headers: { cookie }, redirect: 'manual' });
  const editState = (mutate: (dev: Record<string, unknown>) => void) => {
    const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    mutate(data.devices[0]);
    fs.writeFileSync(stateFile, JSON.stringify(data));
  };
  const reenable = () => ctl.enable({ shares: [{ id: 's1', name: 'HD', absPath: root, writable: false }], stateFile });

  it('expires after 90 days, renews slidingly on use, and refuses secureOnly over http', async () => {
    reenable();
    const code = ctl.newPairingCode().pairing?.path.split('/').pop() ?? '';
    const res = await fetch(`${base}/remoto/parear/${code}`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    cookie = (res.headers.get('set-cookie') || '').split(';')[0];
    assert.equal((await session()).status, 200);
    const paired = ctl.status().devices[0] as { expiresAt?: number; secureOnly?: boolean };
    assert.ok(paired.expiresAt && paired.expiresAt > Date.now() + 89 * 24 * 60 * 60 * 1000);
    assert.ok(!paired.secureOnly, 'http pairing is not secureOnly');

    // Expired device is refused.
    ctl.disable();
    editState((dev) => {
      dev.expiresAt = Date.now() - 1000;
    });
    reenable();
    assert.equal((await session()).status, 401);

    // Nearly-expired device renews on use (sliding) and cookie is reissued.
    ctl.disable();
    editState((dev) => {
      dev.expiresAt = Date.now() + 60_000;
    });
    reenable();
    const renewed = await session();
    assert.equal(renewed.status, 200);
    assert.match(renewed.headers.get('set-cookie') || '', /Max-Age=7776000/);
    const after = ctl.status().devices[0] as { expiresAt?: number };
    assert.ok(after.expiresAt && after.expiresAt > Date.now() + 89 * 24 * 60 * 60 * 1000);

    // Legacy device without expiresAt but recently seen is not kicked out.
    ctl.disable();
    editState((dev) => {
      delete dev.expiresAt;
      dev.lastSeen = Date.now();
    });
    reenable();
    assert.equal((await session()).status, 200);

    // Once secureOnly (paired/promoted over https), http is refused.
    ctl.disable();
    editState((dev) => {
      dev.secureOnly = true;
      dev.expiresAt = Date.now() + 60_000;
    });
    reenable();
    assert.equal((await session()).status, 403);
    ctl.disable();
  });
});
