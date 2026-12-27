'use strict';

/**
 * Política de atualização automática do app instalado.
 *
 * Pedido explícito do Leandro (2026-12-27): o programa instalado deve
 * verificar atualizações ao iniciar e instalar automaticamente, sem ele
 * precisar desinstalar e instalar de novo a cada versão.
 *
 * Comportamento: com "atualizar automaticamente" ligado (padrão), a versão
 * nova é baixada em segundo plano e instalada ao fechar o aplicativo
 * (autoInstallOnAppQuit) — ou na hora, pelo botão "Instalar agora", sem
 * janela de confirmação. A instalação do NSIS é por cima da atual
 * (perMachine=false, mesmo diretório), preservando userData,
 * configurações e a sessão do Google Drive.
 *
 * A versão portátil nunca se atualiza sozinha: ela não consegue substituir
 * o próprio .exe em execução, então só aponta para a página de download.
 *
 * Nota de segurança (item A6 da revisão de 2026-12-26): o instalador ainda
 * não tem assinatura digital. Antes, a instalação exigia confirmação
 * nativa; o Leandro optou explicitamente pela instalação automática. A
 * integridade continua conferida pelo sha512 do latest.yml publicado nas
 * Releases do repositório público de instaladores, e a assinatura digital
 * segue pendente (ver desktop/README.md).
 */

function autoUpdateEnabled({ autoCheck, isPortable }) {
  return Boolean(autoCheck) && !isPortable;
}

/** Baixar em segundo plano assim que uma versão nova é encontrada. */
function shouldAutoDownload(state) {
  return autoUpdateEnabled(state);
}

/** Instalar sozinho ao fechar o aplicativo (sem desinstalar manualmente). */
function shouldAutoInstallOnQuit(state) {
  return autoUpdateEnabled(state);
}

function updateReadyNotification(version) {
  return `Versão ${version} baixada. Ela será instalada automaticamente ao fechar o programa, ou agora em Ferramentas › Verificar atualizações.`;
}

module.exports = {
  autoUpdateEnabled,
  shouldAutoDownload,
  shouldAutoInstallOnQuit,
  updateReadyNotification,
};
