import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import { isLoopbackAddress } from './lanUtils.ts';

export const GOOGLE_DRIVE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive',
] as const;

export const GOOGLE_DRIVE_REQUIRED_SCOPE =
  'https://www.googleapis.com/auth/drive';

export const GOOGLE_DRIVE_INSUFFICIENT_SCOPE_MESSAGE =
  'A permissão do Google Drive não foi concedida. Desconecte e conecte de novo, marcando a opção de acesso ao Google Drive na tela do Google.';

/**
 * O Google permite desmarcar a permissão do Drive na tela de consentimento
 * (consentimento granular): o login conclui só com openid/email/profile e
 * toda chamada à Drive API volta 403 "insufficient authentication scopes".
 * Quando a resposta do token traz o campo scope, ele precisa conter o
 * escopo completo do Drive — é ele que permite listar/organizar arquivos
 * que o app não criou (Meu Drive, compartilhados, estrela, lixeira...).
 * Sem o campo (respostas antigas/mocks), não bloqueia.
 */
export function hasRequiredDriveScope(scope: string | undefined): boolean {
  if (!scope) return true;
  return scope.split(/\s+/).includes(GOOGLE_DRIVE_REQUIRED_SCOPE);
}

export const GDRIVE_TX_COOKIE = 'ld_gdrive_tx';
export const GDRIVE_RT_COOKIE = 'ld_gdrive_rt';
const COOKIE_PATH = '/api/gdrive/auth';
const TX_TTL_MS = 10 * 60_000;
const SESSION_COOKIE_MAX_AGE_SEC = 365 * 24 * 60 * 60;

export interface GoogleDriveOAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface GoogleDriveOAuthConfig {
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  redirectUri?: string;
  persistLocalFile: boolean;
  localStorePath: string;
}

interface StoredTransaction {
  state: string;
  codeVerifier: string;
  popup: boolean;
  origin: string;
  createdAt: number;
}

interface StoredRefreshSession {
  refreshToken: string;
  user: GoogleDriveOAuthUser | null;
  savedAt: number;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleDriveOAuthHandlerDeps {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function getGoogleDriveOAuthConfig(
  env: NodeJS.ProcessEnv = process.env
): GoogleDriveOAuthConfig | null {
  const clientId = (
    env.GOOGLE_OAUTH_CLIENT_ID ||
    env.GOOGLE_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (
    env.GOOGLE_OAUTH_CLIENT_SECRET ||
    env.GOOGLE_CLIENT_SECRET ||
    ''
  ).trim();

  if (!clientId || !clientSecret) return null;

  const sessionSecret = (
    env.GOOGLE_OAUTH_SESSION_SECRET ||
    clientSecret
  ).trim();
  const redirectUri = (env.GOOGLE_OAUTH_REDIRECT_URI || '').trim() || undefined;
  const isVercel = env.VERCEL === '1' || env.VERCEL === 'true';
  const persistLocalFile =
    !isVercel && env.GOOGLE_OAUTH_DISABLE_LOCAL_STORE !== '1';
  const baseDir = (env.LOCALDRIVE_DATA_DIR || '').trim() || path.join(os.homedir(), '.localdrive-studio');
  const localStorePath =
    (env.LOCALDRIVE_GDRIVE_TOKEN_FILE || '').trim() ||
    path.join(baseDir, 'gdrive-oauth.enc');

  return {
    clientId,
    clientSecret,
    sessionSecret,
    redirectUri,
    persistLocalFile,
    localStorePath,
  };
}

function deriveKey(secret: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`localdrive-gdrive-oauth-v1:${secret}`)
    .digest();
}

export function sealPayload(payload: unknown, secret: string): string {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealPayload<T>(token: string, secret: string): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function generatePkcePair(): {
  codeVerifier: string;
  codeChallenge: string;
} {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const rawPart of cookieHeader.split(';')) {
    const idx = rawPart.indexOf('=');
    if (idx <= 0) continue;
    const key = rawPart.slice(0, idx).trim();
    const val = rawPart.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function serializeCookie(
  name: string,
  value: string,
  opts: { maxAge: number; secure: boolean; path?: string }
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path ?? COOKIE_PATH}`,
    `Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res: ServerResponse, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieValue]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing.map(String), cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

function firstHeaderValue(val: string | string[] | undefined): string {
  const raw = Array.isArray(val) ? val[0] : val;
  if (!raw) return '';
  return raw.split(',')[0].trim();
}

export function resolveRequestOrigin(req: IncomingMessage): {
  origin: string;
  isSecure: boolean;
} {
  const forwardedProto = firstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase();
  const socketEncrypted = Boolean(
    (req.socket as { encrypted?: boolean } | undefined)?.encrypted
  );
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : socketEncrypted
        ? 'https'
        : 'http';
  const host =
    firstHeaderValue(req.headers['x-forwarded-host']) ||
    firstHeaderValue(req.headers.host) ||
    'localhost:3000';
  return {
    origin: `${proto}://${host}`,
    isSecure: proto === 'https',
  };
}

export function resolveRedirectUri(
  req: IncomingMessage,
  config: GoogleDriveOAuthConfig
): string {
  if (config.redirectUri) return config.redirectUri;
  const { origin } = resolveRequestOrigin(req);
  return `${origin}/api/gdrive/auth/callback`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function escapeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function sendCallbackHtml(
  res: ServerResponse,
  status: number,
  targetOrigin: string,
  payload: Record<string, unknown>,
  popup: boolean
): void {
  // popup=true (web): postMessage para a janela que abriu; sem opener e com
  // sucesso, volta para a raiz do app. popup=false (login no navegador do
  // sistema a partir do app instalado): página standalone de sucesso/erro,
  // sem redirecionar — quem percebe a sessão é o app, via polling.
  const safePayload = escapeJsonForHtml(payload);
  const safeOrigin = escapeJsonForHtml(targetOrigin);
  const title = payload.ok ? 'Google Drive conectado' : 'Falha ao conectar Google Drive';
  const heading = payload.ok
    ? 'Google Drive conectado!'
    : 'Não foi possível concluir a conexão.';
  const detail = payload.ok
    ? 'Você já pode fechar esta janela e voltar ao LocalDrive Studio.'
    : String(payload.error || 'Tente novamente no aplicativo.');
  const safeDetail = detail
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #1e293b; border: 1px solid rgba(148,163,184,0.2); border-radius: 16px; padding: 24px; text-align: center; box-shadow: 0 20px 45px rgba(0,0,0,0.35); }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #cbd5e1; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${heading}</h1>
    <p>${safeDetail}</p>
  </div>
  <script>
    (function () {
      var payload = ${safePayload};
      var targetOrigin = ${safeOrigin};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, targetOrigin);
          window.close();
          return;
        }
      } catch (e) {}
      if (${popup ? 'true' : 'false'} && payload.ok) {
        window.location.replace(targetOrigin + '/');
      }
    })();
  </script>
</body>
</html>`;

  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(html);
}

async function readLocalSession(
  config: GoogleDriveOAuthConfig
): Promise<StoredRefreshSession | null> {
  if (!config.persistLocalFile) return null;
  try {
    const raw = (await fs.readFile(config.localStorePath, 'utf8')).trim();
    if (!raw) return null;
    const parsed = unsealPayload<StoredRefreshSession>(raw, config.sessionSecret);
    if (!parsed || typeof parsed.refreshToken !== 'string' || !parsed.refreshToken) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function writeLocalSession(
  config: GoogleDriveOAuthConfig,
  session: StoredRefreshSession
): Promise<void> {
  if (!config.persistLocalFile) return;
  try {
    const dir = path.dirname(config.localStorePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const sealed = sealPayload(session, config.sessionSecret);
    await fs.writeFile(config.localStorePath, sealed, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Best-effort local persistence; cookie still holds the encrypted session.
  }
}

async function deleteLocalSession(config: GoogleDriveOAuthConfig): Promise<void> {
  if (!config.persistLocalFile) return;
  try {
    await fs.rm(config.localStorePath, { force: true });
  } catch {
    // ignore
  }
}

function hasValidSessionCookie(
  req: IncomingMessage,
  config: GoogleDriveOAuthConfig
): boolean {
  const rawCookie = parseCookies(req.headers.cookie)[GDRIVE_RT_COOKIE];
  if (!rawCookie) return false;
  const parsed = unsealPayload<StoredRefreshSession>(rawCookie, config.sessionSecret);
  return Boolean(parsed && typeof parsed.refreshToken === 'string' && parsed.refreshToken);
}

async function readStoredSession(
  req: IncomingMessage,
  config: GoogleDriveOAuthConfig
): Promise<StoredRefreshSession | null> {
  const cookies = parseCookies(req.headers.cookie);
  const rawCookie = cookies[GDRIVE_RT_COOKIE];
  if (rawCookie) {
    const parsed = unsealPayload<StoredRefreshSession>(
      rawCookie,
      config.sessionSecret
    );
    if (parsed && typeof parsed.refreshToken === 'string' && parsed.refreshToken) {
      return parsed;
    }
  }
  // C1: a sessão salva em arquivo local é do dono deste computador. Sem o
  // cookie selado, só um chamador loopback pode reaproveitá-la — senão
  // qualquer aparelho da rede local pediria um access token do Drive
  // (refresh), leria o perfil (status) ou revogaria a sessão (logout).
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return null;
  return await readLocalSession(config);
}

async function persistStoredSession(
  res: ServerResponse,
  config: GoogleDriveOAuthConfig,
  session: StoredRefreshSession,
  isSecure: boolean
): Promise<void> {
  const sealed = sealPayload(session, config.sessionSecret);
  appendSetCookie(
    res,
    serializeCookie(GDRIVE_RT_COOKIE, sealed, {
      maxAge: SESSION_COOKIE_MAX_AGE_SEC,
      secure: isSecure,
    })
  );
  await writeLocalSession(config, session);
}

async function clearStoredSession(
  res: ServerResponse,
  config: GoogleDriveOAuthConfig,
  isSecure: boolean
): Promise<void> {
  appendSetCookie(
    res,
    serializeCookie(GDRIVE_RT_COOKIE, '', { maxAge: 0, secure: isSecure })
  );
  appendSetCookie(
    res,
    serializeCookie(GDRIVE_TX_COOKIE, '', { maxAge: 0, secure: isSecure })
  );
  await deleteLocalSession(config);
}

function isCrossSiteRequest(req: IncomingMessage): boolean {
  const fetchSite = firstHeaderValue(req.headers['sec-fetch-site']).toLowerCase();
  return fetchSite === 'cross-site';
}

async function fetchGoogleUserInfo(
  accessToken: string,
  fetchImpl: typeof fetch
): Promise<GoogleDriveOAuthUser | null> {
  try {
    const response = await fetchImpl(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (!response.ok) return null;
    const data = (await response.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    const uid = typeof data.sub === 'string' && data.sub ? data.sub : data.email || 'google-user';
    return {
      uid,
      email: typeof data.email === 'string' ? data.email : null,
      displayName: typeof data.name === 'string' ? data.name : null,
      photoURL: typeof data.picture === 'string' ? data.picture : null,
    };
  } catch {
    return null;
  }
}

export async function handleGoogleDriveAuthRequest(
  req: IncomingMessage,
  res: ServerResponse,
  explicitAction?: string,
  deps: GoogleDriveOAuthHandlerDeps = {}
): Promise<void> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  const { origin, isSecure } = resolveRequestOrigin(req);
  const url = new URL(req.url || '/', origin);
  const action = (
    explicitAction ||
    url.pathname.replace(/^\/api\/gdrive\/auth\/?/, '').split('/')[0] ||
    ''
  )
    .trim()
    .toLowerCase();
  const method = (req.method || 'GET').toUpperCase();
  const config = getGoogleDriveOAuthConfig(env);

  if (action === 'status') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Método não permitido.' });
      return;
    }
    if (!config) {
      sendJson(res, 200, {
        configured: false,
        hasSession: false,
        user: null,
      });
      return;
    }
    const stored = await readStoredSession(req, config);
    sendJson(res, 200, {
      configured: true,
      hasSession: Boolean(stored?.refreshToken),
      user: stored?.user ?? null,
    });
    return;
  }

  if (!config) {
    sendJson(res, 503, {
      ok: false,
      configured: false,
      error:
        'OAuth persistente do Google Drive não está configurado no servidor (defina GOOGLE_OAUTH_CLIENT_ID e GOOGLE_OAUTH_CLIENT_SECRET).',
    });
    return;
  }

  if (action === 'start') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Método não permitido.' });
      return;
    }
    const popup = url.searchParams.get('popup') !== '0';
    const loginHint = (url.searchParams.get('login_hint') || '').trim();
    const state = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const redirectUri = resolveRedirectUri(req, config);

    const tx: StoredTransaction = {
      state,
      codeVerifier,
      popup,
      origin,
      createdAt: now(),
    };
    const sealedTx = sealPayload(tx, config.sessionSecret);
    appendSetCookie(
      res,
      serializeCookie(GDRIVE_TX_COOKIE, sealedTx, {
        maxAge: Math.floor(TX_TTL_MS / 1000),
        secure: isSecure,
      })
    );

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', config.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', GOOGLE_DRIVE_OAUTH_SCOPES.join(' '));
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('include_granted_scopes', 'true');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    if (loginHint) {
      authUrl.searchParams.set('login_hint', loginHint);
      authUrl.searchParams.set('prompt', 'consent');
    } else {
      authUrl.searchParams.set('prompt', 'select_account consent');
    }

    res.statusCode = 302;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', authUrl.toString());
    res.end();
    return;
  }

  if (action === 'callback') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'Método não permitido.' });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const rawTx = cookies[GDRIVE_TX_COOKIE];
    appendSetCookie(
      res,
      serializeCookie(GDRIVE_TX_COOKIE, '', { maxAge: 0, secure: isSecure })
    );

    const tx = rawTx
      ? unsealPayload<StoredTransaction>(rawTx, config.sessionSecret)
      : null;
    const targetOrigin = tx?.origin || origin;
    const popup = tx?.popup ?? true;

    const oauthError = url.searchParams.get('error');
    if (oauthError) {
      const cancelled = oauthError === 'access_denied';
      sendCallbackHtml(
        res,
        200,
        targetOrigin,
        {
          type: 'localdrive-gdrive-oauth',
          ok: false,
          code: cancelled ? 'popup-closed' : 'error',
          error: cancelled
            ? 'Autenticação cancelada antes de concluir o login.'
            : `Erro retornado pelo Google: ${oauthError}`,
        },
        popup
      );
      return;
    }

    const code = (url.searchParams.get('code') || '').trim();
    const state = (url.searchParams.get('state') || '').trim();
    if (
      !tx ||
      !code ||
      !state ||
      !timingSafeEqualStr(tx.state, state) ||
      now() - tx.createdAt > TX_TTL_MS
    ) {
      sendCallbackHtml(
        res,
        400,
        targetOrigin,
        {
          type: 'localdrive-gdrive-oauth',
          ok: false,
          code: 'error',
          error: 'Sessão de autenticação inválida ou expirada. Tente conectar novamente.',
        },
        popup
      );
      return;
    }

    const redirectUri = resolveRedirectUri(req, config);
    let tokenData: GoogleTokenResponse;
    try {
      const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: tx.codeVerifier,
        }).toString(),
      });
      tokenData = (await tokenRes.json()) as GoogleTokenResponse;
      if (!tokenRes.ok || !tokenData.access_token) {
        sendCallbackHtml(
          res,
          400,
          targetOrigin,
          {
            type: 'localdrive-gdrive-oauth',
            ok: false,
            code: 'error',
            error:
              tokenData.error_description ||
              tokenData.error ||
              'O Google não retornou um token de acesso válido.',
          },
          popup
        );
        return;
      }
    } catch {
      sendCallbackHtml(
        res,
        502,
        targetOrigin,
        {
          type: 'localdrive-gdrive-oauth',
          ok: false,
          code: 'error',
          error: 'Falha de rede ao trocar o código de autorização com o Google.',
        },
        popup
      );
      return;
    }

    if (!hasRequiredDriveScope(tokenData.scope)) {
      // Não salva sessão sem a permissão do Drive: ela só geraria
      // "0 itens" com erro 403 ao listar. Orienta reconectar marcando
      // a opção do Drive na tela de consentimento do Google.
      sendCallbackHtml(
        res,
        200,
        targetOrigin,
        {
          type: 'localdrive-gdrive-oauth',
          ok: false,
          code: 'insufficient-scope',
          error: GOOGLE_DRIVE_INSUFFICIENT_SCOPE_MESSAGE,
        },
        popup
      );
      return;
    }

    const existing = await readStoredSession(req, config);
    const refreshToken = (tokenData.refresh_token || existing?.refreshToken || '').trim();
    const fetchedUser =
      (await fetchGoogleUserInfo(tokenData.access_token, fetchImpl)) ||
      existing?.user || {
        uid: 'google-user',
        email: null,
        displayName: 'Conta Google',
        photoURL: null,
      };

    if (refreshToken) {
      await persistStoredSession(
        res,
        config,
        {
          refreshToken,
          user: fetchedUser,
          savedAt: now(),
        },
        isSecure
      );
    }

    sendCallbackHtml(
      res,
      200,
      targetOrigin,
      {
        type: 'localdrive-gdrive-oauth',
        ok: true,
        accessToken: tokenData.access_token,
        expiresIn:
          typeof tokenData.expires_in === 'number' && tokenData.expires_in > 0
            ? tokenData.expires_in
            : 3600,
        hasRefreshToken: Boolean(refreshToken),
        user: fetchedUser,
      },
      popup
    );
    return;
  }

  if (action === 'refresh') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Método não permitido.' });
      return;
    }
    if (isCrossSiteRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Requisição cross-site bloqueada.' });
      return;
    }

    const stored = await readStoredSession(req, config);
    if (!stored?.refreshToken) {
      sendJson(res, 401, {
        ok: false,
        reason: 'no-session',
        error: 'Nenhuma sessão persistente do Google Drive encontrada.',
      });
      return;
    }

    let tokenData: GoogleTokenResponse;
    let tokenResStatus = 500;
    try {
      const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          refresh_token: stored.refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
      });
      tokenResStatus = tokenRes.status;
      tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    } catch {
      sendJson(res, 502, {
        ok: false,
        reason: 'network',
        error: 'Falha de rede ao renovar o acesso com o Google.',
      });
      return;
    }

    if (tokenResStatus < 200 || tokenResStatus >= 300 || !tokenData.access_token) {
      const isRevoked =
        tokenData.error === 'invalid_grant' ||
        tokenData.error === 'invalid_token';
      if (isRevoked) {
        await clearStoredSession(res, config, isSecure);
        sendJson(res, 401, {
          ok: false,
          reason: 'revoked',
          user: stored.user,
          error:
            'A autorização do Google Drive expirou ou foi revogada. Conecte novamente.',
        });
        return;
      }
      sendJson(res, 502, {
        ok: false,
        reason: 'error',
        error:
          tokenData.error_description ||
          tokenData.error ||
          'Não foi possível renovar o token do Google Drive.',
      });
      return;
    }

    if (!hasRequiredDriveScope(tokenData.scope)) {
      // Sessão antiga salva sem a permissão do Drive (consentimento
      // granular desmarcado): invalida em vez de renovar um token que
      // só recebe 403 da Drive API e mostra a pasta vazia.
      await clearStoredSession(res, config, isSecure);
      sendJson(res, 401, {
        ok: false,
        reason: 'insufficient-scope',
        user: stored.user,
        error: GOOGLE_DRIVE_INSUFFICIENT_SCOPE_MESSAGE,
      });
      return;
    }

    const nextRefreshToken =
      (tokenData.refresh_token || '').trim() || stored.refreshToken;
    const nextUser =
      stored.user ||
      (await fetchGoogleUserInfo(tokenData.access_token, fetchImpl));

    // Re-persist when rotated, missing cookie, or profile was filled in.
    const cookies = parseCookies(req.headers.cookie);
    if (
      nextRefreshToken !== stored.refreshToken ||
      !cookies[GDRIVE_RT_COOKIE] ||
      (!stored.user && nextUser)
    ) {
      await persistStoredSession(
        res,
        config,
        {
          refreshToken: nextRefreshToken,
          user: nextUser,
          savedAt: now(),
        },
        isSecure
      );
    }

    sendJson(res, 200, {
      ok: true,
      accessToken: tokenData.access_token,
      expiresIn:
        typeof tokenData.expires_in === 'number' && tokenData.expires_in > 0
          ? tokenData.expires_in
          : 3600,
      user: nextUser,
    });
    return;
  }

  if (action === 'logout') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'Método não permitido.' });
      return;
    }
    if (isCrossSiteRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Requisição cross-site bloqueada.' });
      return;
    }

    const stored = await readStoredSession(req, config);
    if (!stored && !hasValidSessionCookie(req, config) && !isLoopbackAddress(req.socket?.remoteAddress)) {
      // Sem cookie e fora do próprio computador: não apaga o arquivo local
      // nem revoga a sessão do dono (ver C1 em readStoredSession).
      sendJson(res, 403, { ok: false, error: 'Logout permitido apenas neste computador ou com a sessão do navegador.' });
      return;
    }
    await clearStoredSession(res, config, isSecure);

    if (stored?.refreshToken) {
      await fetchImpl('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: stored.refreshToken }).toString(),
      }).catch(() => {});
    }

    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'Ação OAuth desconhecida.' });
}

export function registerGoogleDriveOAuth(
  app: Express,
  limiter?: RequestHandler
): void {
  const middleware: RequestHandler[] = limiter ? [limiter] : [];
  app.all('/api/gdrive/auth/:action', ...middleware, (req, res) => {
    const action = typeof req.params.action === 'string' ? req.params.action : '';
    void handleGoogleDriveAuthRequest(req, res, action);
  });
}
