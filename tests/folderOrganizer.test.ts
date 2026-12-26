import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeFolderClutter,
  buildOrganizeExamplePath,
  buildOrganizeGroups,
  formatOrganizeModesLabel,
  getEffectiveOrganizeModes,
  getSmartTypeFolderName,
  groupEntriesVisually,
  parseExifDateMs,
  resolvePathTokens,
  sanitizeFolderSubpath,
  testCustomRuleMatch,
} from '../src/services/folderOrganizer';
import type { CustomOrganizeRule, LocalEntry } from '../src/types/files';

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

  it('evaluates smart compound rules (keywords, regex, size, priority) and resolves dynamic tokens', () => {
    const fixedDate = new Date(2025, 2, 15, 10, 0, 0).getTime(); // 2025-03-15
    const rules: CustomOrganizeRule[] = [
      {
        id: 'r1',
        name: 'Boletos',
        extensions: ['pdf'],
        namePattern: 'boleto|fatura',
        targetFolder: 'Financeiro/{ano}/{mes}',
      },
      {
        id: 'r2',
        name: 'Capturas regex',
        extensions: ['png', 'jpg'],
        namePattern: '^IMG_\\d{4}',
        isRegex: true,
        targetFolder: 'Camera/{ano}/{mes_nome}',
      },
      {
        id: 'r3',
        name: 'Videos pesados',
        extensions: ['mp4'],
        minSizeMb: 50,
        targetFolder: 'Pesados/{ext}',
      },
      {
        id: 'r4',
        name: 'Fallback PDF',
        extensions: ['pdf'],
        targetFolder: 'PDFs/{primeira_letra}',
      },
    ];

    const entries: LocalEntry[] = [
      makeFileEntry('fatura_energia.pdf', { lastModified: fixedDate }),
      makeFileEntry('apostila.pdf', { lastModified: fixedDate }),
      makeFileEntry('IMG_2025.jpg', { lastModified: fixedDate }),
      makeFileEntry('filme_4k.mp4', { size: 120 * 1024 * 1024, lastModified: fixedDate }),
      makeFileEntry('clip_curto.mp4', { size: 5 * 1024 * 1024, lastModified: fixedDate }),
    ];

    const groups = buildOrganizeGroups({
      entries,
      mode: 'custom',
      customRules: rules,
    });

    const map = Object.fromEntries(
      groups.map((g) => [g.folderName, g.files.map((f) => f.name)])
    );
    assert.deepEqual(map, {
      'Financeiro/2025/03': ['fatura_energia.pdf'],
      'PDFs/A': ['apostila.pdf'],
      'Camera/2025/03 - Março': ['IMG_2025.jpg'],
      'Pesados/MP4': ['filme_4k.mp4'],
    });

    assert.equal(
      resolvePathTokens('{origem}/{tipo}/{ano}', makeFileEntry('doc.pdf', { parentPath: 'Downloads/2025', lastModified: fixedDate })),
      '2025/PDFs/2025'
    );

    const tester = testCustomRuleMatch('Boleto_Aluguel.pdf', rules);
    assert.ok(tester);
    assert.equal(tester.matchedRule.id, 'r1');
  });

  it('organizes videos into Animes/Series/Filmes by season and carries companion subtitles together', () => {
    const entries: LocalEntry[] = [
      makeFileEntry('[SubsPlease] Frieren - 03 (1080p).mkv'),
      makeFileEntry('[SubsPlease] Frieren - 03 (1080p).pt-BR.srt'),
      makeFileEntry('Breaking.Bad.S02E05.1080p.mp4'),
      makeFileEntry('Breaking.Bad.S02E05.1080p.vtt'),
      makeFileEntry('Interstellar.2014.1080p.mkv'),
    ];

    const groups = buildOrganizeGroups({
      entries,
      mode: 'media-video',
      keepCompanionsTogether: true,
    });

    const byFolder = new Map(groups.map((g) => [g.folderName, g.files.map((f) => f.name)]));
    assert.deepEqual(byFolder.get('Animes/Frieren/Temporada 1'), [
      '[SubsPlease] Frieren - 03 (1080p).mkv',
      '[SubsPlease] Frieren - 03 (1080p).pt-BR.srt',
    ]);
    assert.deepEqual(byFolder.get('Séries/Breaking Bad/Temporada 2'), [
      'Breaking.Bad.S02E05.1080p.mp4',
      'Breaking.Bad.S02E05.1080p.vtt',
    ]);
    assert.deepEqual(byFolder.get('Filmes'), ['Interstellar.2014.1080p.mkv']);
  });

  it('organizes music by Artist/Album with ID3 tag hints and carries companion .lrc lyrics together', () => {
    const entries: LocalEntry[] = [
      makeFileEntry('01 - Time.mp3'),
      makeFileEntry('01 - Time.lrc'),
    ];

    const groups = buildOrganizeGroups({
      entries,
      mode: 'media-music',
      keepCompanionsTogether: true,
      musicTagsMap: {
        '01 - Time.mp3': { artist: 'Pink Floyd', album: 'Dark Side of the Moon' },
      },
    });

    assert.equal(groups.length, 1);
    assert.equal(groups[0].folderName, 'Pink Floyd/Dark Side of the Moon');
    assert.deepEqual(
      groups[0].files.map((f) => f.name),
      ['01 - Time.lrc', '01 - Time.mp3']
    );
  });

  it('organizes photos using EXIF capture timestamp and flattens nested subfolders', () => {
    const exifMs = parseExifDateMs('2021:07:22 16:40:00');
    assert.ok(exifMs);

    const photo = makeFileEntry('viagem.jpg', {
      lastModified: new Date(2026, 0, 1).getTime(),
    });
    const photoGroups = buildOrganizeGroups({
      entries: [photo],
      mode: 'photo-exif',
      dateTemplate: 'year-month-name',
      exifDatesMap: { 'viagem.jpg': exifMs! },
    });
    assert.equal(photoGroups.length, 1);
    assert.equal(photoGroups[0].folderName, '2021/07 - Julho');

    const nestedEntries: LocalEntry[] = [
      makeFileEntry('raiz.txt', { parentPath: 'Downloads' }),
      makeFileEntry('preso1.pdf', { parentPath: 'Downloads/subA' }),
      makeFileEntry('preso2.png', { parentPath: 'Downloads/subA/subB' }),
    ];
    const flatGroups = buildOrganizeGroups({
      entries: nestedEntries,
      mode: 'flatten',
      activeFolderPath: 'Downloads',
    });
    assert.equal(flatGroups.length, 1);
    assert.equal(flatGroups[0].folderName, '.');
    assert.deepEqual(
      flatGroups[0].files.map((f) => f.name),
      ['preso1.pdf', 'preso2.png']
    );
  });

  it('detects folder clutter and visually groups entries by type, size, and tags', () => {
    const messy: LocalEntry[] = [
      makeFileEntry('a.pdf', { size: 200 }),
      makeFileEntry('b.pdf', { size: 200 }),
      makeFileEntry('c.png', { size: 2 * 1024 * 1024 }),
      makeFileEntry('d.png', { size: 2 * 1024 * 1024 }),
      makeFileEntry('e.mp4', { size: 150 * 1024 * 1024 }),
      makeFileEntry('f.mp3', { size: 5 * 1024 * 1024 }),
      makeFileEntry('g.zip', { size: 15 * 1024 * 1024 }),
      makeFileEntry('h.docx', { size: 500 }),
    ];
    const clutter = analyzeFolderClutter(messy);
    assert.equal(clutter.isCluttered, true);
    assert.equal(clutter.looseFileCount, 8);
    assert.ok(clutter.distinctTypeCount >= 5);

    const bySize = groupEntriesVisually(messy, 'size');
    assert.equal(bySize[0].label, 'Enormes (100 MB+)');
    assert.equal(bySize[0].entries.length, 1);

    const byTag = groupEntriesVisually(
      messy.slice(0, 2),
      'tag',
      [{ id: 't1', name: 'Urgente', color: '#ef4444' }],
      { 'a.pdf': { tags: ['t1'], note: '', updatedAt: 1 } }
    );
    assert.deepEqual(
      byTag.map((g) => g.label),
      ['Urgente', 'Sem etiqueta']
    );
  });

  it('combines multiple criteria simultaneously into nested folders (type + date, date + type + extension, type + size, type + photo-exif)', () => {
    const march2025 = new Date(2025, 2, 15, 10, 0, 0).getTime();
    const exifJuly2021 = parseExifDateMs('2021:07:22 16:40:00')!;

    const entries: LocalEntry[] = [
      makeFileEntry('contrato.pdf', {
        category: 'pdf',
        lastModified: march2025,
        size: 500_000,
      }),
      makeFileEntry('backup.rar', {
        lastModified: march2025,
        size: 80 * 1024 * 1024,
      }),
      makeFileEntry('foto.png', {
        category: 'media',
        lastModified: march2025,
        size: 3 * 1024 * 1024,
      }),
    ];

    const typeThenDate = buildOrganizeGroups({
      entries,
      mode: 'type',
      modes: ['type', 'date'],
      dateTemplate: 'year-month',
    });
    assert.deepEqual(
      Object.fromEntries(
        typeThenDate.map((g) => [g.folderName, g.files.map((f) => f.name)])
      ),
      {
        'PDFs/2025/2025-03': ['contrato.pdf'],
        'Compactados/2025/2025-03': ['backup.rar'],
        'Imagens/2025/2025-03': ['foto.png'],
      }
    );

    const dateTypeExt = buildOrganizeGroups({
      entries,
      mode: 'date',
      modes: ['date', 'type', 'extension'],
      dateTemplate: 'year-month-name',
      extensionFormat: 'upper',
    });
    assert.deepEqual(
      Object.fromEntries(
        dateTypeExt.map((g) => [g.folderName, g.files.map((f) => f.name)])
      ),
      {
        '2025/03 - Março/PDFs/PDF': ['contrato.pdf'],
        '2025/03 - Março/Compactados/RAR': ['backup.rar'],
        '2025/03 - Março/Imagens/PNG': ['foto.png'],
      }
    );

    const alreadyPlaced = makeFileEntry('ja_no_lugar.pdf', {
      parentPath: 'Downloads/PDFs/Pequenos (até 1 MB)',
      category: 'pdf',
      size: 200_000,
      lastModified: march2025,
    });
    const typeAndSize = buildOrganizeGroups({
      entries: [entries[0], alreadyPlaced],
      mode: 'type',
      modes: ['type', 'size'],
      activeFolderPath: 'Downloads',
      ignoreAlreadyInTargetFolder: true,
    });
    assert.equal(typeAndSize.length, 1);
    assert.equal(typeAndSize[0].folderName, 'PDFs/Pequenos (até 1 MB)');
    assert.deepEqual(
      typeAndSize[0].files.map((f) => f.name),
      ['contrato.pdf']
    );

    const typeAndPhotoExif = buildOrganizeGroups({
      entries: [entries[0], entries[2]],
      mode: 'type',
      modes: ['type', 'photo-exif'],
      dateTemplate: 'year-month',
      exifDatesMap: { 'foto.png': exifJuly2021 },
    });
    assert.deepEqual(
      Object.fromEntries(
        typeAndPhotoExif.map((g) => [g.folderName, g.files.map((f) => f.name)])
      ),
      {
        'PDFs/2025/2025-03': ['contrato.pdf'],
        'Imagens/2021/2021-07': ['foto.png'],
      }
    );

    assert.deepEqual(
      getEffectiveOrganizeModes('type', ['type', 'date', 'type', 'flatten', 'extension', 'size', 'category']),
      ['type', 'date', 'extension', 'size']
    );
    assert.equal(
      formatOrganizeModesLabel('type', ['type', 'date']),
      'Tipo de Arquivo → Ano / Mês'
    );
    assert.equal(
      buildOrganizeExamplePath(['type', 'date'], {
        dateTemplate: 'year-month',
        baseSubfolder: 'Organizados',
      }),
      'Organizados / PDFs / 2026/2026-12'
    );
  });
});
