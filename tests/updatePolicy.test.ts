import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Plain CommonJS loaded by the Electron main process (same pattern as
// googleOAuthConfig), reached through createRequire.
const require = createRequire(import.meta.url);
const policy = require('../desktop/updatePolicy.cjs');

describe('updatePolicy: atualização automática do app instalado', () => {
  it('instalado com automático ligado: baixa e instala ao fechar sozinho', () => {
    const state = { autoCheck: true, isPortable: false };
    assert.equal(policy.shouldAutoDownload(state), true);
    assert.equal(policy.shouldAutoInstallOnQuit(state), true);
  });

  it('automático desligado pelo usuário: nada baixa nem instala sozinho', () => {
    const state = { autoCheck: false, isPortable: false };
    assert.equal(policy.shouldAutoDownload(state), false);
    assert.equal(policy.shouldAutoInstallOnQuit(state), false);
  });

  it('portátil nunca se atualiza sozinho', () => {
    const state = { autoCheck: true, isPortable: true };
    assert.equal(policy.shouldAutoDownload(state), false);
    assert.equal(policy.shouldAutoInstallOnQuit(state), false);
  });

  it('notificação diz que instala ao fechar e onde instalar agora', () => {
    const text = policy.updateReadyNotification('1.4.3');
    assert.match(text, /1\.4\.3/);
    assert.match(text, /automaticamente ao fechar/);
  });
});
