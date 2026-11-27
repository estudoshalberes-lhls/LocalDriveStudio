import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { readEntryAsArrayBuffer, readEntryAsText } from './fileSystem';
import type { ContentSearchHit, LocalEntry } from '../types/files';

import {
  loadCachedSearchIndexMap,
  saveCachedSearchIndexMap,
  type CachedSearchTextRecord,
} from './storage';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_TEXT_BYTES = 3 * 1024 * 1024;
const MAX_DOCX_BYTES = 12 * 1024 * 1024;
const MAX_XLSX_BYTES = 12 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES = 60;

const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'xlsm', 'ods']);
const EXTRA_TEXT_EXTS = new Set(['csv', 'tsv', 'svg', 'rtf', 'log', 'ini', 'env', 'sql', 'xml', 'yaml', 'yml']);

type WorkerResponse =
  | { type: 'count'; count: number }
  | { type: 'search-result'; requestId: number; hits: ContentSearchHit[] };

export class ContentSearchController {
  private worker: Worker | null = null;
  private pendingSearches = new Map<
    number,
    (hits: ContentSearchHit[]) => void
  >();
  private nextRequestId = 1;
  private currentBatchToken = 0;
  private onCountChange: (count: number) => void;
  private onIndexingChange: (indexing: boolean) => void;
  private latestCount = 0;
  private countTimer: ReturnType<typeof setTimeout> | null = null;
  private activeWorkspaceKey = '';
  private cachedTexts: Record<string, CachedSearchTextRecord> = {};
  private cacheDirty = false;

  constructor(opts: {
    onCountChange: (count: number) => void;
    onIndexingChange: (indexing: boolean) => void;
  }) {
    this.onCountChange = opts.onCountChange;
    this.onIndexingChange = opts.onIndexingChange;

    try {
      this.worker = new Worker(
        new URL('../workers/searchIndexer.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.type === 'count') {
          this.latestCount = msg.count;
          if (!this.countTimer) {
            this.countTimer = setTimeout(() => {
              this.countTimer = null;
              this.onCountChange(this.latestCount);
            }, 350);
          }
        } else if (msg.type === 'search-result') {
          const resolve = this.pendingSearches.get(msg.requestId);
          if (resolve) {
            this.pendingSearches.delete(msg.requestId);
            resolve(msg.hits);
          }
        }
      };
    } catch {
      this.worker = null;
    }
  }

  private flushCount(): void {
    if (this.countTimer) {
      clearTimeout(this.countTimer);
      this.countTimer = null;
    }
    this.onCountChange(this.latestCount);
  }

  dispose(): void {
    this.currentBatchToken += 1;
    if (this.countTimer) {
      clearTimeout(this.countTimer);
      this.countTimer = null;
    }
    this.pendingSearches.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  clear(): void {
    this.currentBatchToken += 1;
    this.latestCount = 0;
    this.worker?.postMessage({ type: 'clear' });
    this.flushCount();
  }

  removePath(path: string): void {
    this.worker?.postMessage({ type: 'remove', path });
    if (this.cachedTexts[path]) {
      delete this.cachedTexts[path];
      if (this.activeWorkspaceKey) {
        void saveCachedSearchIndexMap(this.activeWorkspaceKey, this.cachedTexts);
      }
    }
  }

  private async indexSingleInternal(entry: LocalEntry): Promise<void> {
    if (!this.worker || entry.kind !== 'file') return;
    const ext = entry.extension.toLowerCase();

    // Fast path: reuse persistent IndexedDB text if file size & lastModified are unchanged
    const cached = this.cachedTexts[entry.path];
    if (
      cached &&
      cached.size === entry.size &&
      cached.lastModified === entry.lastModified
    ) {
      this.worker.postMessage({
        type: 'index-text',
        path: entry.path,
        text: cached.text,
      });
      return;
    }

    if (
      (entry.editorKind === 'text' || EXTRA_TEXT_EXTS.has(ext)) &&
      entry.size <= MAX_TEXT_BYTES
    ) {
      const text = await readEntryAsText(entry);
      this.worker.postMessage({ type: 'index-text', path: entry.path, text });
      this.cachedTexts[entry.path] = {
        path: entry.path,
        size: entry.size,
        lastModified: entry.lastModified,
        text: text.slice(0, 48_000),
      };
      this.cacheDirty = true;
      return;
    }

    if (ext === 'docx' && entry.size <= MAX_DOCX_BYTES) {
      const buffer = await readEntryAsArrayBuffer(entry);
      this.worker.postMessage(
        { type: 'index-docx', path: entry.path, buffer },
        [buffer]
      );
      return;
    }

    if (SPREADSHEET_EXTS.has(ext) && entry.size <= MAX_XLSX_BYTES) {
      const buffer = await readEntryAsArrayBuffer(entry);
      this.worker.postMessage(
        { type: 'index-xlsx', path: entry.path, buffer },
        [buffer]
      );
      return;
    }

    if (ext === 'pdf' && entry.size <= MAX_PDF_BYTES) {
      const buffer = await readEntryAsArrayBuffer(entry);
      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
      const pdfDoc = await loadingTask.promise;
      try {
        const pageLimit = Math.min(pdfDoc.numPages, MAX_PDF_PAGES);
        const parts: string[] = [];
        for (let p = 1; p <= pageLimit; p++) {
          const page = await pdfDoc.getPage(p);
          const content = await page.getTextContent();
          const line = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ');
          if (line.trim()) parts.push(line);
        }
        const extracted = parts.join('\n');
        this.worker.postMessage({
          type: 'index-text',
          path: entry.path,
          text: extracted,
        });
        this.cachedTexts[entry.path] = {
          path: entry.path,
          size: entry.size,
          lastModified: entry.lastModified,
          text: extracted.slice(0, 48_000),
        };
        this.cacheDirty = true;
      } finally {
        await pdfDoc.cleanup();
      }
    }
  }

  async reindexSingleEntry(entry: LocalEntry): Promise<void> {
    try {
      delete this.cachedTexts[entry.path];
      await this.indexSingleInternal(entry);
      if (this.cacheDirty && this.activeWorkspaceKey) {
        this.cacheDirty = false;
        void saveCachedSearchIndexMap(this.activeWorkspaceKey, this.cachedTexts);
      }
    } catch {
      // Ignore transient read error on single reindex
    }
  }

  async indexEntries(entries: LocalEntry[], workspaceKey?: string): Promise<void> {
    if (!this.worker) return;
    const token = ++this.currentBatchToken;
    this.worker.postMessage({ type: 'clear' });
    this.onCountChange(0);

    const key = workspaceKey || this.activeWorkspaceKey || 'default_workspace';
    this.activeWorkspaceKey = key;
    this.cachedTexts = await loadCachedSearchIndexMap(key);
    this.cacheDirty = false;
    if (this.currentBatchToken !== token) return;

    const candidates = entries.filter((e) => {
      if (e.kind !== 'file') return false;
      const ext = e.extension.toLowerCase();
      return (
        e.editorKind === 'text' ||
        EXTRA_TEXT_EXTS.has(ext) ||
        SPREADSHEET_EXTS.has(ext) ||
        ext === 'docx' ||
        ext === 'pdf'
      );
    });

    // Prune deleted paths from persistent cache
    const activePaths = new Set(candidates.map((c) => c.path));
    for (const cachedPath of Object.keys(this.cachedTexts)) {
      if (!activePaths.has(cachedPath)) {
        delete this.cachedTexts[cachedPath];
        this.cacheDirty = true;
      }
    }

    if (candidates.length === 0) {
      this.onIndexingChange(false);
      return;
    }

    this.onIndexingChange(true);
    try {
      for (let i = 0; i < candidates.length; i++) {
        if (this.currentBatchToken !== token) return;
        try {
          await this.indexSingleInternal(candidates[i]);
        } catch {
          // Skip unreadable or locked file silently
        }
        // Yield every 4 files to keep main thread responsive
        if (i % 4 === 3) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }
    } finally {
      if (this.currentBatchToken === token) {
        this.flushCount();
        this.onIndexingChange(false);
        if (this.cacheDirty && this.activeWorkspaceKey) {
          this.cacheDirty = false;
          void saveCachedSearchIndexMap(this.activeWorkspaceKey, this.cachedTexts);
        }
      }
    }
  }

  search(query: string): Promise<ContentSearchHit[]> {
    if (!this.worker || query.trim().length < 2) {
      return Promise.resolve([]);
    }
    const requestId = this.nextRequestId++;
    return new Promise<ContentSearchHit[]>((resolve) => {
      this.pendingSearches.set(requestId, resolve);
      this.worker!.postMessage({ type: 'search', requestId, query });
    });
  }
}
