import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOrganizeGroups,
  getDateFolderName,
  getDownloadDateMs,
  getOrganizeTypeFolderName,
  ORGANIZE_PRESETS,
} from '../src/services/folderOrganizer';
import type { LocalEntry } from '../src/types/files';

const entry = (partial: Partial<LocalEntry>): LocalEntry => ({
  path: 'arquivo.pdf',
  parentPath: '',
  name: 'arquivo.pdf',
  kind: 'file',
  extension: 'pdf',
  category: 'pdf',
  editorKind: 'unsupported',
  size: 10,
  lastModified: new Date(2026, 11, 30, 23, 30).getTime(),
  mimeType: '',
  ...partial,
});

describe('organizar por tipo e data (ano-mês-dia)', () => {
  it('preset existe com conflito numerado e proteção de programas', () => {
    const preset = ORGANIZE_PRESETS.find((p) => p.id === 'preset-type-iso-day');
    assert.ok(preset);
    assert.equal(preset.label, 'Por tipo e data (ano-mês-dia)');
    assert.deepEqual(preset.modes, ['type', 'date']);
    assert.equal(preset.dateTemplate, 'iso-day');
    assert.equal(preset.conflictMode, 'keep-both-numbered');
    assert.equal(preset.protectProgramFolders, true);
  });

  it('data numa pasta só, no fuso local', () => {
    assert.equal(getDateFolderName(entry({}), 'iso-day'), '2026-12-30');
  });

  it('criação manda; cópia em massa posterior perde para a modificação', () => {
    const downloaded = entry({
      createdAt: new Date(2026, 11, 30, 2, 0).getTime(),
      lastModified: new Date(2026, 11, 29, 20, 0).getTime(),
    });
    assert.equal(getDateFolderName(downloaded, 'iso-day'), '2026-12-30');

    const bulkCopied = entry({
      createdAt: new Date(2026, 11, 13, 10, 0).getTime(),
      lastModified: new Date(2026, 10, 28, 21, 0).getTime(),
    });
    assert.equal(getDownloadDateMs(bulkCopied), bulkCopied.lastModified);
    assert.equal(getDateFolderName(bulkCopied, 'iso-day'), '2026-11-28');

    // Sem criação (web): usa a modificação.
    assert.equal(getDateFolderName(entry({ createdAt: 0 }), 'iso-day'), '2026-12-30');
  });

  it('classifica nas categorias dele e mantém EDITAIS temática', () => {
    assert.equal(getOrganizeTypeFolderName(entry({})), 'PDFs');
    assert.equal(
      getOrganizeTypeFolderName(
        entry({ name: 'backup.rar', path: 'backup.rar', extension: 'rar', category: 'other' })
      ),
      'Compactados'
    );
    assert.equal(
      getOrganizeTypeFolderName(
        entry({ path: 'EDITAIS/SIMULADO/prova.pdf', parentPath: 'EDITAIS/SIMULADO' })
      ),
      'EDITAIS/SIMULADO'
    );
  });

  it('plano Tipo/ano-mês-dia sem desmontar pasta de programa', () => {
    const groups = buildOrganizeGroups({
      entries: [
        entry({}),
        entry({
          name: 'foto.png',
          path: 'foto.png',
          extension: 'png',
          category: 'media',
          lastModified: new Date(2026, 11, 29).getTime(),
        }),
        entry({
          name: 'TinyTask.exe',
          path: 'TinyTaskPortable/App/TinyTask.exe',
          parentPath: 'TinyTaskPortable/App',
          extension: 'exe',
          category: 'other',
        }),
        entry({
          name: 'config.ini',
          path: 'TinyTaskPortable/Data/config.ini',
          parentPath: 'TinyTaskPortable/Data',
          extension: 'ini',
          category: 'text',
        }),
      ],
      mode: 'type',
      modes: ['type', 'date'],
      dateTemplate: 'iso-day',
      protectProgramFolders: true,
    });
    assert.deepEqual(
      groups.map((g) => g.folderName).sort(),
      ['Imagens/2026-12-29', 'PDFs/2026-12-30']
    );
  });

  it('arquivo já no destino não entra no plano', () => {
    const groups = buildOrganizeGroups({
      entries: [
        entry({ path: 'PDFs/2026-12-30/arquivo.pdf', parentPath: 'PDFs/2026-12-30' }),
      ],
      mode: 'type',
      modes: ['type', 'date'],
      dateTemplate: 'iso-day',
    });
    assert.deepEqual(groups, []);
  });
});
