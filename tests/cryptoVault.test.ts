import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decryptFileBytes, encryptFileBytes } from '../src/services/cryptoVault';

const toBuffer = (u8: Uint8Array) =>
  u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;

describe('cryptoVault (.ldenc AES-256-GCM)', () => {
  const payload = new TextEncoder().encode('conteúdo secreto 🔐');

  it('round-trips bytes, name and mime type with the right password', async () => {
    const enc = await encryptFileBytes(toBuffer(payload), 'segredo.txt', 'text/plain', 'senha-forte');
    assert.equal(new TextDecoder().decode(enc.slice(0, 6)), 'LDENC1');
    const out = await decryptFileBytes(toBuffer(enc), 'senha-forte');
    assert.equal(out.originalName, 'segredo.txt');
    assert.equal(out.mimeType, 'text/plain');
    assert.deepEqual(new Uint8Array(out.data), payload);
  });

  it('uses a random salt/IV so identical inputs encrypt differently', async () => {
    const a = await encryptFileBytes(toBuffer(payload), 'a', 'x', 'senha');
    const b = await encryptFileBytes(toBuffer(payload), 'a', 'x', 'senha');
    assert.notDeepEqual(a, b);
  });

  it('rejects short passwords, wrong passwords, foreign and tampered files', async () => {
    await assert.rejects(encryptFileBytes(toBuffer(payload), 'a', 'x', '123'));
    const enc = await encryptFileBytes(toBuffer(payload), 'a', 'x', 'senha-certa');
    await assert.rejects(decryptFileBytes(toBuffer(enc), 'senha-errada'));
    await assert.rejects(decryptFileBytes(toBuffer(enc), ''));
    const foreign = new Uint8Array(enc);
    foreign[0] = 0x58;
    await assert.rejects(decryptFileBytes(toBuffer(foreign), 'senha-certa'), /Formato não reconhecido/);
    const tampered = new Uint8Array(enc);
    tampered[tampered.length - 1] ^= 0xff;
    await assert.rejects(decryptFileBytes(toBuffer(tampered), 'senha-certa'));
    await assert.rejects(decryptFileBytes(new ArrayBuffer(10), 'x'), /inválido/);
  });
});
