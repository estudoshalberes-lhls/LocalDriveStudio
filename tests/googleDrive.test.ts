import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveListQuery,
  buildDriveOrderBy,
  classifyDriveMime,
  computeDriveModifiedCutoffIso,
  DRIVE_FOLDER_MIME,
  escapeDriveQueryValue,
  formatDriveQuotaPercent,
  getWorkspaceExportTarget,
  isDriveFolder,
  isGoogleWorkspaceDoc,
  sanitizeDownloadFilename,
  type DriveFile,
} from '../src/services/googleDriveApi';
import {
  computeDriveStorageBreakdown,
  driveFileToLocalEntry,
  filterDriveFilesByMinSize,
  findDriveDuplicates,
  groupDriveFilesVisually,
} from '../src/services/googleDriveOrganizer';
import {
  createBlankFileForDrive,
  GDRIVE_PATH_PREFIX,
  isDriveLocalEntryPath,
} from '../src/services/googleDriveBridge';

describe('googleDriveApi helpers', () => {
  it('escapes quotes and backslashes for Drive v3 query strings', () => {
    assert.equal(escapeDriveQueryValue("O'Connor\\Docs"), "O\\'Connor\\\\Docs");
  });

  it('builds folder, section, search, and category queries correctly', () => {
    assert.equal(
      buildDriveListQuery({
        section: 'my-drive',
        folderId: 'root',
      }),
      "'root' in parents and trashed = false"
    );

    assert.equal(
      buildDriveListQuery({
        section: 'my-drive',
        folderId: 'folder123',
        search: "edital '2026'",
        category: 'pdf',
      }),
      "trashed = false and name contains 'edital \\'2026\\'' and mimeType = 'application/pdf'"
    );

    assert.match(
      buildDriveListQuery({
        section: 'shared',
        category: 'spreadsheet',
      }),
      /sharedWithMe = true and trashed = false/
    );

    assert.equal(
      buildDriveListQuery({
        section: 'trash',
      }),
      'trashed = true'
    );

    assert.equal(
      buildDriveListQuery({
        section: 'starred',
      }),
      'starred = true and trashed = false'
    );

    const fixedNow = Date.UTC(2026, 5, 15, 14, 0, 0);
    const cutoff7d = computeDriveModifiedCutoffIso('7d', fixedNow);
    assert.equal(cutoff7d, new Date(fixedNow - 7 * 86_400_000).toISOString());

    const filteredQuery = buildDriveListQuery({
      section: 'my-drive',
      folderId: 'root',
      modifiedPeriod: '7d',
      ownerFilter: 'me',
      nowMs: fixedNow,
    });
    assert.equal(
      filteredQuery,
      `'root' in parents and trashed = false and modifiedTime > '${cutoff7d}' and 'me' in owners`
    );

    const othersQuery = buildDriveListQuery({
      section: 'shared',
      ownerFilter: 'others',
    });
    assert.equal(
      othersQuery,
      "sharedWithMe = true and trashed = false and not 'me' in owners"
    );
  });

  it('builds valid orderBy clauses for each sort mode and section', () => {
    assert.equal(buildDriveOrderBy('folder_name', 'my-drive'), 'folder, name_natural');
    assert.equal(
      buildDriveOrderBy('folder_name', 'recent'),
      'viewedByMeTime desc, modifiedTime desc'
    );
    assert.equal(
      buildDriveOrderBy('modified_desc', 'my-drive'),
      'folder, modifiedTime desc'
    );
    assert.equal(buildDriveOrderBy('size_desc', 'my-drive'), 'quotaBytesUsed desc');
  });

  it('detects folders, Google Workspace docs, and export targets', () => {
    assert.equal(isDriveFolder(DRIVE_FOLDER_MIME), true);
    assert.equal(isGoogleWorkspaceDoc(DRIVE_FOLDER_MIME), false);
    assert.equal(isGoogleWorkspaceDoc('application/vnd.google-apps.document'), true);
    assert.equal(isGoogleWorkspaceDoc('application/pdf'), false);

    const docDefault = getWorkspaceExportTarget('application/vnd.google-apps.document');
    assert.equal(docDefault?.extension, 'docx');

    const docPdf = getWorkspaceExportTarget(
      'application/vnd.google-apps.document',
      true
    );
    assert.equal(docPdf?.mimeType, 'application/pdf');
    assert.equal(docPdf?.extension, 'pdf');

    const sheetDefault = getWorkspaceExportTarget(
      'application/vnd.google-apps.spreadsheet'
    );
    assert.equal(sheetDefault?.extension, 'xlsx');
  });

  it('classifies MIME types into readable Portuguese labels', () => {
    assert.deepEqual(classifyDriveMime(DRIVE_FOLDER_MIME), {
      kind: 'folder',
      label: 'Pasta',
    });
    assert.deepEqual(classifyDriveMime('application/pdf'), {
      kind: 'pdf',
      label: 'PDF',
    });
    assert.deepEqual(classifyDriveMime('image/png'), {
      kind: 'image',
      label: 'Imagem',
    });
    assert.deepEqual(classifyDriveMime('video/mp4'), {
      kind: 'video',
      label: 'Vídeo',
    });
  });

  it('calculates quota percentage and sanitizes download filenames', () => {
    assert.equal(formatDriveQuotaPercent(7.5 * 1e9, 15 * 1e9), 50);
    assert.equal(formatDriveQuotaPercent(20 * 1e9, 15 * 1e9), 100);
    assert.equal(formatDriveQuotaPercent(500, 0), null);

    assert.equal(
      sanitizeDownloadFilename('Edital: Concurso / 2026', 'pdf'),
      'Edital_ Concurso _ 2026.pdf'
    );
    assert.equal(sanitizeDownloadFilename('Resumo.pdf', 'pdf'), 'Resumo.pdf');
  });
});

describe('googleDriveOrganizer helpers', () => {
  const sampleFiles: DriveFile[] = [
    {
      id: 'f1',
      name: 'Relatorio.pdf',
      mimeType: 'application/pdf',
      size: '5000000',
      modifiedTime: '2026-05-01T12:00:00Z',
      md5Checksum: 'abc123',
    },
    {
      id: 'f2',
      name: 'Relatorio_copia.pdf',
      mimeType: 'application/pdf',
      size: '5000000',
      modifiedTime: '2026-04-01T12:00:00Z',
      md5Checksum: 'abc123',
    },
    {
      id: 'f3',
      name: 'Foto.png',
      mimeType: 'image/png',
      size: '250000',
      modifiedTime: '2026-05-02T12:00:00Z',
      md5Checksum: 'def456',
    },
    {
      id: 'dir1',
      name: 'Documentos',
      mimeType: DRIVE_FOLDER_MIME,
    },
  ];

  it('adapts DriveFile to LocalEntry cleanly', () => {
    const entry = driveFileToLocalEntry(sampleFiles[0], 'Meu Drive/Trabalho');
    assert.equal(entry.kind, 'file');
    assert.equal(entry.extension, 'pdf');
    assert.equal(entry.category, 'pdf');
    assert.equal(entry.size, 5_000_000);
    assert.equal(entry.parentPath, 'Meu Drive/Trabalho');

    const folderEntry = driveFileToLocalEntry(sampleFiles[3], 'Meu Drive');
    assert.equal(folderEntry.kind, 'directory');
  });

  it('filters by minimum size', () => {
    const filtered = filterDriveFilesByMinSize(sampleFiles, 1_000_000);
    assert.equal(filtered.length, 2);
    assert.ok(filtered.some((f) => f.id === 'f1'));
    assert.ok(filtered.some((f) => f.id === 'f2'));
    assert.ok(!filtered.some((f) => f.id === 'f3'));
  });

  it('finds exact MD5 duplicate groups and computes reclaimable bytes', () => {
    const groups = findDriveDuplicates(sampleFiles);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].files.length, 2);
    assert.equal(groups[0].reclaimableBytes, 5_000_000);
    // Most recently modified comes first so older copies can be safely trashed
    assert.equal(groups[0].files[0].id, 'f1');
  });

  it('groups files visually and computes storage breakdown', () => {
    const groups = groupDriveFilesVisually(sampleFiles, 'type');
    assert.ok(groups.length >= 2);
    const buckets = computeDriveStorageBreakdown(sampleFiles);
    const totalBytes = buckets.reduce((sum, b) => sum + b.bytes, 0);
    const totalFiles = buckets.reduce((sum, b) => sum + b.count, 0);
    assert.equal(totalBytes, 10_250_000);
    assert.equal(totalFiles, 3);
    assert.equal(buckets[0].kind, 'pdf');
    assert.equal(buckets[0].bytes, 10_000_000);
  });
});

describe('googleDriveBridge helpers', () => {
  it('identifies Google Drive virtual entry paths', () => {
    assert.equal(isDriveLocalEntryPath(`${GDRIVE_PATH_PREFIX}abc/doc.docx`), true);
    assert.equal(isDriveLocalEntryPath('Pasta/doc.docx'), false);
    assert.equal(isDriveLocalEntryPath(undefined), false);
  });

  it('creates valid blank document Files for Google Drive upload', async () => {
    const txt = await createBlankFileForDrive('txt', 'Anotacoes');
    assert.equal(txt.name, 'Anotacoes.txt');
    assert.ok(txt.size > 0);

    const md = await createBlankFileForDrive('md', 'Resumo.md');
    assert.equal(md.name, 'Resumo.md');

    const csv = await createBlankFileForDrive('csv', 'Tabela');
    assert.equal(csv.name, 'Tabela.csv');

    const docx = await createBlankFileForDrive('docx', 'Oficio');
    assert.equal(docx.name, 'Oficio.docx');
    assert.ok(docx.size > 0);

    const xlsx = await createBlankFileForDrive('xlsx', 'Orcamento');
    assert.equal(xlsx.name, 'Orcamento.xlsx');
    assert.ok(xlsx.size > 0);
  });
});

