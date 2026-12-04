import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ensureTls } from '../server/remoteTls.ts';
import { registerRemoteAccess } from '../server/remoteAccess.ts';

describe('conexão segura (https) para o celular', () => {
  it('cria a autoridade e o certificado do servidor com o IP da rede', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-tls-'));
    const a = ensureTls(dir, ['192.168.0.10', 'localhost']);
    const ca = new crypto.X509Certificate(a.caCert);
    const leaf = new crypto.X509Certificate(a.cert);
    assert.ok(ca.ca);
    assert.ok(leaf.verify(ca.publicKey), 'assinado pela autoridade');
    assert.ok(leaf.checkIP('192.168.0.10'));
    assert.ok(leaf.checkHost('localhost'));
    // Same names: same files. New IP: new server certificate, same authority.
    const b = ensureTls(dir, ['192.168.0.10', 'localhost']);
    assert.equal(b.cert, a.cert);
    const c = ensureTls(dir, ['10.0.0.5', 'localhost']);
    assert.notEqual(c.cert, a.cert);
    assert.equal(c.caCert, a.caCert);
    assert.ok(new crypto.X509Certificate(c.cert).checkIP('10.0.0.5'));
    assert.equal((fs.statSync(path.join(dir, 'ca.key.pem')).mode & 0o077) === 0 || process.platform === 'win32', true);
  });

  it('abre a porta https ao ligar e entrega o certificado para instalar', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-tls-srv-'));
    const app = express();
    const ctl = registerRemoteAccess(app, { isAllowedPeer: () => true });
    ctl.enable({ shares: [], stateFile: path.join(dir, 'devices.json') });
    let st = ctl.status();
    for (let i = 0; i < 50 && !st.secure; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      st = ctl.status();
    }
    assert.ok(st.secure, 'porta https aberta');
    const caPem = fs.readFileSync(path.join(dir, 'remote-tls', 'ca.crt.pem'), 'utf8');
    const get = (p: string) =>
      new Promise<{ status: number; type: string; body: Buffer }>((resolve, reject) => {
        https
          .get({ host: '127.0.0.1', port: st.secure!.port, path: p, ca: caPem, servername: 'localhost' }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), body: Buffer.concat(chunks) }));
          })
          .on('error', reject);
      });
    const cert = await get('/remoto/certificado');
    assert.equal(cert.status, 200);
    assert.equal(cert.type, 'application/x-x509-ca-cert');
    assert.ok(new crypto.X509Certificate(cert.body).ca);
    assert.equal((await get('/api/remote/session')).status, 401, 'https exige pareamento igual ao http');
    ctl.disable();
    assert.equal(ctl.status().secure, null);
  });
});
