import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { registerWebHdRelay } from '../server/webHdRelay.ts';

/** Fresh relay per test: rooms/rate limits are per-instance state. */
async function startRelay(): Promise<{ base: string; close: () => Promise<void> }> {
  const app = express();
  // Simulate the app-wide JSON limit: the relay must enforce its own caps.
  app.use(express.json({ limit: '70mb' }));
  registerWebHdRelay(app);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

async function registerHost(base: string) {
  const res = await post(base, '/api/web-hd/host/register', {
    computerName: 'PC teste',
    shares: [{ id: 'sh1', name: 'HD', writable: true }],
  });
  assert.equal(res.status, 200);
  return res.json() as Promise<{
    hostId: string;
    hostSecret: string;
    pairCode: string;
    pairCodeExpiresAt: number;
  }>;
}

describe('webHd relay pairing', () => {
  it('consumes the pair code on first successful pairing and notifies the host', async () => {
    const { base, close } = await startRelay();
    try {
      const host = await registerHost(base);
      const pair = () => post(base, '/api/web-hd/client/pair', { pairCode: host.pairCode, clientName: 'Outro PC' });

      const first = await pair();
      assert.equal(first.status, 200);
      const paired = await first.json();
      assert.ok(paired.clientId && paired.clientToken);

      const second = await pair();
      assert.equal(second.status, 404, 'same code must not pair a second client');

      // Host is told the code was consumed so its UI can clear it.
      const poll = await fetch(`${base}/api/web-hd/host/poll`, {
        headers: { 'X-Host-Id': host.hostId, 'X-Host-Secret': host.hostSecret },
      });
      assert.equal(poll.status, 200);
      const { events } = await poll.json();
      assert.ok(
        events.some((e: { type: string }) => e.type === 'pair-code-consumed'),
        'host receives pair-code-consumed'
      );

      // A fresh code pairs again — and is itself single-use.
      const newCodeRes = await post(
        base,
        '/api/web-hd/host/new-code',
        {},
        { 'X-Host-Id': host.hostId, 'X-Host-Secret': host.hostSecret }
      );
      assert.equal(newCodeRes.status, 200);
      const { pairCode } = await newCodeRes.json();
      assert.equal((await post(base, '/api/web-hd/client/pair', { pairCode })).status, 200);
      assert.equal((await post(base, '/api/web-hd/client/pair', { pairCode })).status, 404);

      // Oversized RPC params are refused inside the relay despite the
      // 70 MB app-wide JSON limit.
      const rpc = await post(
        base,
        '/api/web-hd/client/rpc',
        { op: 'search', shareId: 'sh1', params: { q: 'x'.repeat(20_000) } },
        { 'X-Host-Id': paired.hostId, 'X-Client-Id': paired.clientId, 'X-Client-Token': paired.clientToken }
      );
      assert.equal(rpc.status, 413);
    } finally {
      await close();
    }
  });

  it('does not let a rotated X-Forwarded-For reset the pair rate limit without a trusted proxy', async () => {
    const savedTrust = process.env.LOCALDRIVE_TRUST_PROXY;
    const savedVercel = process.env.VERCEL;
    delete process.env.LOCALDRIVE_TRUST_PROXY;
    delete process.env.VERCEL;
    const { base, close } = await startRelay();
    try {
      // No room registered: every attempt fails and counts against the
      // socket IP, however the X-Forwarded-For header rotates.
      for (let i = 0; i < 15; i += 1) {
        const res = await post(
          base,
          '/api/web-hd/client/pair',
          { pairCode: '2222-2222' },
          { 'X-Forwarded-For': `203.0.113.${i + 1}` }
        );
        assert.equal(res.status, 404, `attempt ${i + 1}`);
      }
      const blocked = await post(
        base,
        '/api/web-hd/client/pair',
        { pairCode: '2222-2222' },
        { 'X-Forwarded-For': '203.0.113.250' }
      );
      assert.equal(blocked.status, 429);
    } finally {
      await close();
      if (savedTrust !== undefined) process.env.LOCALDRIVE_TRUST_PROXY = savedTrust;
      if (savedVercel !== undefined) process.env.VERCEL = savedVercel;
    }
  });

  it('caps rooms per creator IP and pending RPCs per client', async () => {
    const { base, close } = await startRelay();
    try {
      // Oversized control body refused before any room is created.
      const huge = await post(base, '/api/web-hd/host/register', {
        computerName: 'x'.repeat(100_000),
        shares: [],
      });
      assert.equal(huge.status, 413);

      const hosts = [];
      for (let i = 0; i < 5; i += 1) hosts.push(await registerHost(base));
      const sixth = await post(base, '/api/web-hd/host/register', { computerName: 'extra', shares: [] });
      assert.equal(sixth.status, 429, '6th room from same IP refused');

      // Pending RPC cap: host never replies, so requests stay pending.
      const host = hosts[0];
      const paired = await (
        await post(base, '/api/web-hd/client/pair', { pairCode: host.pairCode })
      ).json();
      const clientHeaders = {
        'X-Host-Id': paired.hostId,
        'X-Client-Id': paired.clientId,
        'X-Client-Token': paired.clientToken,
      };
      const controllers: AbortController[] = [];
      const pending: Array<Promise<unknown>> = [];
      for (let i = 0; i < 16; i += 1) {
        const ctrl = new AbortController();
        controllers.push(ctrl);
        pending.push(
          fetch(`${base}/api/web-hd/client/rpc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...clientHeaders },
            body: JSON.stringify({ op: 'list', shareId: 'sh1', params: { path: '' } }),
            signal: ctrl.signal,
          }).catch(() => null)
        );
      }
      // Let the 16 requests reach the relay and register as pending.
      await new Promise((r) => setTimeout(r, 300));
      const overflow = await post(
        base,
        '/api/web-hd/client/rpc',
        { op: 'list', shareId: 'sh1', params: { path: '' } },
        clientHeaders
      );
      assert.equal(overflow.status, 429, '17th pending RPC for the same client refused');
      for (const ctrl of controllers) ctrl.abort();
      await Promise.allSettled(pending);
    } finally {
      await close();
    }
  });
});
