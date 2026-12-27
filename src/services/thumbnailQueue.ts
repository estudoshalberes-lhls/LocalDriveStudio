/**
 * Concurrency-limited, abortable thumbnail generation queue backed by
 * OffscreenCanvas + createImageBitmap in a dedicated Web Worker.
 * Prevents main-thread jank when scrolling rapidly through large image/video folders.
 */

const MAX_CONCURRENT_THUMB_JOBS = 4;

interface QueueTask<T> {
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  priority: number;
}

const pendingQueue: QueueTask<unknown>[] = [];
let activeCount = 0;

function pumpQueue() {
  while (activeCount < MAX_CONCURRENT_THUMB_JOBS && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    if (!task) break;
    if (task.signal?.aborted) {
      task.reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      continue;
    }

    activeCount += 1;
    task
      .run()
      .then((res) => task.resolve(res))
      .catch((err) => task.reject(err))
      .finally(() => {
        activeCount = Math.max(0, activeCount - 1);
        pumpQueue();
      });
  }
}

export function enqueueThumbnailTask<T>(
  run: () => Promise<T>,
  signal?: AbortSignal,
  priority = 0
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Thumbnail cancelled', 'AbortError'));
  }

  return new Promise<T>((resolve, reject) => {
    const task: QueueTask<unknown> = {
      run,
      resolve: resolve as (value: unknown) => void,
      reject,
      signal,
      priority,
    };

    const onAbort = () => {
      const idx = pendingQueue.indexOf(task);
      if (idx >= 0) {
        pendingQueue.splice(idx, 1);
        reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      }
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    // Visible items (priority > 0) jump ahead of off-screen prefetch work,
    // so the thumbnails the user is looking at never wait behind overscan.
    if (priority > 0) {
      const firstNormal = pendingQueue.findIndex((t) => t.priority <= 0);
      if (firstNormal === -1) pendingQueue.push(task);
      else pendingQueue.splice(firstNormal, 0, task);
    } else {
      pendingQueue.push(task);
    }
    pumpQueue();
  });
}

// --- Shared OffscreenCanvas Worker Bridge ---

let workerInstance: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;

const pendingWorkerResolvers = new Map<
  number,
  { resolve: (blob: Blob | null) => void }
>();

function getThumbnailWorker(): Worker | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;
  try {
    const w = new Worker(
      new URL('../workers/thumbnail.worker.ts', import.meta.url),
      { type: 'module' }
    );
    w.onmessage = (evt: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
      const { id, blob } = evt.data;
      const entry = pendingWorkerResolvers.get(id);
      if (!entry) return;
      pendingWorkerResolvers.delete(id);
      entry.resolve(blob ?? null);
    };
    w.onerror = () => {
      workerDisabled = true;
      workerInstance = null;
      for (const [, entry] of pendingWorkerResolvers) {
        entry.resolve(null);
      }
      pendingWorkerResolvers.clear();
    };
    workerInstance = w;
    return w;
  } catch {
    workerDisabled = true;
    return null;
  }
}

export async function generateImageThumbnailInWorker(
  file: Blob,
  maxSide = 320,
  quality = 0.78,
  signal?: AbortSignal
): Promise<Blob | null> {
  if (signal?.aborted) return null;
  const worker = getThumbnailWorker();
  if (!worker) return null;

  return new Promise<Blob | null>((resolve) => {
    const id = nextRequestId++;
    const onAbort = () => {
      pendingWorkerResolvers.delete(id);
      resolve(null);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    pendingWorkerResolvers.set(id, {
      resolve: (blob) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(blob);
      },
    });
    try {
      worker.postMessage({ id, file, maxSide, quality });
    } catch {
      pendingWorkerResolvers.delete(id);
      signal?.removeEventListener('abort', onAbort);
      resolve(null);
    }
  });
}
