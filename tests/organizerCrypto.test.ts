import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decryptEnvelope, deriveLock, encryptText, isEnvelope, WrongPasswordError } from '../src/utils/organizerCrypto';

describe('senha do organizador', () => {
  it('criptografa e abre com a senha certa (e com a chave guardada)', async () => {
    const lock = await deriveLock('minha senha', undefined, 1000);
    const env = JSON.parse(await encryptText(lock, '{"a":1}'));
    assert.ok(isEnvelope(env));
    assert.ok(!JSON.stringify(env).includes('"a"'));
    assert.equal((await decryptEnvelope(env, 'minha senha')).text, '{"a":1}');
    assert.equal((await decryptEnvelope(env, lock)).text, '{"a":1}');
  });

  it('recusa senha errada', async () => {
    const lock = await deriveLock('certa', undefined, 1000);
    const env = JSON.parse(await encryptText(lock, 'x'));
    await assert.rejects(decryptEnvelope(env, 'errada'), WrongPasswordError);
    const other = await deriveLock('certa', undefined, 1000); // outro sal
    await assert.rejects(decryptEnvelope(env, other), WrongPasswordError);
  });
});
