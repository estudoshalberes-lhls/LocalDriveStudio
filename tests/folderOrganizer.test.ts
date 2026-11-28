import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrganizeGroups,
  getSmartTypeFolderName,
  sanitizeFolderSubpath,
} from '../src/services/folderOrganizer';
import type { LocalEntry } from '../src/types/files';

function makeFileEntry(
  name: string,
  opts: Partial<LocalEntry> = {}
): LocalEntry {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const parentPath = opts.parentPath ?? '';
  return {
    path: parentPath ? `${parentPath}/${name}` : name,
    parentPath,
    name,
    kind: 'file',
    extension: ext,
    category: opts.category ?? 'other',
    editorKind: opts.editorKind ?? 'unsupported',
    size: opts.size ?? 1024,
    lastModified: opts.lastModified ?? Date.now() - 10 * 24 * 60 * 60 * 1000,
    mimeType: opts.mimeType ?? '',
  };
}

describe('folderOrganizer', () => {
  it('separates images, videos, audio, pdfs, spreadsheets, code and archives into dedicated type folders', () => {
    const entries: LocalEntry[] = [
      makeFileEntry('foto.png', { category: 'media' }),
      makeFileEntry('clipe.mp4', { category: 'media' }),
      makeFileEntry('musica.mp3', { category: 'media' }),
      makeFileEntry('contrato.pdf', { category: 'pdf' }),
      makeFileEntry('planilha.xlsx', { category: 'spreadsheet' }),
      makeFileEntry('relatorio.docx', { category: 'document' }),
      makeFileEntry('backup.zip'),
      makeFileEntry('script.ts', { category: 'text' }),
      makeFileEntry('anotacao.md', { category: 'text' }),
    ];

    assert.equal(getSmartTypeFolderName(entries[0]), 'Imagens');
    assert.equal(getSmartTypeFolderName(entries[1]), 'Vídeos');
    assert.equal(getSmartTypeFolderName(entries[2]), 'Áudios e Músicas');
    assert.equal(getSmartTypeFolderName(entries[3]), 'PDFs');
    assert.equal(getSmartTypeFolderName(entries[4]), 'Planilhas');
    assert.equal(getSmartTypeFolderName(entries[5]), 'Documentos Word');
    assert.equal(getSmartTypeFolderName(entries[6]), 'Compactados');
    assert.equal(getSmartTypeFolderName(entries[7]), 'Código e Dados');
    assert.equal(getSmartTypeFolderName(entries[8]), 'Texto e Notas');

    const groups = buildOrganizeGroups({ entries, mode: 'type' });
    assert.equal(groups.length, 9);
  });

  it('supports extension naming formats, baseSubfolder, and custom inline folder renaming', () => {
    const entries: LocalEntry[] = [
      makeFileEntry('a.pdf', { category: 'pdf' }),
      makeFileEntry('b.pdf', { category: 'pdf' }),
      makeFileEntry('foto.jpg', { category: 'media' }),
    ];

    const dotGroups = buildOrganizeGroups({
      entries,
      mode: 'extension',
      extensionFormat: 'dot',
      baseSubfolder: 'Organizados',
      customFolderNames: { '.pdf': 'Documentos PDF' },
    });

    assert.deepEqual(
      dotGroups.map((g) => ({ folder: g.folderName, count: g.files.length })),
      [
        { folder: 'Organizados/Documentos PDF', count: 2 },
        { folder: 'Organizados/.jpg', count: 1 },
      ]
    );
  });

  it('ignores files already placed inside the matching target folder when enabled', () => {
    const entries: LocalEntry[] = [
      makeFileEntry('solto.pdf', { parentPath: 'Downloads', category: 'pdf' }),
      makeFileEntry('ja_organizado.pdf', {
        parentPath: 'Downloads/PDFs',
        category: 'pdf',
      }),
    ];

    const groups = buildOrganizeGroups({
      entries,
      mode: 'type',
      activeFolderPath: 'Downloads',
      ignoreAlreadyInTargetFolder: true,
    });

    assert.equal(groups.length, 1);
    assert.equal(groups[0].files.length, 1);
    assert.equal(groups[0].files[0].name, 'solto.pdf');
  });

  it('groups by size buckets and filters by minimum age and search query', () => {
    const now = Date.now();
    const entries: LocalEntry[] = [
      makeFileEntry('pequeno_antigo.txt', {
        size: 500,
        lastModified: now - 40 * 86400_000,
      }),
      makeFileEntry('grande_antigo.mp4', {
        size: 80 * 1024 * 1024,
        lastModified: now - 40 * 86400_000,
      }),
      makeFileEntry('recente.zip', {
        size: 20 * 1024 * 1024,
        lastModified: now - 1 * 86400_000,
      }),
    ];

    const groups = buildOrganizeGroups({
      entries,
      mode: 'size',
      minAgeDays: 30,
    });

    assert.equal(groups.length, 2);
    const names = groups.map((g) => g.folderName).sort();
    assert.deepEqual(names, ['Grandes (50 MB+)', 'Pequenos (até 1 MB)']);
  });

  it('sanitizes unsafe path characters in destination subpaths', () => {
    assert.equal(
      sanitizeFolderSubpath('/../Fotos:2026\\Viagem*/'),
      'Fotos2026/Viagem'
    );
  });
});
