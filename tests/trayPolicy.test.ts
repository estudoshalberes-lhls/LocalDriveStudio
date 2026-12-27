import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const policy = require('../desktop/trayPolicy.cjs');

describe('trayPolicy: bandeja e abrir ao iniciar', () => {
  it('instalação nova/antiga sem migração: padrões ligados', () => {
    for (const raw of [null, {}, { closeToTray: false }]) {
      const s = policy.normalizeAppSettings(raw);
      assert.equal(s.closeToTray, true);
      assert.equal(s.openAtLogin, true);
      assert.equal(s.migrated, true);
    }
  });

  it('depois da migração, a escolha do usuário vale', () => {
    const s = policy.normalizeAppSettings({ trayDefaultsApplied: true, closeToTray: false, openAtLogin: false, trayHintShown: true });
    assert.equal(s.closeToTray, false);
    assert.equal(s.openAtLogin, false);
    assert.equal(s.trayHintShown, true);
    assert.equal(s.migrated, false);
  });

  it('X esconde para a bandeja; sair de verdade não esconde', () => {
    assert.equal(policy.shouldHideOnClose({ isQuitting: false, closeToTray: true, hasTray: true }), true);
    assert.equal(policy.shouldHideOnClose({ isQuitting: true, closeToTray: true, hasTray: true }), false);
    assert.equal(policy.shouldHideOnClose({ isQuitting: false, closeToTray: false, hasTray: true }), false);
    assert.equal(policy.shouldHideOnClose({ isQuitting: false, closeToTray: true, hasTray: false }), false);
  });

  it('abrir ao iniciar: só instalado no Windows, nunca portátil, nasce escondido', () => {
    assert.equal(policy.canOpenAtLogin({ platform: 'win32', isPackaged: true, isPortable: false }), true);
    assert.equal(policy.canOpenAtLogin({ platform: 'win32', isPackaged: true, isPortable: true }), false);
    assert.equal(policy.canOpenAtLogin({ platform: 'win32', isPackaged: false, isPortable: false }), false);
    assert.deepEqual(policy.loginItemSettings(true), { openAtLogin: true, args: ['--hidden'] });
  });

  it('menu da bandeja indica reiniciar para atualizar quando baixada', () => {
    assert.deepEqual(policy.trayUpdateItem('ready', '1.4.5'), { label: 'Reiniciar para atualizar (versão 1.4.5)', action: 'install' });
    assert.equal(policy.trayUpdateItem('idle', '').action, 'check');
    assert.equal(policy.trayUpdateItem('downloading', '').action, 'none');
  });
});
