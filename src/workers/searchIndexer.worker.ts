import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type { ContentSearchHit } from '../types/files';

type WorkerRequest =
  | { type: 'clear' }
  | { type: 'index-text'; path: string; text: string }
  | { type: 'index-docx'; path: string; buffer: ArrayBuffer }
  | { type: 'index-xlsx'; path: string; buffer: ArrayBuffer }
  | { type: 'remove'; path: string }
  | { type: 'search'; requestId: number; query: string };

type WorkerResponse =
  | { type: 'count'; count: number }
  | { type: 'search-result'; requestId: number; hits: ContentSearchHit[] };

interface IndexedDoc {
  raw: string;
  folded: string; // lowercase + accent-stripped for fast diacritic-insensitive matching
}

const corpus = new Map<string, IndexedDoc>();
const MAX_CORPUS_CHARS = 350_000;

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function foldForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function storeDocument(path: string, rawText: string): void {
  const normalized = normalizeText(rawText).slice(0, MAX_CORPUS_CHARS);
  if (normalized) {
    corpus.set(path, {
      raw: normalized,
      folded: foldForSearch(normalized),
    });
  } else {
    corpus.delete(path);
  }
}

function buildSnippet(raw: string, matchIdx: number, queryLen: number): string {
  const safeIdx = Math.max(0, Math.min(raw.length, matchIdx));
  const start = Math.max(0, safeIdx - 52);
  const end = Math.min(raw.length, safeIdx + queryLen + 78);
  let snippet = raw.slice(start, end).trim();
  if (start > 0) snippet = `…${snippet}`;
  if (end < raw.length) snippet = `${snippet}…`;
  return snippet;
}

function countOccurrences(haystack: string, needle: string): {
  firstIdx: number;
  count: number;
} {
  const firstIdx = haystack.indexOf(needle);
  if (firstIdx === -1) return { firstIdx: -1, count: 0 };

  let count = 1;
  let cursor = firstIdx + needle.length;
  while (count < 99) {
    const nextIdx = haystack.indexOf(needle, cursor);
    if (nextIdx === -1) break;
    count += 1;
    cursor = nextIdx + needle.length;
  }
  return { firstIdx, count };
}

function runSearch(query: string): ContentSearchHit[] {
  const foldedQuery = foldForSearch(query.trim());
  if (foldedQuery.length < 2) return [];

  const tokens = foldedQuery.split(/\s+/).filter((t) => t.length >= 2);
  const isMultiTerm = tokens.length > 1;

  const hits: (ContentSearchHit & { score: number })[] = [];

  for (const [path, entry] of corpus.entries()) {
    const exact = countOccurrences(entry.folded, foldedQuery);
    if (exact.count > 0) {
      hits.push({
        path,
        snippet: buildSnippet(entry.raw, exact.firstIdx, foldedQuery.length),
        matchCount: exact.count,
        score: exact.count * 10 + 100, // Boost exact phrase matches
      });
      continue;
    }

    if (isMultiTerm) {
      let allMatched = true;
      let totalMatches = 0;
      let earliestIdx = Number.MAX_SAFE_INTEGER;
      let earliestLen = tokens[0].length;

      for (const token of tokens) {
        const res = countOccurrences(entry.folded, token);
        if (res.count === 0) {
          allMatched = false;
          break;
        }
        totalMatches += res.count;
        if (res.firstIdx < earliestIdx) {
          earliestIdx = res.firstIdx;
          earliestLen = token.length;
        }
      }

      if (allMatched && totalMatches > 0) {
        hits.push({
          path,
          snippet: buildSnippet(entry.raw, earliestIdx, earliestLen),
          matchCount: Math.min(99, totalMatches),
          score: totalMatches * 3,
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || b.matchCount - a.matchCount);
  return hits.slice(0, 250).map(({ path, snippet, matchCount }) => ({
    path,
    snippet,
    matchCount,
  }));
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
    storeDocument(msg.path, msg.text);
    const res: WorkerResponse = { type: 'count', count: corpus.size };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'index-docx') {
    try {
      const result = await mammoth.extractRawText({ arrayBuffer: msg.buffer });
      storeDocument(msg.path, result.value);
    } catch {
      // Skip malformed docx silently during background indexing
    }
    const res: WorkerResponse = { type: 'count', count: corpus.size };
    self.postMessage(res);
    return;
  }

  if (msg.type === 'index-xlsx') {
    try {
      const wb = XLSX.read(msg.buffer, {
        type: 'array',
        cellHTML: false,
        cellStyles: false,
        sheetRows: 1500, // Safety cap for giant spreadsheets during background indexing
      });
      const chunks: string[] = [];
      let totalChars = 0;

      for (const sheetName of wb.SheetNames) {
        if (totalChars >= MAX_CORPUS_CHARS) break;
        const sheet = wb.Sheets[sheetName];
        if (!sheet) continue;
        const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          raw: false,
          blankrows: false,
        });
        chunks.push(`[${sheetName}]`);
        for (const row of rows) {
          if (!Array.isArray(row)) continue;
          const line = row
            .map((v) => (v === null || v === undefined ? '' : String(v).trim()))
            .filter(Boolean)
            .join(' ');
          if (line) {
            chunks.push(line);
            totalChars += line.length + 1;
            if (totalChars >= MAX_CORPUS_CHARS) break;
          }
        }
      }
      storeDocument(msg.path, chunks.join(' '));
    } catch {
      // Skip malformed spreadsheet silently during background indexing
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
