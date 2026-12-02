import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  AdvancedFilterState,
  ContentSearchHit,
  FileCategory,
  LocalEntry,
} from '../src/types/files';
import {
  applyAdvancedFilters,
  collectFolderPaths,
  computeCategoryCounts,
  computeDisplayedEntries,
  hasActiveAdvancedFilters,
  parseExtensionFilter,
  sortEntries,
  type DisplayedEntriesInput,
} from '../src/utils/entryFilters';
import { buildSearchRegex } from '../src/utils/searchRegex';
import { isDossierCompatibleEntry } from '../src/utils/dossier';

const MB = 1024 * 1024;
const NOW = Date.UTC(2026, 11, 1);
const DAY = 24 * 60 * 60 * 1000;

function file(
  path: string,
  category: FileCategory,
  size = 100,
  lastModified = NOW - DAY / 2
): LocalEntry {
  const name = path.split('/').pop()!;
  const extension = name.includes('.') ? name.split('.').pop()! : '';
  return {
    path,
    parentPath: path.split('/').slice(0, -1).join('/'),
    name,
    kind: 'file',
    extension,
    category,
    editorKind: 'text',
    size,
    lastModified,
    mimeType: '',
  } as LocalEntry;
}

function dir(path: string): LocalEntry {
  return {
    ...file(path, 'folder'),
    kind: 'directory',
    extension: '',
  };
}

const NO_FILTERS: AdvancedFilterState = {
  sizeRange: 'any',
  dateRange: 'any',
  extension: '',
  tagIds: [],
};

const root = [
  dir('Docs'),
  file('b-relatorio.docx', 'document', 2 * MB),
  file('a-planilha.xlsx', 'spreadsheet', 50 * MB, NOW - 40 * DAY),
  file('nota10.md', 'text', 10),
  file('nota2.md', 'text', 20),
];
const indexed = [...root, file('Docs/manual.pdf', 'pdf', 200 * MB, NOW - 3 * DAY)];

function input(over: Partial<DisplayedEntriesInput> = {}): DisplayedEntriesInput {
  return {
    activeSection: 'drive',
    activeFilter: 'all',
    activeTagId: null,
    advancedFilters: NO_FILTERS,
    annotationsMap: {},
    contentHitMap: new Map(),
    currentEntries: root,
    indexedEntries: indexed,
    indexedByPath: new Map(indexed.map((e) => [e.path, e])),
    customTags: [],
    favorites: [],
    recents: [],
    searchMode: 'name',
    searchQuery: '',
    sortDirection: 'asc',
    sortField: 'name',
    now: NOW,
    ...over,
  };
}

const names = (list: LocalEntry[]) => list.map((e) => e.name);

describe('entryFilters', () => {
  it('collects unique sorted folder paths and counts categories', () => {
    assert.deepEqual(collectFolderPaths(indexed, [dir('Docs'), dir('Arquivo')]), [
      'Arquivo',
      'Docs',
    ]);
    assert.deepEqual(computeCategoryCounts(indexed), {
      all: 5,
      document: 1,
      spreadsheet: 1,
      pdf: 1,
      text: 2,
      media: 0,
    });
  });

  it('detects active advanced filters and parses extension lists', () => {
    assert.equal(hasActiveAdvancedFilters(NO_FILTERS), false);
    assert.equal(hasActiveAdvancedFilters({ ...NO_FILTERS, extension: ' ' }), false);
    assert.equal(hasActiveAdvancedFilters({ ...NO_FILTERS, dateRange: 'week' }), true);
    assert.deepEqual(parseExtensionFilter('.PDF, docx;  md'), ['pdf', 'docx', 'md']);
  });

  it('applies size, date, extension and tag filters', () => {
    const annotations = {
      'nota2.md': { tags: ['t1', 't2'], note: '', updatedAt: 0 },
      'nota10.md': { tags: ['t1'], note: '', updatedAt: 0 },
    };
    const apply = (f: Partial<AdvancedFilterState>) =>
      names(applyAdvancedFilters(indexed, { ...NO_FILTERS, ...f }, annotations, NOW));
    assert.deepEqual(apply({ sizeRange: 'medium' }), ['b-relatorio.docx']);
    assert.deepEqual(apply({ sizeRange: 'huge' }), ['manual.pdf']);
    assert.deepEqual(apply({ dateRange: 'today' }), [
      'Docs',
      'b-relatorio.docx',
      'nota10.md',
      'nota2.md',
    ]);
    assert.deepEqual(apply({ extension: 'md' }), ['nota10.md', 'nota2.md']);
    assert.deepEqual(apply({ tagIds: ['t1', 't2'] }), ['nota2.md']);
    assert.deepEqual(apply({ tagIds: ['t1', 't2'], tagMatchMode: 'any' }), [
      'nota10.md',
      'nota2.md',
    ]);
  });

  it('sorts folders first with natural name order and honours direction', () => {
    assert.deepEqual(names(sortEntries(root, 'name', 'asc')), [
      'Docs',
      'a-planilha.xlsx',
      'b-relatorio.docx',
      'nota2.md',
      'nota10.md',
    ]);
    assert.deepEqual(names(sortEntries(root, 'size', 'desc')).slice(0, 2), [
      'Docs',
      'a-planilha.xlsx',
    ]);
    const hits = new Map<string, ContentSearchHit>([
      ['nota10.md', { path: 'nota10.md', matchCount: 5 } as ContentSearchHit],
    ]);
    assert.equal(sortEntries(root, 'name', 'asc', hits)[0].name, 'nota10.md');
  });

  it('shows the current folder by default and the whole index when filtering', () => {
    assert.deepEqual(names(computeDisplayedEntries(input())), names(sortEntries(root, 'name', 'asc')));
    assert.deepEqual(names(computeDisplayedEntries(input({ activeFilter: 'pdf' }))), [
      'manual.pdf',
    ]);
    assert.deepEqual(names(computeDisplayedEntries(input({ searchQuery: 'ext:pdf' }))), [
      'manual.pdf',
    ]);
  });

  it('resolves recents/favorites through the index and filters by content hits', () => {
    assert.deepEqual(
      names(computeDisplayedEntries(input({ activeSection: 'favorites', favorites: ['nota2.md', 'gone.txt'] }))),
      ['nota2.md']
    );
    const contentHitMap = new Map<string, ContentSearchHit>([
      ['b-relatorio.docx', { path: 'b-relatorio.docx', matchCount: 1 } as ContentSearchHit],
    ]);
    assert.deepEqual(
      names(
        computeDisplayedEntries(
          input({ searchMode: 'content', searchQuery: 'orçamento', contentHitMap })
        )
      ),
      ['b-relatorio.docx']
    );
  });

  it('filters by the active tag across the whole index', () => {
    const annotationsMap = {
      'Docs/manual.pdf': { tags: ['estudo'], note: '', updatedAt: 0 },
    };
    assert.deepEqual(
      names(computeDisplayedEntries(input({ activeTagId: 'estudo', annotationsMap }))),
      ['manual.pdf']
    );
  });
});

describe('searchRegex & dossier helpers', () => {
  it('escapes literal patterns and supports whole-word / case options', () => {
    const literal = buildSearchRegex('a.b', { isRegex: false, caseSensitive: false, wholeWord: false });
    assert.equal('AXB a.b'.replace(literal, '#'), 'AXB #');
    const word = buildSearchRegex('cat', { isRegex: false, caseSensitive: true, wholeWord: true });
    assert.equal('cat Cat concat cat'.replace(word, '#'), '# Cat concat #');
    const re = buildSearchRegex('\\d+', { isRegex: true, caseSensitive: false, wholeWord: false });
    assert.equal('a1b22'.replace(re, 'N'), 'aNbN');
    assert.throws(() =>
      buildSearchRegex('(', { isRegex: true, caseSensitive: false, wholeWord: false })
    );
  });

  it('accepts only PDF, image and text files for the PDF dossier', () => {
    assert.equal(isDossierCompatibleEntry(file('x.PDF', 'pdf')), true);
    assert.equal(isDossierCompatibleEntry(file('foto.jpeg', 'media')), true);
    assert.equal(isDossierCompatibleEntry(file('n.md', 'text')), true);
    assert.equal(isDossierCompatibleEntry(file('v.mp4', 'media')), false);
    assert.equal(isDossierCompatibleEntry(dir('pasta.pdf')), false);
  });
});

import { humanizeFileReadError } from '../src/utils/readErrors';

describe('humanizeFileReadError', () => {
  it('translates browser read errors and keeps other messages', () => {
    assert.match(
      humanizeFileReadError('Erro ao abrir planilha: The requested file could not be read, typically due to permission problems'),
      /mudou, foi movido ou apagado/
    );
    assert.match(humanizeFileReadError(new DOMException('x', 'NotFoundError')), /não foi encontrado/);
    assert.match(humanizeFileReadError('NotAllowedError: denied'), /permissão/);
    assert.equal(humanizeFileReadError('Formato não suportado.'), 'Formato não suportado.');
  });
});
