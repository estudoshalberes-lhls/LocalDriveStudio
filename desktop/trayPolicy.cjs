'use strict';

/**
 * Bandeja do sistema + abrir ao iniciar o Windows.
 *
 * Pedido do Leandro (2026-12-27): "quando fechar ir para bandeja de
 * ícones ocultos e abrir ao iniciar". Padrões ligados; ele pode desligar
 * nas Configurações. A migração roda uma vez (trayDefaultsApplied) para
 * instalações antigas — que tinham os padrões desligados — passarem a
 * fechar para a bandeja e abrir com o Windows, sem sobrescrever escolhas
 * feitas depois disso.
 *
 * Fechar a janela (X) só esconde: NÃO encerra o processo e NÃO dispara a
 * instalação de atualização baixada. Instalar acontece ao sair de verdade
 * (menu da bandeja "Sair", autoInstallOnAppQuit) ou em "Reiniciar para
 * atualizar" / "Instalar agora" (quitAndInstall).
 */

const TRAY_DEFAULTS = { closeToTray: true, openAtLogin: true, trayHintShown: false };

function normalizeAppSettings(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  if (!c.trayDefaultsApplied) {
    // Primeira vez com esta versão: aplica os padrões pedidos, preservando
    // apenas o aviso já mostrado (se existir).
    return { ...TRAY_DEFAULTS, trayHintShown: Boolean(c.trayHintShown), trayDefaultsApplied: true, migrated: true };
  }
  return {
    closeToTray: c.closeToTray !== false,
    openAtLogin: c.openAtLogin !== false,
    trayHintShown: Boolean(c.trayHintShown),
    trayDefaultsApplied: true,
    migrated: false,
  };
}

/** X da janela esconde para a bandeja em vez de encerrar? */
function shouldHideOnClose({ isQuitting, closeToTray, hasTray }) {
  return !isQuitting && Boolean(closeToTray) && Boolean(hasTray);
}

/** Abrir ao iniciar só faz sentido instalado no Windows (não portátil). */
function canOpenAtLogin({ platform, isPackaged, isPortable }) {
  return platform === 'win32' && Boolean(isPackaged) && !isPortable;
}

function loginItemSettings(on) {
  // --hidden: nasce na bandeja, sem janela na cara ao ligar o PC.
  return { openAtLogin: Boolean(on), args: ['--hidden'] };
}

/** Item de atualização do menu da bandeja conforme o estado do updater. */
function trayUpdateItem(status, version) {
  if (status === 'ready') {
    return { label: version ? `Reiniciar para atualizar (versão ${version})` : 'Reiniciar para atualizar', action: 'install' };
  }
  if (status === 'downloading') return { label: 'Baixando atualização…', action: 'none' };
  if (status === 'checking') return { label: 'Verificando atualizações…', action: 'none' };
  return { label: 'Verificar atualizações', action: 'check' };
}

const TRAY_HINT =
  'O LocalDrive Studio continua aberto na bandeja de ícones ocultos (perto do relógio). Clique no ícone para abrir, ou use Sair no menu dele para fechar de verdade.';

module.exports = {
  TRAY_DEFAULTS,
  TRAY_HINT,
  normalizeAppSettings,
  shouldHideOnClose,
  canOpenAtLogin,
  loginItemSettings,
  trayUpdateItem,
};
