import mammoth from 'mammoth';
import type { ContentSearchHit } from '../types/files';

type WorkerRequest =
  | { type: 'clear' }
  | { type: 'index-text'; path: string; text: string }
  | { type: 'index-docx'; path: string; buffer: ArrayBuffer }
  | { type: 'remove'; path: string }
  | { type: 'search'; requestId: number; query: string };

type WorkerResponse =
  | { type: 'count'; count: number }
  | { type: 'search-result'; requestId: number; hits: ContentSearchHit[] };

const corpus = new Map<string, { raw: string; lower: string }>();

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function buildSnippet(raw: string, matchIdx: number, queryLen: number): string {
  const start = Math.max(0, matchIdx - 48);
  const end = Math.min(raw.length, matchIdx + queryLen + 72);
  let snippet = raw.slice(start, end).trim();
  if (start > 0) snippet = `…${snippet}`;
  if (end < raw.length) snippet = `${snippet}…`;
  return snippet;
}

function runSearch(query: string): ContentSearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const hits: ContentSearchHit[] = [];
  for (const [path, entry] of corpus.entries()) {
    const firstIdx = entry.lower.indexOf(q);
    if (firstIdx === -1) continue;

    let count = 1;
    let cursor = firstIdx + q.length;
    while (count < 99) {
      const nextIdx = entry.lower.indexOf(q, cursor);
      if (nextIdx === -1) break;
      count += 1;
      cursor = nextIdx + q.length;
    }

    hits.push({
      path,
      snippet: buildSnippet(entry.raw, firstIdx, q.length),
      matchCount: count,
    });
  }

  hits.sort((a, b) => b.matchCount - a.matchCount);
  return hits.slice(0, 200);
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'clear') {
    corpus.clear();
    const res: WorkerResponse = { type: 'count', count: 0 };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'remove') {
    corpus.delete(msg.path);
    const res: WorkerResponse = { type: 'count', count: corpus.size };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'index-text') {
    const normalized = normalizeText(msg.text).slice(0, 250_000);
    if (normalized) {
      corpus.set(msg.path, {
        raw: normalized,
        lower: normalized.toLowerCase(),
      });
    } else {
      corpus.delete(msg.path);
    }
    const res: WorkerResponse = { type: 'count', count: corpus.size };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'index-docx') {
    try {
      const result = await mammoth.extractRawText({ arrayBuffer: msg.buffer });
      const normalized = normalizeText(result.value).slice(0, 250_000);
      if (normalized) {
        corpus.set(msg.path, {
          raw: normalized,
          lower: normalized.toLowerCase(),
        });
      }
    } catch {
      // Skip malformed docx silently during background indexing
    }
    const res: WorkerResponse = { type: 'count', count: corpus.size };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'search') {
    const hits = runSearch(msg.query);
    const res: WorkerResponse = {
      type: 'search-result',
      requestId: msg.requestId,
      hits,
    };
    self.postMessage(res);
  }
};
