import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

/**
 * High-throughput file transfer & concurrency engine.
 *
 * Key optimizations over naive sequential 512 KB chunk loops:
 *  1. Direct single-IPC write for files <= 16 MB (eliminates ReadableStream & slicing overhead).
 *  2. Native Chromium WritableStream `pipeTo` with TransformStream backpressure for > 16 MB
 *     (overlaps reading chunk N+1 from source while disk flushes chunk N), with 4 MB chunk fallback.
 *  3. Adaptive weighted concurrency pool: runs up to 6 small/medium files concurrently to saturate
 *     SSD/NVMe queue depth during `.crswap` open/close, throttling to 2 for 8–64 MB files and
 *     1 dedicated stream for > 64 MB files to avoid write-cache thrashing or RAM spikes.
 *  4. In-memory case-insensitive DirectoryNameReservation to eliminate per-file `NotFoundError` IPC storms.
 *  5. Sliding-window (3s) rolling speed estimator with 80ms UI progress throttling.
 */

export const DIRECT_WRITE_THRESHOLD_BYTES = 16 * 1024 * 1024; // 16 MB single-shot IPC write
export const FALLBACK_STREAM_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB fallback chunks (8x fewer IPCs than 512 KB)
export const SMALL_FILE_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB
export const HUGE_FILE_THRESHOLD_BYTES = 64 * 1024 * 1024; // 64 MB

export interface TransferProgressSnapshot {
  bytesTransferred: number;
  totalBytes: number;
  speedBps: number;
  completedItems: number;
  totalItems: number;
  currentItemName: string;
}

/**
 * High-speed Blob/File writer into a FileSystemWritableFileStream.
 * Chooses single-shot direct write for <= 16 MB, native backpressure `pipeTo` for > 16 MB,
 * and 4 MB sliced chunks as fallback when streams aren't native WritableStreams or when
 * Chromium raises InvalidStateError on cached File snapshots.
 */
export async function writeBlobFast(
  source: Blob,
  writable: FileSystemWritableFileStream,
  onBytesDelta?: (delta: number) => void,
  signal?: AbortSignal,
  forceSlicedChunks = false
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }

  // Fast-path 1: Empty file
  if (source.size === 0) {
    return;
  }

  // Fast-path 2: Small & medium files (<= 16 MB) — read into ArrayBuffer and write in a single IPC call.
  // Writing an ArrayBuffer (instead of passing a live File reference into writable.write) avoids
  // Chromium InvalidStateError checks when file mtime/cache drifts during .crswap commit on Windows.
  if (!forceSlicedChunks && source.size <= DIRECT_WRITE_THRESHOLD_BYTES) {
    const buffer = await source.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    await writable.write(buffer);
    onBytesDelta?.(buffer.byteLength);
    return;
  }

  // Fast-path 3: Large files (> 16 MB) using native Chromium WritableStream backpressure pipeline
  const canUseNativePipe =
    !forceSlicedChunks &&
    typeof source.stream === 'function' &&
    typeof TransformStream !== 'undefined' &&
    typeof WritableStream !== 'undefined' &&
    writable instanceof WritableStream;

  if (canUseNativePipe) {
    const progressTap = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (signal?.aborted) {
          controller.error(
            new DOMException('Operação cancelada pelo usuário.', 'AbortError')
          );
          return;
        }
        controller.enqueue(chunk);
        if (chunk.byteLength > 0) {
          onBytesDelta?.(chunk.byteLength);
        }
      },
    });

    try {
      await source
        .stream()
        .pipeThrough(progressTap, { signal })
        .pipeTo(writable as unknown as WritableStream<Uint8Array>, {
          preventClose: true,
          preventAbort: true,
          signal,
        });
      return;
    } catch (err) {
      if (
        signal?.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }
      throw err;
    }
  }

  // Fallback path: 4 MB chunks (much faster than 512 KB, avoids stale File stream state)
  if (!forceSlicedChunks && typeof source.stream === 'function') {
    const reader = source.stream().getReader();
    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          await writable.write(value as unknown as FileSystemWriteChunkType);
          onBytesDelta?.(value.byteLength);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }

  for (let offset = 0; offset < source.size; offset += FALLBACK_STREAM_CHUNK_BYTES) {
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    const chunk = source.slice(
      offset,
      Math.min(offset + FALLBACK_STREAM_CHUNK_BYTES, source.size)
    );
    const buffer = await chunk.arrayBuffer();
    await writable.write(buffer);
    onBytesDelta?.(buffer.byteLength);
  }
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
export async function runAdaptiveTransferPool<T>(
  items: readonly T[],
  getItemBytes: (item: T) => number,
  worker: (item: T, index: number) => Promise<void>,
  options?: {
    maxSlots?: number;
    signal?: AbortSignal;
  }
): Promise<{ aborted: boolean }> {
  if (items.length === 0) return { aborted: false };
  const maxSlots = Math.max(1, options?.maxSlots ?? 6);
  const signal = options?.signal;

  let nextIdx = 0;
  let activeSlots = 0;
  let activeCount = 0;
  let aborted = false;

  return await new Promise<{ aborted: boolean }>((resolve, reject) => {
    let settled = false;

    const finishIfDone = () => {
      if (settled) return;
      if (activeCount === 0 && (aborted || nextIdx >= items.length)) {
        settled = true;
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

      while (nextIdx < items.length) {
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
    onProgress({
      bytesTransferred,
      totalBytes,
      speedBps: computeSpeedBps(now),
      completedItems,
      totalItems,
      currentItemName: lastItemName,
    });
  };

  return {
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
  };
}
