import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Plain CommonJS loaded by the Electron main process (same pattern as
// nativeFsGuard), reached through createRequire.
const require = createRequire(import.meta.url);
const oauth = require('../desktop/googleOAuthConfig.cjs');

function makeDirs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-gdrive-desktop-'));
  const appDir = path.join(base, 'app');
  const userDataDir = path.join(base, 'userData');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  return { base, appDir, userDataDir };
}

describe('googleOAuthConfig: credenciais embutidas', () => {
  it('config ausente ou inválida não quebra e retorna null', () => {
    const { appDir } = makeDirs();
    assert.equal(oauth.readBundledGoogleOAuthConfig(appDir), null);

    fs.writeFileSync(path.join(appDir, 'google-oauth.json'), 'não é json');
    assert.equal(oauth.readBundledGoogleOAuthConfig(appDir), null);

    fs.writeFileSync(
      path.join(appDir, 'google-oauth.json'),
      JSON.stringify({ clientId: 'só-o-id' })
    );
    assert.equal(oauth.readBundledGoogleOAuthConfig(appDir), null);

    fs.writeFileSync(
      path.join(appDir, 'google-oauth.json'),
      JSON.stringify({ clientId: '  ', clientSecret: 'x' })
    );
    assert.equal(oauth.readBundledGoogleOAuthConfig(appDir), null);
  });

  it('lê clientId/clientSecret válidos', () => {
    const { appDir } = makeDirs();
    fs.writeFileSync(
      path.join(appDir, 'google-oauth.json'),
      JSON.stringify({ clientId: 'id-123', clientSecret: 'segredo-456' })
    );
    assert.deepEqual(oauth.readBundledGoogleOAuthConfig(appDir), {
      clientId: 'id-123',
      clientSecret: 'segredo-456',
    });
  });
});

describe('googleOAuthConfig: segredo de sessão por instalação', () => {
  it('cria uma vez e reutiliza nas aberturas seguintes', () => {
    const { userDataDir } = makeDirs();
    const first = oauth.loadOrCreateSessionSecret(userDataDir);
    assert.ok(first.length >= 32);
    const second = oauth.loadOrCreateSessionSecret(userDataDir);
    assert.equal(second, first);
    const onDisk = fs
      .readFileSync(path.join(userDataDir, oauth.SESSION_SECRET_FILE), 'utf8')
      .trim();
    assert.equal(onDisk, first);
  });

  it('arquivo curto/corrompido gera um segredo novo', () => {
    const { userDataDir } = makeDirs();
    fs.writeFileSync(path.join(userDataDir, oauth.SESSION_SECRET_FILE), 'curto');
    const secret = oauth.loadOrCreateSessionSecret(userDataDir);
    assert.ok(secret.length >= 32);
    assert.notEqual(secret, 'curto');
  });
});

describe('googleOAuthConfig: applyGoogleOAuthEnv', () => {
  it('sem credenciais não define nada e retorna false', () => {
    const { appDir, userDataDir } = makeDirs();
    const env: Record<string, string> = {};
    assert.equal(oauth.applyGoogleOAuthEnv({ appDir, userDataDir, env }), false);
    assert.deepEqual(env, {});
  });

  it('com credenciais embutidas define env, segredo de sessão e data dir', () => {
    const { appDir, userDataDir } = makeDirs();
    fs.writeFileSync(
      path.join(appDir, 'google-oauth.json'),
      JSON.stringify({ clientId: 'id-123', clientSecret: 'segredo-456' })
    );
    const env: Record<string, string> = {};
    assert.equal(oauth.applyGoogleOAuthEnv({ appDir, userDataDir, env }), true);
    assert.equal(env.GOOGLE_OAUTH_CLIENT_ID, 'id-123');
    assert.equal(env.GOOGLE_OAUTH_CLIENT_SECRET, 'segredo-456');
    assert.ok(env.GOOGLE_OAUTH_SESSION_SECRET.length >= 32);
    assert.notEqual(env.GOOGLE_OAUTH_SESSION_SECRET, 'segredo-456');
    assert.equal(env.LOCALDRIVE_DATA_DIR, userDataDir);

    // Segunda abertura: mesmo segredo de sessão (sessão salva continua abrindo).
    const env2: Record<string, string> = {};
    assert.equal(oauth.applyGoogleOAuthEnv({ appDir, userDataDir, env: env2 }), true);
    assert.equal(env2.GOOGLE_OAUTH_SESSION_SECRET, env.GOOGLE_OAUTH_SESSION_SECRET);
  });

  it('credenciais já no ambiente têm prioridade sobre as embutidas', () => {
    const { appDir, userDataDir } = makeDirs();
    fs.writeFileSync(
      path.join(appDir, 'google-oauth.json'),
      JSON.stringify({ clientId: 'id-embutido', clientSecret: 'segredo-embutido' })
    );
    const env: Record<string, string> = {
      GOOGLE_OAUTH_CLIENT_ID: 'id-do-ambiente',
      GOOGLE_OAUTH_CLIENT_SECRET: 'segredo-do-ambiente',
      GOOGLE_OAUTH_SESSION_SECRET: 'segredo-de-sessao-do-ambiente-123456',
    };
    assert.equal(oauth.applyGoogleOAuthEnv({ appDir, userDataDir, env }), true);
    assert.equal(env.GOOGLE_OAUTH_CLIENT_ID, 'id-do-ambiente');
    assert.equal(
      env.GOOGLE_OAUTH_SESSION_SECRET,
      'segredo-de-sessao-do-ambiente-123456'
    );
  });
});

describe('googleOAuthConfig: URL de início do login', () => {
  const appUrl = 'http://localhost:47821/';

  it('reconhece só o start do próprio app', () => {
    assert.equal(
      oauth.isGoogleDriveAuthStartUrl(
        'http://localhost:47821/api/gdrive/auth/start?popup=0',
        appUrl
      ),
      true
    );
    assert.equal(
      oauth.isGoogleDriveAuthStartUrl('http://localhost:47821/', appUrl),
      false
    );
    assert.equal(
      oauth.isGoogleDriveAuthStartUrl(
        'http://localhost:47822/api/gdrive/auth/start',
        appUrl
      ),
      false
    );
    assert.equal(
      oauth.isGoogleDriveAuthStartUrl(
        'https://accounts.google.com/o/oauth2/v2/auth',
        appUrl
      ),
      false
    );
    assert.equal(oauth.isGoogleDriveAuthStartUrl('não é url', appUrl), false);
    assert.equal(
      oauth.isGoogleDriveAuthStartUrl(
        'http://localhost:47821/api/gdrive/auth/start',
        null
      ),
      false
    );
  });
});
