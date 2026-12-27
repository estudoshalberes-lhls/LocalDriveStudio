import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GDRIVE_RT_COOKIE,
  GDRIVE_TX_COOKIE,
  generatePkcePair,
  hasRequiredDriveScope,
  handleGoogleDriveAuthRequest,
  parseCookies,
  sealPayload,
  unsealPayload,
} from '../server/googleDriveOAuth.ts';

interface MockResponse {
  statusCode: number;
  headers: Map<string, string | string[]>;
  body: string;
  setHeader(name: string, value: string | string[]): void;
  getHeader(name: string): string | string[] | undefined;
  end(chunk?: string | Buffer): void;
}

function createMockReq(opts: {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  remoteAddress?: string;
}): IncomingMessage {
  return {
    method: opts.method ?? 'GET',
    url: opts.url,
    headers: {
      host: 'localdrivestudio.vercel.app',
      'x-forwarded-proto': 'https',
      ...(opts.headers ?? {}),
    },
    socket: { remoteAddress: opts.remoteAddress },
  } as unknown as IncomingMessage;
}

function createMockRes(): MockResponse {
  const headers = new Map<string, string | string[]>();
  const res: MockResponse = {
    statusCode: 200,
    headers,
    body: '',
    setHeader(name: string, value: string | string[]) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        res.body += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      }
    },
  };
  return res;
}

function extractCookieHeader(res: MockResponse): string {
  const raw = res.getHeader('set-cookie');
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const pairs: string[] = [];
  for (const item of list) {
    const first = item.split(';')[0];
    const [k, v] = first.split('=');
    if (k && v) pairs.push(`${k}=${v}`);
  }
  return pairs.join('; ');
}

describe('googleDriveOAuth: criptografia e PKCE', () => {
  it('sela e abre payload com AES-256-GCM e rejeita adulteração ou chave errada', () => {
    const secret = 'segredo-de-teste-32-caracteres-xyz';
    const sealed = sealPayload({ refreshToken: 'rt-123', user: { email: 'a@b.com' } }, secret);
    assert.match(sealed, /^v1\./);
    assert.deepEqual(unsealPayload(sealed, secret), {
      refreshToken: 'rt-123',
      user: { email: 'a@b.com' },
    });
    assert.equal(unsealPayload(sealed, 'outra-chave'), null);
    const parts = sealed.split('.');
    parts[3] = parts[3].slice(0, -2) + 'AA';
    assert.equal(unsealPayload(parts.join('.'), secret), null);
  });

  it('gera par PKCE S256 válido', () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expected = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    assert.equal(codeChallenge, expected);
    assert.ok(codeVerifier.length >= 43);
  });
});

describe('googleDriveOAuth: fluxo Authorization Code + refresh_token', () => {
  it('informa configured=false quando variáveis de ambiente não existem', async () => {
    const req = createMockReq({ url: '/api/gdrive/auth/status' });
    const res = createMockRes();
    await handleGoogleDriveAuthRequest(req, res as unknown as ServerResponse, 'status', {
      env: {},
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), {
      configured: false,
      hasSession: false,
      user: null,
    });
  });

  it('executa start -> callback -> status -> refresh silencioso -> revogação -> logout', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gdrive-oauth-'));
    const tokenFile = path.join(tmpDir, 'gdrive-oauth.enc');
    const env: NodeJS.ProcessEnv = {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id-123',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-456',
      GOOGLE_OAUTH_SESSION_SECRET: 'session-secret-789',
      LOCALDRIVE_GDRIVE_TOKEN_FILE: tokenFile,
    };

    try {
      // 1) /start gera redirect com access_type=offline, PKCE e cookie HttpOnly
      const startReq = createMockReq({
        url: '/api/gdrive/auth/start?popup=1&login_hint=user%40gmail.com',
      });
      const startRes = createMockRes();
      await handleGoogleDriveAuthRequest(startReq, startRes as unknown as ServerResponse, 'start', { env });
      assert.equal(startRes.statusCode, 302);
      const location = String(startRes.getHeader('location'));
      const authUrl = new URL(location);
      assert.equal(authUrl.origin, 'https://accounts.google.com');
      assert.equal(authUrl.searchParams.get('access_type'), 'offline');
      assert.match(
        authUrl.searchParams.get('scope') ?? '',
        /https:\/\/www\.googleapis\.com\/auth\/drive(\s|$)/
      );
      assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(authUrl.searchParams.get('login_hint'), 'user@gmail.com');
      assert.equal(
        authUrl.searchParams.get('redirect_uri'),
        'https://localdrivestudio.vercel.app/api/gdrive/auth/callback'
      );
      const state = authUrl.searchParams.get('state')!;
      assert.ok(state.length >= 20);

      const startCookies = startRes.getHeader('set-cookie');
      assert.ok(Array.isArray(startCookies));
      assert.match(startCookies[0], new RegExp(`${GDRIVE_TX_COOKIE}=`));
      assert.match(startCookies[0], /HttpOnly/);
      assert.match(startCookies[0], /Secure/);
      assert.match(startCookies[0], /Path=\/api\/gdrive\/auth/);

      const txCookieHeader = extractCookieHeader(startRes);

      // 2) /callback rejeita state inválido (proteção CSRF)
      const badCbReq = createMockReq({
        url: `/api/gdrive/auth/callback?code=abc&state=estado-errado`,
        headers: { cookie: txCookieHeader },
      });
      const badCbRes = createMockRes();
      await handleGoogleDriveAuthRequest(badCbReq, badCbRes as unknown as ServerResponse, 'callback', { env });
      assert.equal(badCbRes.statusCode, 400);
      assert.match(badCbRes.body, /"ok":false/);

      // 3) /callback válido troca code + PKCE por access_token + refresh_token
      let exchangedBody = '';
      const mockFetch: typeof fetch = async (input, init) => {
        const target = String(input);
        if (target === 'https://oauth2.googleapis.com/token') {
          exchangedBody = String(init?.body ?? '');
          return new Response(
            JSON.stringify({
              access_token: 'access-token-1',
              expires_in: 3600,
              refresh_token: 'refresh-token-1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (target === 'https://www.googleapis.com/oauth2/v3/userinfo') {
          return new Response(
            JSON.stringify({
              sub: 'uid-42',
              email: 'user@gmail.com',
              name: 'Usuário Teste',
              picture: 'https://example.com/avatar.png',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch: ${target}`);
      };

      const cbReq = createMockReq({
        url: `/api/gdrive/auth/callback?code=auth-code-99&state=${encodeURIComponent(state)}`,
        headers: { cookie: txCookieHeader },
      });
      const cbRes = createMockRes();
      await handleGoogleDriveAuthRequest(cbReq, cbRes as unknown as ServerResponse, 'callback', {
        env,
        fetchImpl: mockFetch,
      });
      assert.equal(cbRes.statusCode, 200);
      assert.match(exchangedBody, /grant_type=authorization_code/);
      assert.match(exchangedBody, /code_verifier=/);
      assert.match(cbRes.body, /"ok":true/);
      assert.match(cbRes.body, /"accessToken":"access-token-1"/);
      assert.match(cbRes.body, /"https:\/\/localdrivestudio\.vercel\.app"/);

      const rtCookieHeader = extractCookieHeader(cbRes);
      assert.ok(parseCookies(rtCookieHeader)[GDRIVE_RT_COOKIE]);

      // Arquivo local criptografado foi salvo fora da Vercel (não contém token em texto plano)
      const encryptedOnDisk = await fs.readFile(tokenFile, 'utf8');
      assert.match(encryptedOnDisk, /^v1\./);
      assert.ok(!encryptedOnDisk.includes('refresh-token-1'));

      // 4) /status confirma sessão ativa sem expor tokens
      const statusReq = createMockReq({
        url: '/api/gdrive/auth/status',
        headers: { cookie: rtCookieHeader },
      });
      const statusRes = createMockRes();
      await handleGoogleDriveAuthRequest(statusReq, statusRes as unknown as ServerResponse, 'status', { env });
      assert.equal(statusRes.statusCode, 200);
      const statusJson = JSON.parse(statusRes.body);
      assert.equal(statusJson.configured, true);
      assert.equal(statusJson.hasSession, true);
      assert.equal(statusJson.user.email, 'user@gmail.com');
      assert.ok(!statusRes.body.includes('refresh-token-1'));

      // 5) /refresh bloqueia cross-site
      const crossReq = createMockReq({
        method: 'POST',
        url: '/api/gdrive/auth/refresh',
        headers: { cookie: rtCookieHeader, 'sec-fetch-site': 'cross-site' },
      });
      const crossRes = createMockRes();
      await handleGoogleDriveAuthRequest(crossReq, crossRes as unknown as ServerResponse, 'refresh', { env });
      assert.equal(crossRes.statusCode, 403);

      // 6) /refresh renova silenciosamente e suporta rotação de refresh_token
      const refreshReq = createMockReq({
        method: 'POST',
        url: '/api/gdrive/auth/refresh',
        headers: { cookie: rtCookieHeader, 'sec-fetch-site': 'same-origin' },
      });
      const refreshRes = createMockRes();
      await handleGoogleDriveAuthRequest(refreshReq, refreshRes as unknown as ServerResponse, 'refresh', {
        env,
        fetchImpl: async (input, init) => {
          assert.equal(String(input), 'https://oauth2.googleapis.com/token');
          assert.match(String(init?.body ?? ''), /grant_type=refresh_token/);
          assert.match(String(init?.body ?? ''), /refresh_token=refresh-token-1/);
          return new Response(
            JSON.stringify({
              access_token: 'access-token-2',
              expires_in: 3600,
              refresh_token: 'refresh-token-2',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      });
      assert.equal(refreshRes.statusCode, 200);
      const refreshJson = JSON.parse(refreshRes.body);
      assert.equal(refreshJson.ok, true);
      assert.equal(refreshJson.accessToken, 'access-token-2');
      assert.equal(refreshJson.user.email, 'user@gmail.com');
      const rotatedCookieHeader = extractCookieHeader(refreshRes);
      assert.ok(parseCookies(rotatedCookieHeader)[GDRIVE_RT_COOKIE]);

      // 7) /logout revoga token no Google e limpa cookie + arquivo local
      let revokedToken = '';
      const logoutReq = createMockReq({
        method: 'POST',
        url: '/api/gdrive/auth/logout',
        headers: { cookie: rotatedCookieHeader, 'sec-fetch-site': 'same-origin' },
      });
      const logoutRes = createMockRes();
      await handleGoogleDriveAuthRequest(logoutReq, logoutRes as unknown as ServerResponse, 'logout', {
        env,
        fetchImpl: async (input, init) => {
          if (String(input) === 'https://oauth2.googleapis.com/revoke') {
            revokedToken = String(init?.body ?? '');
          }
          return new Response('', { status: 200 });
        },
      });
      assert.equal(logoutRes.statusCode, 200);
      assert.match(revokedToken, /token=refresh-token-2/);
      await assert.rejects(() => fs.access(tokenFile));

      // 8) /refresh com invalid_grant limpa sessão e devolve reason=revoked
      const staleSealed = sealPayload(
        {
          refreshToken: 'rt-revoked',
          user: { uid: 'u1', email: 'user@gmail.com', displayName: 'User', photoURL: null },
          savedAt: Date.now(),
        },
        env.GOOGLE_OAUTH_SESSION_SECRET!
      );
      const revokedReq = createMockReq({
        method: 'POST',
        url: '/api/gdrive/auth/refresh',
        headers: {
          cookie: `${GDRIVE_RT_COOKIE}=${encodeURIComponent(staleSealed)}`,
          'sec-fetch-site': 'same-origin',
        },
      });
      const revokedRes = createMockRes();
      await handleGoogleDriveAuthRequest(revokedReq, revokedRes as unknown as ServerResponse, 'refresh', {
        env,
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: 'invalid_grant' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      assert.equal(revokedRes.statusCode, 401);
      assert.equal(JSON.parse(revokedRes.body).reason, 'revoked');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('C1: sessão do arquivo local não vaza para aparelho da rede (sem cookie)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gdrive-c1-'));
    const tokenFile = path.join(tmpDir, 'gdrive-oauth.enc');
    const env: NodeJS.ProcessEnv = {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id-123',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-456',
      GOOGLE_OAUTH_SESSION_SECRET: 'session-secret-de-teste-32-chars!',
      LOCALDRIVE_GDRIVE_TOKEN_FILE: tokenFile,
    };
    try {
      await fs.writeFile(
        tokenFile,
        sealPayload(
          {
            refreshToken: 'rt-do-dono',
            user: { uid: 'u1', email: 'dono@gmail.com', displayName: 'Dono', photoURL: null },
            savedAt: Date.now(),
          },
          env.GOOGLE_OAUTH_SESSION_SECRET!
        ),
        'utf8'
      );
      let googleCalls = 0;
      const countingFetch: typeof fetch = async () => {
        googleCalls += 1;
        return new Response(JSON.stringify({ access_token: 'nao-deveria-sair', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      // Aparelho da LAN, sem cookie: refresh/status/logout não usam o arquivo.
      const lan = { remoteAddress: '192.168.1.50' };
      const refreshRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ method: 'POST', url: '/api/gdrive/auth/refresh', ...lan }),
        refreshRes as unknown as ServerResponse,
        'refresh',
        { env, fetchImpl: countingFetch }
      );
      assert.equal(refreshRes.statusCode, 401);
      assert.ok(!refreshRes.body.includes('nao-deveria-sair'));

      const statusRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ url: '/api/gdrive/auth/status', ...lan }),
        statusRes as unknown as ServerResponse,
        'status',
        { env, fetchImpl: countingFetch }
      );
      assert.equal(JSON.parse(statusRes.body).hasSession, false);
      assert.ok(!statusRes.body.includes('dono@gmail.com'));

      const logoutRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ method: 'POST', url: '/api/gdrive/auth/logout', ...lan }),
        logoutRes as unknown as ServerResponse,
        'logout',
        { env, fetchImpl: countingFetch }
      );
      assert.equal(logoutRes.statusCode, 403);
      await fs.access(tokenFile); // arquivo do dono continua lá
      assert.equal(googleCalls, 0);

      // O próprio computador (loopback), sem cookie, reaproveita a sessão.
      const localRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ method: 'POST', url: '/api/gdrive/auth/refresh', remoteAddress: '127.0.0.1' }),
        localRes as unknown as ServerResponse,
        'refresh',
        { env, fetchImpl: countingFetch }
      );
      assert.equal(localRes.statusCode, 200);
      assert.equal(JSON.parse(localRes.body).accessToken, 'nao-deveria-sair');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('googleDriveOAuth: login no navegador do sistema (app instalado)', () => {
  it('popup=0 mostra página standalone e o app lê a sessão do arquivo via loopback sem cookie', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gdrive-desktop-'));
    const tokenFile = path.join(tmpDir, 'gdrive-oauth.enc');
    const env: NodeJS.ProcessEnv = {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id-desktop',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-desktop',
      GOOGLE_OAUTH_SESSION_SECRET: 'segredo-de-sessao-por-instalacao-123',
      LOCALDRIVE_GDRIVE_TOKEN_FILE: tokenFile,
    };
    const mockFetch: typeof fetch = async (input) => {
      const target = String(input);
      if (target === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({
            access_token: 'access-token-desktop',
            expires_in: 3600,
            refresh_token: 'refresh-token-desktop',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (target === 'https://www.googleapis.com/oauth2/v3/userinfo') {
        return new Response(
          JSON.stringify({ sub: 'uid-1', email: 'dono@gmail.com', name: 'Dono' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    try {
      // Start no navegador do sistema: origem loopback, sem popup.
      const startRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          url: '/api/gdrive/auth/start?popup=0',
          headers: { host: 'localhost:47821', 'x-forwarded-proto': 'http' },
          remoteAddress: '127.0.0.1',
        }),
        startRes as unknown as ServerResponse,
        'start',
        { env }
      );
      assert.equal(startRes.statusCode, 302);
      const authUrl = new URL(String(startRes.getHeader('location')));
      assert.equal(
        authUrl.searchParams.get('redirect_uri'),
        'http://localhost:47821/api/gdrive/auth/callback'
      );
      const state = authUrl.searchParams.get('state')!;
      const txCookieHeader = extractCookieHeader(startRes);

      // Callback no navegador: página de sucesso standalone, sem redirect
      // para a raiz do app (quem percebe a sessão é o app instalado).
      const cbRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          url: `/api/gdrive/auth/callback?code=code-1&state=${encodeURIComponent(state)}`,
          headers: {
            host: 'localhost:47821',
            'x-forwarded-proto': 'http',
            cookie: txCookieHeader,
          },
          remoteAddress: '127.0.0.1',
        }),
        cbRes as unknown as ServerResponse,
        'callback',
        { env, fetchImpl: mockFetch }
      );
      assert.equal(cbRes.statusCode, 200);
      assert.match(cbRes.body, /Google Drive conectado/);
      assert.match(cbRes.body, /if \(false && payload\.ok\)/); // sem redirect: página standalone

      // O app instalado (loopback, sem cookie do navegador) renova a sessão
      // a partir do arquivo local — respeitando a correção C1.
      const refreshRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          method: 'POST',
          url: '/api/gdrive/auth/refresh',
          headers: { host: 'localhost:47821', 'x-forwarded-proto': 'http' },
          remoteAddress: '127.0.0.1',
        }),
        refreshRes as unknown as ServerResponse,
        'refresh',
        { env, fetchImpl: mockFetch }
      );
      assert.equal(refreshRes.statusCode, 200);
      const refreshJson = JSON.parse(refreshRes.body);
      assert.equal(refreshJson.ok, true);
      assert.equal(refreshJson.user.email, 'dono@gmail.com');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('googleDriveOAuth: escopo do Drive concedido', () => {
  it('hasRequiredDriveScope exige o escopo completo do Drive', () => {
    assert.equal(hasRequiredDriveScope(undefined), true);
    assert.equal(
      hasRequiredDriveScope(
        'openid email profile https://www.googleapis.com/auth/drive'
      ),
      true
    );
    // Consentimento granular com a opção do Drive desmarcada:
    assert.equal(hasRequiredDriveScope('openid email profile'), false);
    assert.equal(
      hasRequiredDriveScope(
        'openid https://www.googleapis.com/auth/drive.file'
      ),
      false
    );
  });

  it('callback sem escopo do Drive não salva sessão e refresh antigo é invalidado', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ld-gdrive-scope-'));
    const tokenFile = path.join(tmpDir, 'gdrive-oauth.enc');
    const env: NodeJS.ProcessEnv = {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id-123',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-456',
      GOOGLE_OAUTH_SESSION_SECRET: 'session-secret-789',
      LOCALDRIVE_GDRIVE_TOKEN_FILE: tokenFile,
    };
    const tokenFetch =
      (scope: string): typeof fetch =>
      async (input) => {
        const target = String(input);
        if (target === 'https://oauth2.googleapis.com/token') {
          return new Response(
            JSON.stringify({
              access_token: 'access-token-x',
              expires_in: 3600,
              refresh_token: 'refresh-token-x',
              scope,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ sub: 'uid-1', email: 'user@gmail.com', name: 'U' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

    try {
      // Login com a permissão do Drive desmarcada: não persiste sessão.
      const startRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ url: '/api/gdrive/auth/start?popup=1' }),
        startRes as unknown as ServerResponse,
        'start',
        { env }
      );
      const state = new URL(String(startRes.getHeader('location'))).searchParams.get('state')!;
      const cbRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          url: `/api/gdrive/auth/callback?code=c1&state=${encodeURIComponent(state)}`,
          headers: { cookie: extractCookieHeader(startRes) },
        }),
        cbRes as unknown as ServerResponse,
        'callback',
        { env, fetchImpl: tokenFetch('openid email profile') }
      );
      assert.match(cbRes.body, /insufficient-scope/);
      assert.match(cbRes.body, /permissão do Google Drive não foi concedida/);
      await assert.rejects(fs.readFile(tokenFile, 'utf8'));

      // Sessão antiga (salva antes da correção) sem escopo: o refresh
      // invalida em vez de renovar um token que só recebe 403.
      const start2Res = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({ url: '/api/gdrive/auth/start?popup=1' }),
        start2Res as unknown as ServerResponse,
        'start',
        { env }
      );
      const state2 = new URL(String(start2Res.getHeader('location'))).searchParams.get('state')!;
      const cb2Res = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          url: `/api/gdrive/auth/callback?code=c2&state=${encodeURIComponent(state2)}`,
          headers: { cookie: extractCookieHeader(start2Res) },
        }),
        cb2Res as unknown as ServerResponse,
        'callback',
        {
          env,
          fetchImpl: tokenFetch(
            'openid email profile https://www.googleapis.com/auth/drive'
          ),
        }
      );
      assert.match(cb2Res.body, /"ok":true/);
      const rtCookie = extractCookieHeader(cb2Res);

      const refreshRes = createMockRes();
      await handleGoogleDriveAuthRequest(
        createMockReq({
          method: 'POST',
          url: '/api/gdrive/auth/refresh',
          headers: { cookie: rtCookie, 'sec-fetch-site': 'same-origin' },
        }),
        refreshRes as unknown as ServerResponse,
        'refresh',
        { env, fetchImpl: tokenFetch('openid email profile') }
      );
      assert.equal(refreshRes.statusCode, 401);
      const refreshJson = JSON.parse(refreshRes.body);
      assert.equal(refreshJson.reason, 'insufficient-scope');
      assert.match(refreshJson.error, /Desconecte e conecte de novo/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
