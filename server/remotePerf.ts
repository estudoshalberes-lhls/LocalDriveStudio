/**
 * Speed helpers for the LAN remote access (phone / PC-to-PC).
 *
 * Design borrowed from rustyfiles (MIT, https://github.com/gelenmedya/rustyfiles):
 * never wait on the disk in sequence — listing, thumbnails and transfers run
 * with bounded parallelism, and a transfer that breaks resumes from where it
 * stopped instead of starting over. No code was copied; these are small
 * local implementations of the same ideas.
 */

/** Runs `fn` over `items` with at most `limit` in flight, preserving order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Counting semaphore: at most `limit` jobs run at once, the rest queue. */
export class Semaphore {
  private active = 0;
  private waiters: Array<() => void> = [];
  peak = 0;

  constructor(private readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    try {
      return await fn();
    } finally {
      this.active -= 1;
      this.waiters.shift()?.();
    }
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.waiters.length;
  }
}

export interface UploadRange {
  start: number;
  /** Inclusive last byte; -1 only for an empty file (total 0). */
  end: number;
  total: number;
}

/**
 * Parses an upload `Content-Range: bytes <start>-<end>/<total>` header.
 * Returns null when the header is absent (legacy whole-file PUT) and
 * 'invalid' when it is present but malformed or inconsistent.
 */
export function parseUploadRange(header: string | undefined): UploadRange | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header.trim());
  if (m) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    const total = Number(m[3]);
    if (![start, end, total].every(Number.isSafeInteger)) return 'invalid';
    if (total <= 0 || start > end || end >= total) return 'invalid';
    return { start, end, total };
  }
  const empty = /^bytes \*\/0$/.exec(header.trim());
  if (empty) return { start: 0, end: -1, total: 0 };
  return 'invalid';
}

/**
 * Tiny TTL cache with explicit invalidation. Used for folder listings, the
 * media index and the search name-index: a hit is only served while fresh,
 * and every write through the API invalidates the share's entries, so a
 * destructive operation never acts on stale data (writes always re-resolve
 * paths against the real filesystem anyway).
 */
export class TtlCache<V> {
  private map = new Map<string, { value: V; expiresAt: number }>();

  constructor(private readonly maxEntries = 256) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V, ttlMs: number): void {
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      // Drop the oldest entries (Map keeps insertion order).
      for (const k of this.map.keys()) {
        this.map.delete(k);
        if (this.map.size < this.maxEntries) break;
      }
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  invalidate(prefix?: string): void {
    if (!prefix) {
      this.map.clear();
      return;
    }
    for (const k of this.map.keys()) {
      if (k.startsWith(prefix)) this.map.delete(k);
    }
  }

  get size(): number {
    return this.map.size;
  }
}
