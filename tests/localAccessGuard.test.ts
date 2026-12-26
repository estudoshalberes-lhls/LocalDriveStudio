import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Request, Response } from 'express';
import {
  isAllowedLocalHost,
  isLanFacingRoute,
  isLoopbackRequest,
  localHostOriginGuard,
  loopbackOnly,
} from '../server/localAccessGuard.ts';

function mockReq(opts: {
  path?: string;
  remoteAddress?: string;
  headers?: Record<string, string>;
}): Request {
  return {
    path: opts.path ?? '/api/convert',
    socket: { remoteAddress: opts.remoteAddress },
    headers: opts.headers ?? {},
  } as unknown as Request;
}

function run(mw: ReturnType<typeof loopbackOnly>, req: Request): number {
  let status = 200;
  let nexted = false;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response;
  mw(req, res, () => {
    nexted = true;
  });
  return nexted ? 200 : status;
}

describe('localAccessGuard (A1)', () => {
  it('loopbackOnly aceita o próprio computador e recusa a LAN', () => {
    const mw = loopbackOnly({});
    assert.equal(run(mw, mockReq({ remoteAddress: '127.0.0.1' })), 200);
    assert.equal(run(mw, mockReq({ remoteAddress: '::1' })), 200);
    assert.equal(run(mw, mockReq({ remoteAddress: '::ffff:127.0.0.1' })), 200);
    assert.equal(run(mw, mockReq({ remoteAddress: '192.168.1.50' })), 403);
    assert.equal(run(mw, mockReq({ remoteAddress: '8.8.8.8' })), 403);
    assert.equal(isLoopbackRequest(mockReq({ remoteAddress: '192.168.1.50' })), false);
  });

  it('LOCALDRIVE_ALLOW_LAN_CONVERT=1 reabre só para IP privado', () => {
    const mw = loopbackOnly({ LOCALDRIVE_ALLOW_LAN_CONVERT: '1' });
    assert.equal(run(mw, mockReq({ remoteAddress: '192.168.1.50' })), 200);
    assert.equal(run(mw, mockReq({ remoteAddress: '8.8.8.8' })), 403);
  });

  it('Host local passa; domínio público (DNS rebinding) não', () => {
    assert.equal(isAllowedLocalHost('localhost:47821', {}), true);
    assert.equal(isAllowedLocalHost('127.0.0.1:47821', {}), true);
    assert.equal(isAllowedLocalHost('192.168.1.10:47821', {}), true);
    assert.equal(isAllowedLocalHost('[::1]:47821', {}), true);
    assert.equal(isAllowedLocalHost('meu-pc.local:47821', {}), true);
    assert.equal(isAllowedLocalHost('evil.example.com', {}), false);
    assert.equal(isAllowedLocalHost('evil.example.com:47821', {}), false);
    assert.equal(
      isAllowedLocalHost('tunel.meudominio.com', { LOCALDRIVE_ALLOWED_HOSTS: 'tunel.meudominio.com' }),
      true
    );
  });

  it('guarda bloqueia rebinding e POST cross-site, libera mesma origem e rotas da LAN', () => {
    const mw = localHostOriginGuard({});
    // DNS rebinding: domínio público resolvendo para o PC
    assert.equal(
      run(mw, mockReq({ headers: { host: 'evil.example.com:47821' }, remoteAddress: '127.0.0.1' })),
      403
    );
    // Site qualquer fazendo POST para localhost
    assert.equal(
      run(
        mw,
        mockReq({
          headers: { host: 'localhost:47821', origin: 'https://evil.example.com' },
          remoteAddress: '127.0.0.1',
        })
      ),
      403
    );
    // App local, mesma origem
    assert.equal(
      run(
        mw,
        mockReq({
          headers: { host: 'localhost:47821', origin: 'http://localhost:47821' },
          remoteAddress: '127.0.0.1',
        })
      ),
      200
    );
    // Sem Origin (curl local, navegação direta)
    assert.equal(run(mw, mockReq({ headers: { host: 'localhost:47821' } })), 200);
    // Rotas de pareamento da LAN têm guardas próprias
    assert.equal(isLanFacingRoute('/api/remote/session'), true);
    assert.equal(
      run(
        mw,
        mockReq({
          path: '/api/remote/session',
          headers: { host: '192.168.1.10:47821', origin: 'http://192.168.1.10:47821' },
          remoteAddress: '192.168.1.50',
        })
      ),
      200
    );
    assert.equal(isLanFacingRoute('/api/convert'), false);
  });
});
