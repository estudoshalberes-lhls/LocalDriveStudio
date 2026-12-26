import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFileSlotWeight,
  createTransferProgressTracker,
  DirectoryNameReservation,
  DIRECT_WRITE_THRESHOLD_BYTES,
  IncompleteTransferError,
  runAdaptiveTransferPool,
  runConcurrentPool,
  STREAM_CHUNK_BYTES,
  writeBlobFast,
} from '../src/services/transferEngine';

describe('transferEngine (high-speed I/O & adaptive concurrency)', () => {
  it('writes small/medium blobs (<= 16 MB) in a single direct IPC call', async () => {
    const payload = new Uint8Array(64 * 1024);
    payload.fill(42);
    const blob = new Blob([payload]);
    let writeCalls = 0;
    let totalWritten = 0;
    let deltaSum = 0;

    const mockWritable = {
      async write(chunk: Blob | Uint8Array | ArrayBuffer) {
        writeCalls += 1;
        if (chunk instanceof Blob) {
          totalWritten += chunk.size;
        } else if (chunk instanceof Uint8Array) {
          totalWritten += chunk.byteLength;
        } else if (chunk instanceof ArrayBuffer) {
          totalWritten += chunk.byteLength;
        }
      },
      async close() {},
      async abort() {},
    } as unknown as FileSystemWritableFileStream;

    await writeBlobFast(blob, mockWritable, (d) => {
      deltaSum += d;
    });

    assert.equal(writeCalls, 1);
    assert.equal(totalWritten, payload.byteLength);
    assert.equal(deltaSum, payload.byteLength);
  });

  it('streams large blobs (> 16 MB) without losing a single byte and honors AbortSignal', async () => {
    const bigSize = DIRECT_WRITE_THRESHOLD_BYTES + 256 * 1024;
    const chunkA = new Uint8Array(bigSize);
    const blob = new Blob([chunkA]);
    let writtenBytes = 0;
    let deltaSum = 0;

    const mockWritable = {
      async write(chunk: Blob | Uint8Array | ArrayBuffer) {
        if (chunk instanceof Uint8Array) writtenBytes += chunk.byteLength;
        else if (chunk instanceof ArrayBuffer) writtenBytes += chunk.byteLength;
        else if (chunk instanceof Blob) writtenBytes += chunk.size;
      },
      async close() {},
      async abort() {},
    } as unknown as FileSystemWritableFileStream;

    await writeBlobFast(blob, mockWritable, (d) => {
      deltaSum += d;
    });

    assert.equal(writtenBytes, bigSize);
    assert.equal(deltaSum, bigSize);

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => writeBlobFast(blob, mockWritable, undefined, ac.signal),
      (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
    );
  });

  it('runs small files in parallel up to 6 slots while serializing huge >64 MB files', async () => {
    const smallItems = Array.from({ length: 12 }, (_, i) => ({
      id: i,
      size: 200 * 1024, // 200 KB -> weight 1
    }));
    let activeSmall = 0;
    let peakSmall = 0;
    await runAdaptiveTransferPool(
      smallItems,
      (x) => x.size,
      async () => {
        activeSmall += 1;
        peakSmall = Math.max(peakSmall, activeSmall);
        await new Promise((r) => setTimeout(r, 12));
        activeSmall -= 1;
      },
      { maxSlots: 6 }
    );
    assert.equal(peakSmall, 6);

    const hugeItems = Array.from({ length: 3 }, (_, i) => ({
      id: i,
      size: 120 * 1024 * 1024, // 120 MB -> weight 6 (serial)
    }));
    let activeHuge = 0;
    let peakHuge = 0;
    await runAdaptiveTransferPool(
      hugeItems,
      (x) => x.size,
      async () => {
        activeHuge += 1;
        peakHuge = Math.max(peakHuge, activeHuge);
        await new Promise((r) => setTimeout(r, 8));
        activeHuge -= 1;
      },
      { maxSlots: 6 }
    );
    assert.equal(peakHuge, 1);
    assert.equal(computeFileSlotWeight(1024, 6), 1);
    assert.equal(computeFileSlotWeight(20 * 1024 * 1024, 6), 3);
    assert.equal(computeFileSlotWeight(200 * 1024 * 1024, 6), 6);
  });

  it('reserves unique names case-insensitively with zero collisions across parallel imports', () => {
    const res = new DirectoryNameReservation(['Foto.JPG', 'relatorio.pdf']);
    assert.equal(res.has('foto.jpg'), true);
    assert.equal(res.reserveUnique('foto.jpg', 'file'), 'foto (cópia).jpg');
    assert.equal(res.reserveUnique('FOTO.jpg', 'file'), 'FOTO (cópia 2).jpg');
    assert.equal(res.reserveUnique('novo.txt', 'file'), 'novo.txt');
    assert.equal(res.reserveUnique('novo.txt', 'file'), 'novo (cópia).txt');
  });

  it('throttles progress updates and tracks rolling bytes + continuous concurrent pool', async () => {
    const snapshots: number[] = [];
    const tracker = createTransferProgressTracker(
      3,
      3000,
      (snap) => snapshots.push(snap.bytesTransferred),
      5000 // large throttle so intermediate byte deltas coalesce
    );
    tracker.addBytes(500, 'a.bin');
    tracker.addBytes(500, 'a.bin');
    tracker.completeItem('a.bin'); // item 1 always emits
    tracker.addBytes(1000, 'b.bin');
    tracker.completeItem('b.bin');
    tracker.addBytes(1000, 'c.bin');
    tracker.completeItem('c.bin'); // final item always emits

    assert.equal(tracker.bytesTransferred, 3000);
    assert.equal(tracker.completedItems, 3);
    assert.equal(snapshots[snapshots.length - 1], 3000);
    assert.ok(snapshots.length <= 4);

    const out = await runConcurrentPool([1, 2, 3, 4], 2, async (n) => n * 10);
    assert.deepEqual(
      out.map((r) => (r.status === 'fulfilled' ? r.value : -1)),
      [10, 20, 30, 40]
    );
  });

  it('uses 8 MB double-buffered pipelined chunks for >16 MB files (drastically fewer IPCs than 64 KB streams)', async () => {
    const bigSize = DIRECT_WRITE_THRESHOLD_BYTES + 256 * 1024;
    const blob = new Blob([new Uint8Array(bigSize)]);
    let writeCalls = 0;
    let totalWritten = 0;

    const mockWritable = {
      async write(chunk: ArrayBuffer | Uint8Array) {
        writeCalls += 1;
        totalWritten += chunk.byteLength;
      },
      async close() {},
      async abort() {},
    } as unknown as FileSystemWritableFileStream;

    const written = await writeBlobFast(blob, mockWritable);
    assert.equal(written, bigSize);
    assert.equal(totalWritten, bigSize);
    assert.equal(writeCalls, Math.ceil(bigSize / STREAM_CHUNK_BYTES));
  });

  it('rejects with IncompleteTransferError instead of writing 0 bytes when a source File reads empty', async () => {
    const brokenSmallRar = {
      size: 1024,
      async arrayBuffer() {
        return new ArrayBuffer(0);
      },
      slice() {
        return {
          async arrayBuffer() {
            return new ArrayBuffer(0);
          },
        };
      },
    } as unknown as Blob;

    let writeCalls = 0;
    const mockWritable = {
      async write() {
        writeCalls += 1;
      },
      async close() {},
      async abort() {},
    } as unknown as FileSystemWritableFileStream;

    await assert.rejects(
      () => writeBlobFast(brokenSmallRar, mockWritable),
      (err: unknown) =>
        err instanceof IncompleteTransferError &&
        err.expectedBytes === 1024 &&
        err.actualBytes === 0
    );
    assert.equal(writeCalls, 0);

    const brokenLargeRar = {
      size: DIRECT_WRITE_THRESHOLD_BYTES + 1024,
      slice() {
        return {
          async arrayBuffer() {
            return new ArrayBuffer(0);
          },
        };
      },
    } as unknown as Blob;

    await assert.rejects(
      () => writeBlobFast(brokenLargeRar, mockWritable),
      (err: unknown) =>
        err instanceof IncompleteTransferError && err.actualBytes === 0
    );
  });

  it('computes etaSeconds and averageSpeedBps in createTransferProgressTracker', () => {
    const etas: Array<number | null> = [];
    const tracker = createTransferProgressTracker(
      2,
      10_000,
      (snap) => etas.push(snap.etaSeconds),
      0
    );
    tracker.addBytes(2_500, 'pacote.rar');
    assert.ok(etas.length >= 1);
    assert.ok(typeof etas[0] === 'number' && etas[0]! > 0);

    tracker.addBytes(7_500, 'pacote.rar');
    tracker.completeItem('pacote.rar');
    tracker.completeItem('pacote.rar');
    assert.equal(etas[etas.length - 1], 0);
    assert.ok(tracker.averageSpeedBps > 0);
  });
});
