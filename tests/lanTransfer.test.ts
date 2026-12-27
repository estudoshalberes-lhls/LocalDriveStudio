import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { registerLanTransfer } from '../server/lanTransfer.ts';
import {
  contentDispositionAttachment,
  escapeHtml,
  isLocalNetworkPeer,
  isPrivateNetworkAddress,
  listLanAddresses,
  sanitizeTransferName,
} from '../server/lanUtils.ts';

describe('lanUtils', () => {
  it('accepts only private, link-local and loopback peers', () => {
    for (const ip of ['192.168.0.12', '10.1.2.3', '172.16.0.1', '172.31.255.1', '169.254.1.1', '::ffff:192.168.1.5', 'fe80::1', 'fd12::1']) {
      assert.equal(isPrivateNetworkAddress(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.0.2.2', '100.64.0.1', '2001:db8::1', '', 'abc']) {
      assert.equal(isPrivateNetworkAddress(ip), false, ip);
    }
    assert.equal(isLocalNetworkPeer('127.0.0.1'), true);
    assert.equal(isLocalNetworkPeer('::1'), true);
    assert.equal(isLocalNetworkPeer('8.8.8.8'), false);
  });

  it('lists reachable IPv4 addresses with 192.168 first', () => {
    const list = listLanAddresses({
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true } as os.NetworkInterfaceInfo],
      docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
      wlan0: [
        { address: '192.168.1.20', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo,
        { address: 'fe80::1', family: 'IPv6', internal: false } as os.NetworkInterfaceInfo,
      ],
      eth9: [{ address: '203.0.113.5', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
    });
    assert.deepEqual(list.map((a) => a.address), ['192.168.1.20', '172.17.0.1']);
  });

  it('never puts a virtual adapter first, even with a 192.168 address', () => {
    // Real-world case: VMware VMnet host adapter at 192.168.208.1 enumerated
    // before the Wi-Fi — the pairing QR encoded it and the phone could not
    // reach it, while it opened fine on the PC itself.
    const list = listLanAddresses({
      'VMware Network Adapter VMnet8': [
        { address: '192.168.208.1', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo,
      ],
      'VirtualBox Host-Only Network': [
        { address: '192.168.56.1', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo,
      ],
      'vEthernet (WSL)': [
        { address: '172.25.16.1', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo,
      ],
      'Wi-Fi': [{ address: '192.168.1.20', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
      Ethernet: [{ address: '192.168.0.15', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
    });
    assert.equal(list[0].interface, 'Wi-Fi');
    assert.ok(
      list.findIndex((a) => a.interface === 'Ethernet') <
        list.findIndex((a) => a.interface.startsWith('VMware')),
      'real adapters before virtual ones'
    );
    // A lone .1 host address is deprioritised when a normal host exists.
    const dotted = listLanAddresses({
      Ethernet: [{ address: '192.168.1.1', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
      'Wi-Fi': [{ address: '10.0.0.8', family: 'IPv4', internal: false } as os.NetworkInterfaceInfo],
    });
    assert.equal(dotted[0].address, '10.0.0.8');
  });

  it('sanitises names, escapes HTML and encodes download headers', () => {
    assert.equal(sanitizeTransferName('../../etc/passwd'), 'passwd');
    assert.equal(sanitizeTransferName('C:\\a\\b<>.txt'), 'b__.txt');
    assert.equal(sanitizeTransferName('...'), 'arquivo');
    assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    assert.equal(
      contentDispositionAttachment('Relatório "final".pdf'),
      `attachment; filename="Relat_rio _final_.pdf"; filename*=UTF-8''Relat%C3%B3rio%20_final_.pdf`
    );
  });
});

describe('LAN transfer server', () => {
  let server: Server;
  let base = '';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-lan-test-'));
  let peerAllowed = true;
  let lan: ReturnType<typeof registerLanTransfer>;

  before(async () => {
    const app = express();
    lan = registerLanTransfer(app, {
      root,
      ttlMs: 60_000,
      advertisedHost: '192.168.0.50',
      isAllowedPeer: () => peerAllowed,
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await lan.dispose();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reports the advertised address and port', async () => {
    const info = await (await fetch(`${base}/api/lan/info`)).json();
    assert.equal(info.available, true);
    assert.equal(info.port, Number(new URL(base).port));
    assert.deepEqual(info.addresses.map((a: { address: string }) => a.address), ['192.168.0.50']);
  });

  it('shares files from the computer and serves them to the phone', async () => {
    const form = new FormData();
    form.append('files', new Blob(['olá mundo']), 'Relatório.txt');
    form.append('files', new Blob([new Uint8Array([1, 2, 3])]), 'b.bin');
    const created = await (await fetch(`${base}/api/lan/shares`, { method: 'POST', body: form })).json();
    assert.match(created.token, /^[a-f0-9]{32}$/);
    assert.deepEqual(created.files.map((f: { name: string }) => f.name), ['Relatório.txt', 'b.bin']);

    const page = await fetch(`${base}/lan/r/${created.token}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    const html = await page.text();
    assert.match(html, /2 arquivos para você/);
    assert.match(html, /Relatório\.txt/);

    const dl = await fetch(`${base}/lan/r/${created.token}/f/${created.files[0].id}`);
    assert.equal(dl.status, 200);
    assert.equal(await dl.text(), 'olá mundo');
    assert.match(dl.headers.get('content-disposition') ?? '', /filename\*=UTF-8''Relat%C3%B3rio\.txt/);
  });

  it('receives files from the phone into an inbox the computer can read', async () => {
    const inbox = await (await fetch(`${base}/api/lan/inboxes`, { method: 'POST' })).json();
    const upPage = await fetch(`${base}/lan/u/${inbox.token}`);
    assert.equal(upPage.status, 200);
    assert.match(await upPage.text(), /Enviar para o computador/);

    const form = new FormData();
    form.append('files', new Blob(['foto']), 'Foto da lousa.jpg');
    const up = await fetch(`${base}/lan/u/${inbox.token}/upload`, {
      method: 'POST',
      body: form,
      headers: { Accept: 'application/json' },
    });
    assert.deepEqual(await up.json(), { received: 1 });

    const listing = await (await fetch(`${base}/api/lan/inboxes/${inbox.token}`)).json();
    assert.equal(listing.files.length, 1);
    assert.equal(listing.files[0].name, 'Foto da lousa.jpg');
    const body = await (await fetch(`${base}/api/lan/inboxes/${inbox.token}/files/${listing.files[0].id}`)).text();
    assert.equal(body, 'foto');

    // Plain form post (no JavaScript on the phone) redirects back with a count.
    const form2 = new FormData();
    form2.append('files', new Blob(['x']), 'x.txt');
    const plain = await fetch(`${base}/lan/u/${inbox.token}/upload`, { method: 'POST', body: form2, redirect: 'manual' });
    assert.equal(plain.status, 303);
    assert.equal(plain.headers.get('location'), `/lan/u/${inbox.token}?enviados=1`);

    await fetch(`${base}/api/lan/sessions/${inbox.token}`, { method: 'DELETE' });
    assert.equal((await fetch(`${base}/lan/u/${inbox.token}`)).status, 410);
    assert.deepEqual(await (await fetch(`${base}/api/lan/inboxes/${inbox.token}`)).json(), { expired: true, files: [] });
  });

  it('rejects peers outside the local network and unknown or malformed tokens', async () => {
    const inbox = await (await fetch(`${base}/api/lan/inboxes`, { method: 'POST' })).json();
    peerAllowed = false;
    try {
      assert.equal((await fetch(`${base}/lan/u/${inbox.token}`)).status, 403);
    } finally {
      peerAllowed = true;
    }
    assert.equal((await fetch(`${base}/lan/r/${'0'.repeat(32)}`)).status, 410);
    assert.equal((await fetch(`${base}/lan/r/../../etc`)).status, 404);
    // An inbox token can't be used as a share link and vice versa.
    assert.equal((await fetch(`${base}/lan/r/${inbox.token}`)).status, 410);
  });

  it('expires sessions', async () => {
    const app = express();
    const shortRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-lan-ttl-'));
    const shortLan = registerLanTransfer(app, { root: shortRoot, ttlMs: 50 });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const b = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const inbox = await (await fetch(`${b}/api/lan/inboxes`, { method: 'POST' })).json();
      assert.equal((await fetch(`${b}/lan/u/${inbox.token}`)).status, 200);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal((await fetch(`${b}/lan/u/${inbox.token}`)).status, 410);
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(fs.existsSync(path.join(shortRoot, inbox.token)), false);
    } finally {
      await shortLan.dispose();
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
    fs.rmSync(shortRoot, { recursive: true, force: true });
  });
});
