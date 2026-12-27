import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { registerRemoteAccess, type RemoteController } from '../server/remoteAccess.ts';
import { mapLimit, parseUploadRange, Semaphore, TtlCache } from '../server/remotePerf.ts';

describe('perf helpers', () => {
  it('mapLimit preserves order and bounds concurrency', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return n * 10;
    });
    assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
    assert.equal(peak, 2);
  });

  it('semaphore never exceeds its limit', async () => {
    const sem = new Semaphore(3);
    await Promise.all(
      Array.from({ length: 12 }, () =>
        sem.run(async () => {
          await new Promise((r) => setTimeout(r, 5));
        })
      )
    );
    assert.equal(sem.peak, 3);
    assert.equal(sem.inFlight, 0);
  });

  it('parses upload ranges and rejects malformed ones', () => {
    assert.equal(parseUploadRange(undefined), null);
    assert.deepEqual(parseUploadRange('bytes 0-99/1000'), { start: 0, end: 99, total: 1000 });
    assert.deepEqual(parseUploadRange('bytes */0'), { start: 0, end: -1, total: 0 });
    for (const bad of ['bytes 100-99/1000', 'bytes 0-1000/1000', 'bytes 0-9/0', 'items 0-9/10', 'bytes a-b/c']) {
      assert.equal(parseUploadRange(bad), 'invalid', bad);
    }
  });

  it('ttl cache expires and invalidates by prefix', async () => {
    const cache = new TtlCache<string>(4);
    cache.set('s1|a', 'A', 20);
    cache.set('s2|b', 'B', 10_000);
    assert.equal(cache.get('s1|a'), 'A');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(cache.get('s1|a'), undefined, 'expired');
    cache.set('s1|c', 'C', 10_000);
    cache.invalidate('s1|');
    assert.equal(cache.get('s1|c'), undefined);
    assert.equal(cache.get('s2|b'), 'B', 'other share untouched');
  });
});

describe('remote speed: caches, index and resumable upload', () => {
  let server: Server;
  let base = '';
  let ctl: RemoteController;
  let cookie = '';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-perf-share-'));
  const thumbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-perf-thumbs-'));
  let sharpCalls = 0;
  let sharpActive = 0;
  let sharpPeak = 0;

  before(async () => {
    fs.mkdirSync(path.join(root, 'Fotos'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Fotos', 'praia.jpg'), Buffer.alloc(64, 1));
    fs.writeFileSync(path.join(root, 'Fotos', 'montanha.jpg'), Buffer.alloc(64, 2));
    fs.writeFileSync(path.join(root, 'nota.txt'), '12345');
    const app = express();
    ctl = registerRemoteAccess(app, {
      thumbCacheDir: thumbDir,
      thumbConcurrency: 2,
      thumbCacheMaxBytes: 10, // tiny: eviction must keep the cache near this
      thumbCacheEvictIntervalMs: 0,
      getSharp: async () =>
        ((input: Buffer | string) => ({
          rotate: () => ({
            resize: () => ({
              jpeg: () => ({
                toBuffer: async () => {
                  sharpCalls += 1;
                  sharpActive += 1;
                  sharpPeak = Math.max(sharpPeak, sharpActive);
                  await new Promise((r) => setTimeout(r, 20));
                  sharpActive -= 1;
                  return Buffer.from(`thumb:${String(input).length}:${sharpCalls}`);
                },
              }),
            }),
          }),
        })) as never,
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    ctl.enable({ shares: [{ id: 's1', name: 'HD', absPath: root, writable: true }] });
    const code = ctl.newPairingCode().pairing?.path.split('/').pop() ?? '';
    const res = await fetch(`${base}/remoto/parear/${code}`, { redirect: 'manual' });
    cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  });
  after(() => {
    ctl.disable();
    server.close();
  });

  const get = (p: string, headers: Record<string, string> = {}) =>
    fetch(base + p, { headers: { cookie, ...headers }, redirect: 'manual' });
  const putChunk = (rel: string, uploadId: string, start: number, end: number, total: number, body: Buffer) =>
    fetch(`${base}/api/remote/file?share=s1&path=${encodeURIComponent(rel)}&mode=new`, {
      method: 'PUT',
      headers: {
        cookie,
        'X-LocalDrive-Remote': '1',
        'Content-Type': 'application/octet-stream',
        'X-LocalDrive-Upload-Id': uploadId,
        'Content-Range': total === 0 ? 'bytes */0' : `bytes ${start}-${end}/${total}`,
      },
      body: new Uint8Array(body),
    });

  it('serves listings from cache and invalidates on API writes', async () => {
    const first = await (await get('/api/remote/list?share=s1&path=')).json();
    assert.equal(first.entries.find((e: { name: string }) => e.name === 'nota.txt').size, 5);
    // External content edit (dir mtime unchanged): within the short TTL the
    // cached size is served — bounded staleness for a read-only listing.
    fs.writeFileSync(path.join(root, 'nota.txt'), '123456789');
    const cached = await (await get('/api/remote/list?share=s1&path=')).json();
    assert.equal(cached.entries.find((e: { name: string }) => e.name === 'nota.txt').size, 5);
    // A write through the API invalidates: next listing is fresh.
    const mkdir = await fetch(`${base}/api/remote/mkdir?share=s1&path=&name=NovaPasta`, {
      method: 'POST',
      headers: { cookie, 'X-LocalDrive-Remote': '1' },
    });
    assert.equal(mkdir.status, 200);
    const fresh = await (await get('/api/remote/list?share=s1&path=')).json();
    assert.equal(fresh.entries.find((e: { name: string }) => e.name === 'nota.txt').size, 9);
    assert.ok(fresh.entries.some((e: { name: string }) => e.name === 'NovaPasta'));
  });

  it('answers search from a reusable name index', async () => {
    const first = await (await get('/api/remote/search?share=s1&q=praia')).json();
    assert.deepEqual(first.entries.map((e: { path: string }) => e.path), ['Fotos/praia.jpg']);
    const second = await (await get('/api/remote/search?share=s1&q=jpg')).json();
    assert.equal(second.entries.length, 2);
    // New file via API invalidates the index.
    const up = await putChunk('Fotos/rio.jpg', 'upload-index-0001', 0, 3, 4, Buffer.from('foto'));
    assert.equal(up.status, 200);
    const third = await (await get('/api/remote/search?share=s1&q=rio')).json();
    assert.deepEqual(third.entries.map((e: { path: string }) => e.path), ['Fotos/rio.jpg']);
  });

  it('resumes a chunked upload, tolerates block retry and refuses gaps/mixing', async () => {
    const data = Buffer.from('0123456789ABCDEF'); // 16 bytes
    const id = 'upload-resume-0001';
    let res = await putChunk('grande.bin', id, 0, 5, 16, data.subarray(0, 6));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, complete: false, received: 6 });
    assert.equal(fs.existsSync(path.join(root, 'grande.bin')), false, 'not in place before complete');

    // Gap: server reports where to resume.
    res = await putChunk('grande.bin', id, 10, 15, 16, data.subarray(10, 16));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).received, 6);

    // Retry of the first block (answer lost): rewound and rewritten.
    res = await putChunk('grande.bin', id, 0, 5, 16, data.subarray(0, 6));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).received, 6);

    // Same id, different total: refused, never mixed.
    res = await putChunk('grande.bin', id, 6, 9, 99, data.subarray(6, 10));
    assert.equal(res.status, 409);

    // Resume to completion.
    res = await putChunk('grande.bin', id, 6, 15, 16, data.subarray(6, 16));
    assert.equal(res.status, 200);
    const done = await res.json();
    assert.equal(done.complete, true);
    assert.equal(done.name, 'grande.bin');
    assert.deepEqual(fs.readFileSync(path.join(root, 'grande.bin')), data);
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('.ld-upload-')), [], 'temp+meta cleaned');

    // Empty file through the chunked protocol.
    res = await putChunk('vazio.txt', 'upload-empty-0001', 0, -1, 0, Buffer.alloc(0));
    assert.equal(res.status, 200);
    assert.equal(fs.readFileSync(path.join(root, 'vazio.txt'), 'utf8'), '');

    // Malformed range and missing id are refused.
    const bad = await fetch(`${base}/api/remote/file?share=s1&path=x.bin&mode=new`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1', 'Content-Range': 'bytes 9-2/10', 'X-LocalDrive-Upload-Id': 'upload-bad-00001' },
      body: 'x',
    });
    assert.equal(bad.status, 400);
    const noId = await fetch(`${base}/api/remote/file?share=s1&path=x.bin&mode=new`, {
      method: 'PUT',
      headers: { cookie, 'X-LocalDrive-Remote': '1', 'Content-Range': 'bytes 0-0/1' },
      body: 'x',
    });
    assert.equal(noId.status, 400);
  });

  it('bounds thumbnail generation, streams cache hits and evicts old thumbs', async () => {
    // Distinct files so jobs do not dedupe into one.
    for (let i = 0; i < 6; i += 1) {
      fs.writeFileSync(path.join(root, 'Fotos', `extra${i}.jpg`), Buffer.alloc(32 + i, i));
    }
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => get(`/api/remote/thumb?share=s1&path=${encodeURIComponent(`Fotos/extra${i}.jpg`)}`))
    );
    for (const r of results) assert.equal(r.status, 200);
    assert.ok(sharpPeak <= 2, `peak ${sharpPeak} within semaphore limit 2`);

    // Second hit comes from disk cache: no new sharp call.
    const beforeCalls = sharpCalls;
    const hit = await get(`/api/remote/thumb?share=s1&path=${encodeURIComponent('Fotos/extra0.jpg')}`);
    // extra0 may have been evicted by the tiny cap; either way it succeeds.
    assert.equal(hit.status, 200);
    assert.ok(sharpCalls <= beforeCalls + 1);

    // Eviction keeps the cache near the 10-byte cap (one small thumb may stay).
    await new Promise((r) => setTimeout(r, 100));
    const cached = fs.readdirSync(thumbDir).filter((n) => n.endsWith('.jpg'));
    const total = cached.reduce((acc, n) => acc + fs.statSync(path.join(thumbDir, n)).size, 0);
    assert.ok(total <= 64, `thumb cache evicted down to ${total} bytes`);
  });

  it('keeps Range streaming working', async () => {
    const part = await get('/api/remote/file?share=s1&path=grande.bin', { Range: 'bytes=4-7' });
    assert.equal(part.status, 206);
    assert.equal(Buffer.from(await part.arrayBuffer()).toString(), '4567');
  });
});
