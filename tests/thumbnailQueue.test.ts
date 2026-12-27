import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueThumbnailTask } from '../src/services/thumbnailQueue';

test('visible thumbnails jump ahead of off-screen prefetch', async () => {
  const order: string[] = [];
  const gate = new Promise<void>((r) => setTimeout(r, 30));
  // Saturate the 4 slots, then queue prefetch work, then a visible item.
  const blockers = Array.from({ length: 4 }, (_, i) =>
    enqueueThumbnailTask(async () => { await gate; order.push(`blocker${i}`); })
  );
  const prefetch = enqueueThumbnailTask(async () => { order.push('prefetch'); });
  const visible = enqueueThumbnailTask(async () => { order.push('visible'); }, undefined, 1);
  await Promise.all([...blockers, prefetch, visible]);
  assert.ok(order.indexOf('visible') < order.indexOf('prefetch'), order.join(','));
});
