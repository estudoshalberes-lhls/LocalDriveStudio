/**
 * Google Drive OAuth no app de desktop instalado.
 *
 * O servidor embutido só ativa o login persistente do Drive (modo
 * oauth-refresh) quando GOOGLE_OAUTH_CLIENT_ID/SECRET estão no ambiente.
 * No app empacotado essas credenciais vêm de um arquivo `google-oauth.json`
 * gravado no build (scripts/desktop-stage.mjs) a partir dos secrets do CI —
 * é o modelo do Google para apps instalados: o "secret" de um cliente
 * OAuth do tipo Desktop vai embutido no instalador e não é confidencial.
 *
 * O que protege a sessão salva de cada instalação é outro segredo: um valor
 * aleatório gerado na primeira abertura e guardado só no userData daquela
 * máquina (GOOGLE_OAUTH_SESSION_SECRET). É ele que sela o refresh token em
 * disco, então copiar o arquivo de sessão para outro computador não serve
 * de nada sem esse segredo local.
 *
 * Sem o arquivo de credenciais (build de PR, build local sem secrets) nada
 * é definido e o app segue como antes, sem quebrar.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BUNDLED_CONFIG_FILE = 'google-oauth.json';
const SESSION_SECRET_FILE = 'google-oauth-session-secret.txt';

/**
 * Lê as credenciais embutidas no build. Ausente, ilegível ou incompleto
 * retorna null — nunca lança, para o app abrir normalmente sem o Drive.
 */
function readBundledGoogleOAuthConfig(appDir) {
  try {
    const raw = fs.readFileSync(path.join(appDir, BUNDLED_CONFIG_FILE), 'utf8');
    const parsed = JSON.parse(raw);
    const clientId = typeof parsed?.clientId === 'string' ? parsed.clientId.trim() : '';
    const clientSecret =
      typeof parsed?.clientSecret === 'string' ? parsed.clientSecret.trim() : '';
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

/**
 * Segredo de sessão por instalação: criado uma vez (32 bytes aleatórios) e
 * reutilizado nas aberturas seguintes. Se o arquivo existir mas estiver
 * curto/corrompido, gera outro — a sessão antiga do Drive deixa de abrir e
 * o usuário só precisa conectar de novo.
 */
function loadOrCreateSessionSecret(userDataDir) {
  const file = path.join(userDataDir, SESSION_SECRET_FILE);
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // Ainda não existe: cria abaixo.
  }
  const secret = crypto.randomBytes(32).toString('base64url');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows ignora o modo POSIX; o arquivo fica no perfil do usuário.
  }
  return secret;
}

/**
 * Prepara o ambiente do servidor embutido. Retorna true quando o login
 * persistente do Drive ficou configurado.
 *
 * - Credenciais já no ambiente (desenvolvimento) têm prioridade.
 * - Sem credenciais embutidas nem no ambiente: não define nada e retorna
 *   false (o front cai no caminho antigo, sem quebrar o app).
 * - LOCALDRIVE_DATA_DIR aponta para o userData para o arquivo da sessão do
 *   Drive ficar junto dos outros dados do app instalado.
 */
function applyGoogleOAuthEnv({ appDir, userDataDir, env = process.env }) {
  const hasEnvCredentials = Boolean(
    (env.GOOGLE_OAUTH_CLIENT_ID || '').trim() &&
      (env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim()
  );
  if (!hasEnvCredentials) {
    const bundled = readBundledGoogleOAuthConfig(appDir);
    if (!bundled) return false;
    env.GOOGLE_OAUTH_CLIENT_ID = bundled.clientId;
    env.GOOGLE_OAUTH_CLIENT_SECRET = bundled.clientSecret;
  }
  if (!(env.GOOGLE_OAUTH_SESSION_SECRET || '').trim()) {
    env.GOOGLE_OAUTH_SESSION_SECRET = loadOrCreateSessionSecret(userDataDir);
  }
  if (!(env.LOCALDRIVE_DATA_DIR || '').trim()) {
    env.LOCALDRIVE_DATA_DIR = userDataDir;
  }
  return true;
}

/**
 * A URL de início do login do Drive do próprio app deve abrir no navegador
 * padrão do sistema (o Google não aceita login dentro de janela embutida e
 * o callback volta para localhost). Qualquer outra URL do app continua
 * abrindo em janela do app.
 */
function isGoogleDriveAuthStartUrl(url, appUrl) {
  if (!url || !appUrl) return false;
  try {
    const parsed = new URL(url);
    const app = new URL(appUrl);
    return (
      parsed.origin === app.origin && parsed.pathname === '/api/gdrive/auth/start'
    );
  } catch {
    return false;
  }
}

module.exports = {
  BUNDLED_CONFIG_FILE,
  SESSION_SECRET_FILE,
  readBundledGoogleOAuthConfig,
  loadOrCreateSessionSecret,
  applyGoogleOAuthEnv,
  isGoogleDriveAuthStartUrl,
};
