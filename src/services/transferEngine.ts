import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

/**
 * High-throughput file transfer & concurrency engine.
 *
 * Key optimizations over naive sequential 512 KB chunk loops & Chromium 64 KB Blob.stream() IPC storms:
 *  1. Direct single-IPC write for files <= 16 MB (eliminates ReadableStream & slicing overhead).
 *  2. Double-buffered 8 MB pipelined slice().arrayBuffer() -> writable.write() for > 16 MB:
 *     prefetches chunk N+1 in parallel while disk flushes chunk N, cutting JS<->Mojo IPC round-trips
 *     by 128x compared to 64 KB streams while capping peak memory at ~16 MB per stream.
 *  3. Strict post-read byte integrity verification (throws IncompleteTransferError instead of
 *     silently committing 0-byte or truncated files such as stale .rar drops).
 *  4. Adaptive weighted concurrency pool: runs up to 6 small/medium files concurrently to saturate
 *     SSD/NVMe queue depth during `.crswap` open/close, throttling to 2 for 8–64 MB files and
 *     1 dedicated stream for > 64 MB files to avoid write-cache thrashing or RAM spikes.
 *  5. In-memory case-insensitive DirectoryNameReservation to eliminate per-file `NotFoundError` IPC storms.
 *  6. Sliding-window (3s) rolling speed + ETA estimator with 80ms UI progress throttling.
 */

export const DIRECT_WRITE_THRESHOLD_BYTES = 16 * 1024 * 1024; // 16 MB single-shot IPC write
export const STREAM_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB double-buffered pipelined chunks (128x fewer IPCs than 64 KB)
export const FALLBACK_STREAM_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB fallback chunks on retry
export const SMALL_FILE_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB
export const HUGE_FILE_THRESHOLD_BYTES = 64 * 1024 * 1024; // 64 MB

export class IncompleteTransferError extends Error {
  readonly expectedBytes: number;
  readonly actualBytes: number;

  constructor(expectedBytes: number, actualBytes: number, detail?: string) {
    super(
      detail ??
        (actualBytes === 0
          ? `Leitura vazia (0 bytes de ${expectedBytes} esperados). O arquivo pode estar bloqueado ou inacessível no sistema.`
          : `Transferência incompleta (${actualBytes} de ${expectedBytes} bytes gravados).`)
    );
    this.name = 'IncompleteTransferError';
    this.expectedBytes = expectedBytes;
    this.actualBytes = actualBytes;
  }
}

export interface TransferProgressSnapshot {
  bytesTransferred: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  completedItems: number;
  totalItems: number;
  currentItemName: string;
}

/**
 * Cooperative pause/resume gate for active file transfers.
 * Workers check `waitIfPaused(signal)` between chunks or items without losing progress
 * and immediately wake with AbortError if cancelled while paused.
 */
export class TransferPauseController {
  private paused = false;
  private waiters: Array<() => void> = [];
  private readonly listeners = new Set<(paused: boolean) => void>();

  get isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    for (const cb of this.listeners) cb(true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    const pending = this.waiters.splice(0, this.waiters.length);
    for (const resolve of pending) resolve();
    for (const cb of this.listeners) cb(false);
  }

  toggle(): boolean {
    if (this.paused) this.resume();
    else this.pause();
    return this.paused;
  }

  subscribe(listener: (paused: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async waitIfPaused(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    if (!this.paused) return;

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.waiters.indexOf(onResume);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
      };
      const onResume = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      if (signal?.aborted) {
        reject(new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(onResume);
    });
  }
}

export interface TransferIntegrityResult {
  ok: boolean;
  mode: 'full-sha256' | 'sample-sha256' | 'size-only';
  hashHex?: string;
  reason?: string;
}

const SAMPLE_VERIFY_WINDOW_BYTES = 64 * 1024;

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function computeSampledBlobDigest(blob: Blob): Promise<string> {
  const size = blob.size;
  const win = SAMPLE_VERIFY_WINDOW_BYTES;
  const midStart = Math.max(0, Math.floor(size / 2) - Math.floor(win / 2));
  const tailStart = Math.max(0, size - win);
  const [headBuf, midBuf, tailBuf] = await Promise.all([
    blob.slice(0, Math.min(size, win)).arrayBuffer(),
    blob.slice(midStart, Math.min(size, midStart + win)).arrayBuffer(),
    blob.slice(tailStart, size).arrayBuffer(),
  ]);
  const combined = new Uint8Array(
    headBuf.byteLength + midBuf.byteLength + tailBuf.byteLength + 8
  );
  let offset = 0;
  combined.set(new Uint8Array(headBuf), offset);
  offset += headBuf.byteLength;
  combined.set(new Uint8Array(midBuf), offset);
  offset += midBuf.byteLength;
  combined.set(new Uint8Array(tailBuf), offset);
  offset += tailBuf.byteLength;
  const view = new DataView(combined.buffer);
  view.setFloat64(offset, size, true);
  return sha256Hex(combined.buffer);
}

/**
 * Fast post-copy integrity check:
 * - Verifies exact byte size match.
 * - <= 16 MB: full SHA-256 digest comparison.
 * - > 16 MB: 3-point 64 KB head+middle+tail SHA-256 comparison (instant even for multi-GB files).
 */
export async function verifyTransferredFileIntegrity(
  source: Blob,
  target: Blob
): Promise<TransferIntegrityResult> {
  if (source.size !== target.size) {
    return {
      ok: false,
      mode: 'size-only',
      reason: `Tamanho divergente após gravação (${target.size} de ${source.size} bytes).`,
    };
  }
  if (source.size === 0) {
    return { ok: true, mode: 'size-only' };
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return { ok: true, mode: 'size-only' };
  }

  if (source.size <= DIRECT_WRITE_THRESHOLD_BYTES) {
    const [srcBuf, dstBuf] = await Promise.all([
      source.arrayBuffer(),
      target.arrayBuffer(),
    ]);
    const [srcHash, dstHash] = await Promise.all([
      sha256Hex(srcBuf),
      sha256Hex(dstBuf),
    ]);
    if (srcHash !== dstHash) {
      return {
        ok: false,
        mode: 'full-sha256',
        reason: 'Checksum SHA-256 divergente entre origem e destino.',
      };
    }
    return { ok: true, mode: 'full-sha256', hashHex: dstHash };
  }

  const [srcHash, dstHash] = await Promise.all([
    computeSampledBlobDigest(source),
    computeSampledBlobDigest(target),
  ]);
  if (srcHash !== dstHash) {
    return {
      ok: false,
      mode: 'sample-sha256',
      reason: 'Verificação rápida SHA-256 (início/meio/fim) divergiu no destino.',
    };
  }
  return { ok: true, mode: 'sample-sha256', hashHex: dstHash };
}

/**
 * High-speed Blob/File writer into a FileSystemWritableFileStream.
 * - `<= 16 MB`: single-shot ArrayBuffer read + single IPC write.
 * - `> 16 MB`: double-buffered 8 MB pipelined read-ahead overlapped with disk writes
 *   (4 MB chunks when `forceSlicedChunks` is set on retry).
 * Verifies exact byte count written against `source.size` to prevent silent 0-byte or truncated files.
 */
export async function writeBlobFast(
  source: Blob,
  writable: FileSystemWritableFileStream,
  onBytesDelta?: (delta: number) => void,
  signal?: AbortSignal,
  forceSlicedChunks = false,
  pauseController?: TransferPauseController
): Promise<number> {
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }
  if (pauseController?.isPaused) {
    await pauseController.waitIfPaused(signal);
  }

  const expectedSize = source.size;

  // Fast-path 1: Empty file
  if (expectedSize === 0) {
    return 0;
  }

  // Fast-path 2: Small & medium files (<= 16 MB) — read into ArrayBuffer and write in a single IPC call.
  // Writing an ArrayBuffer (instead of passing a live File reference into writable.write) avoids
  // Chromium InvalidStateError checks when file mtime/cache drifts during .crswap commit on Windows.
  if (!forceSlicedChunks && expectedSize <= DIRECT_WRITE_THRESHOLD_BYTES) {
    const buffer = await source.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    if (pauseController?.isPaused) {
      await pauseController.waitIfPaused(signal);
    }
    if (buffer.byteLength !== expectedSize) {
      throw new IncompleteTransferError(expectedSize, buffer.byteLength);
    }
    await writable.write(buffer);
    onBytesDelta?.(buffer.byteLength);
    return buffer.byteLength;
  }

  // Fast-path 3: Large files (> 16 MB) — double-buffered pipelined chunks (read N+1 while writing N).
  // Uses 8 MB chunks (or 4 MB on retry), avoiding Chromium's 64 KB ReadableStream Mojo IPC bottleneck
  // while keeping peak memory bounded (~16 MB per active stream) and enforcing strict byte integrity.
  const chunkSize = forceSlicedChunks
    ? FALLBACK_STREAM_CHUNK_BYTES
    : STREAM_CHUNK_BYTES;

  let offset = 0;
  let totalWritten = 0;

  const readChunkAt = (start: number): Promise<ArrayBuffer> => {
    const end = Math.min(start + chunkSize, expectedSize);
    return source.slice(start, end).arrayBuffer();
  };

  let pendingRead: Promise<ArrayBuffer> | null = readChunkAt(0);

  try {
    while (pendingRead !== null) {
      if (pauseController?.isPaused) {
        await pauseController.waitIfPaused(signal);
      }
      if (signal?.aborted) {
        pendingRead.catch(() => {});
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }

      const chunkExpected = Math.min(chunkSize, expectedSize - offset);
      const currentRead = pendingRead;
      const nextOffset = offset + chunkExpected;
      // Kick off prefetch for chunk N+1 immediately while awaiting chunk N
      pendingRead = nextOffset < expectedSize ? readChunkAt(nextOffset) : null;

      const buffer = await currentRead;

      if (signal?.aborted) {
        if (pendingRead) pendingRead.catch(() => {});
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }

      if (buffer.byteLength === 0) {
        if (pendingRead) pendingRead.catch(() => {});
        throw new IncompleteTransferError(expectedSize, totalWritten);
      }

      await writable.write(buffer);
      totalWritten += buffer.byteLength;
      offset = nextOffset;
      onBytesDelta?.(buffer.byteLength);
    }
  } catch (err) {
    if (pendingRead) pendingRead.catch(() => {});
    throw err;
  }

  if (totalWritten !== expectedSize) {
    throw new IncompleteTransferError(expectedSize, totalWritten);
  }

  return totalWritten;
}

/**
 * Continuous fixed-concurrency worker pool (zero batch-boundary stalls).
 * Stops launching new items immediately when `signal` aborts.
 */
export async function runConcurrentPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  if (items.length === 0) return results;

  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;

  const runner = async () => {
    while (true) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      try {
        const value = await worker(items[idx], idx);
        results[idx] = { status: 'fulfilled', value };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runner()));
  return results;
}

/**
 * Computes how many concurrency "slots" a file of a given byte size should consume
 * out of a 6-slot budget:
 *  - <= 8 MB:  1 slot  (up to 6 files concurrently — maximizes SSD/NVMe IOPS)
 *  - 8–64 MB:  3 slots (up to 2 files concurrently)
 *  - > 64 MB:  6 slots (1 dedicated sequential stream — maximizes throughput, minimizes RAM)
 */
export function computeFileSlotWeight(bytes: number, maxSlots = 6): number {
  if (bytes > HUGE_FILE_THRESHOLD_BYTES) return maxSlots;
  if (bytes > SMALL_FILE_THRESHOLD_BYTES) return Math.max(1, Math.ceil(maxSlots / 2));
  return 1;
}

/**
 * Adaptive weighted concurrency scheduler for mixed small + huge file transfers.
 * Guarantees at least 1 item runs at all times, while allowing up to `maxSlots`
 * small files to execute in parallel without letting multiple multi-GB files thrash the disk.
 */
let oneFileAtATime = false;

/**
 * Spinning disks and pen drives copy much faster one file at a time: parallel
 * writes make the head jump and interleave on the single write queue.
 */
export function setOneFileAtATime(on: boolean): void {
  oneFileAtATime = on;
}

export async function runAdaptiveTransferPool<T>(
  items: readonly T[],
  getItemBytes: (item: T) => number,
  worker: (item: T, index: number) => Promise<void>,
  options?: {
    maxSlots?: number;
    signal?: AbortSignal;
    pauseController?: TransferPauseController;
  }
): Promise<{ aborted: boolean }> {
  if (items.length === 0) return { aborted: false };
  const maxSlots = oneFileAtATime ? 1 : Math.max(1, options?.maxSlots ?? 6);
  const signal = options?.signal;
  const pauseController = options?.pauseController;

  let nextIdx = 0;
  let activeSlots = 0;
  let activeCount = 0;
  let aborted = false;

  return await new Promise<{ aborted: boolean }>((resolve, reject) => {
    let settled = false;
    let unsubscribePause: (() => void) | null = null;

    const cleanup = () => {
      if (unsubscribePause) {
        unsubscribePause();
        unsubscribePause = null;
      }
    };

    const finishIfDone = () => {
      if (settled) return;
      if (activeCount === 0 && (aborted || nextIdx >= items.length)) {
        settled = true;
        cleanup();
        resolve({ aborted });
      }
    };

    const schedule = () => {
      if (settled) return;
      if (signal?.aborted) {
        aborted = true;
        finishIfDone();
        return;
      }
      if (pauseController?.isPaused) {
        return;
      }

      while (nextIdx < items.length) {
        if (pauseController?.isPaused) break;
        const item = items[nextIdx];
        const weight = computeFileSlotWeight(getItemBytes(item), maxSlots);
        // Always allow at least 1 task if nothing is running; otherwise respect slot budget
        if (activeCount > 0 && activeSlots + weight > maxSlots) {
          break;
        }
        const idx = nextIdx;
        nextIdx += 1;
        activeSlots += weight;
        activeCount += 1;

        void Promise.resolve()
          .then(() => worker(item, idx))
          .catch((err) => {
            if (err instanceof DOMException && err.name === 'AbortError') {
              aborted = true;
            } else if (!settled) {
              settled = true;
              cleanup();
              reject(err);
            }
          })
          .finally(() => {
            activeSlots -= weight;
            activeCount -= 1;
            if (signal?.aborted) aborted = true;
            schedule();
            finishIfDone();
          });
      }

      finishIfDone();
    };

    if (pauseController) {
      unsubscribePause = pauseController.subscribe((paused) => {
        if (!paused) schedule();
      });
    }
    const onAbort = () => {
      aborted = true;
      finishIfDone();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    schedule();
  });
}

/**
 * In-memory case-insensitive directory name reservation table.
 * Scans a directory ONCE, then resolves unique copy names synchronously across
 * concurrent workers with zero `NotFoundError` IPC round-trips and zero race conditions.
 */
export class DirectoryNameReservation {
  private readonly takenLower = new Set<string>();

  constructor(existingNames?: Iterable<string>) {
    if (existingNames) {
      for (const name of existingNames) {
        this.takenLower.add(name.toLowerCase());
      }
    }
  }

  static async fromDirectory(
    dirHandle: ExtendedFileSystemDirectoryHandle
  ): Promise<DirectoryNameReservation> {
    const names: string[] = [];
    try {
      for await (const handle of dirHandle.values()) {
        names.push(handle.name);
      }
    } catch {
      // If directory listing fails, fall back to empty reservation set
    }
    return new DirectoryNameReservation(names);
  }

  has(name: string): boolean {
    return this.takenLower.has(name.toLowerCase());
  }

  reserve(name: string): void {
    this.takenLower.add(name.toLowerCase());
  }

  /** Synchronously reserves and returns a collision-free name inside this directory. */
  reserveUnique(originalName: string, kind: 'file' | 'directory'): string {
    if (!this.has(originalName)) {
      this.reserve(originalName);
      return originalName;
    }

    let base = originalName;
    let ext = '';
    if (kind === 'file') {
      const dotIdx = originalName.lastIndexOf('.');
      if (dotIdx > 0) {
        base = originalName.slice(0, dotIdx);
        ext = originalName.slice(dotIdx);
      }
    }

    for (let counter = 1; counter <= 1000; counter += 1) {
      const candidate =
        counter === 1
          ? `${base} (cópia)${ext}`
          : `${base} (cópia ${counter})${ext}`;
      if (!this.has(candidate)) {
        this.reserve(candidate);
        return candidate;
      }
    }

    const fallback = `${base} (${Date.now()})${ext}`;
    this.reserve(fallback);
    return fallback;
  }
}

/**
 * Rolling 3-second sliding-window speed tracker with 80ms UI emission throttling.
 * Keeps transfer speed responsive & accurate while preventing main-thread UI jank.
 */
export function createTransferProgressTracker(
  totalItems: number,
  totalBytes: number,
  onProgress?: (info: TransferProgressSnapshot) => void,
  throttleMs = 80
) {
  const startedAt = performance.now();
  const samples: Array<{ t: number; bytes: number }> = [
    { t: startedAt, bytes: 0 },
  ];
  let bytesTransferred = 0;
  let completedItems = 0;
  let lastEmitAt = 0;
  let lastItemName = '';

  const computeSpeedBps = (now: number): number => {
    const windowMs = 3000;
    while (samples.length > 2 && now - samples[0].t > windowMs) {
      samples.shift();
    }
    const oldest = samples[0];
    const dtSec = (now - oldest.t) / 1000;
    if (dtSec >= 0.15) {
      const deltaBytes = bytesTransferred - oldest.bytes;
      if (deltaBytes >= 0) {
        return deltaBytes / dtSec;
      }
    }
    const totalSec = Math.max(0.05, (now - startedAt) / 1000);
    return bytesTransferred / totalSec;
  };

  const emit = (currentItemName: string, force = false) => {
    lastItemName = currentItemName || lastItemName;
    if (!onProgress) return;
    const now = performance.now();
    if (!force && now - lastEmitAt < throttleMs) return;
    lastEmitAt = now;
    samples.push({ t: now, bytes: bytesTransferred });
    const speedBps = computeSpeedBps(now);
    const remainingBytes = Math.max(0, totalBytes - bytesTransferred);
    const etaSeconds =
      totalBytes > 0
        ? remainingBytes === 0
          ? 0
          : speedBps > 0
            ? remainingBytes / speedBps
            : null
        : null;
    onProgress({
      bytesTransferred,
      totalBytes,
      speedBps,
      etaSeconds,
      completedItems,
      totalItems,
      currentItemName: lastItemName,
    });
  };

  let pausedAt: number | null = null;
  let totalPausedMs = 0;

  return {
    pause() {
      if (pausedAt === null) {
        pausedAt = performance.now();
      }
    },
    resume() {
      if (pausedAt !== null) {
        totalPausedMs += performance.now() - pausedAt;
        pausedAt = null;
        samples.splice(0, samples.length, {
          t: performance.now(),
          bytes: bytesTransferred,
        });
      }
    },
    addBytes(delta: number, itemName: string) {
      if (delta !== 0) {
        bytesTransferred = Math.max(0, bytesTransferred + delta);
      }
      emit(itemName, false);
    },
    completeItem(itemName: string) {
      completedItems += 1;
      emit(itemName, completedItems === totalItems || completedItems === 1);
    },
    emitNow(itemName: string) {
      emit(itemName, true);
    },
    get bytesTransferred() {
      return bytesTransferred;
    },
    get completedItems() {
      return completedItems;
    },
    get averageSpeedBps() {
      const elapsedMs = Math.max(
        50,
        performance.now() - startedAt - totalPausedMs
      );
      return bytesTransferred / (elapsedMs / 1000);
    },
  };
}
