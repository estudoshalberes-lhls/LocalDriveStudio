import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveListQuery,
  buildDriveOrderBy,
  classifyDriveMime,
  DRIVE_FOLDER_MIME,
  escapeDriveQueryValue,
  formatDriveQuotaPercent,
  getWorkspaceExportTarget,
  isDriveFolder,
  isGoogleWorkspaceDoc,
  sanitizeDownloadFilename,
} from '../src/services/googleDriveApi';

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
