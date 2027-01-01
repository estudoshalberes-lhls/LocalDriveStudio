import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileIconSpec, specialFolderKind } from '../src/utils/fileIcons';

describe('fileIconSpec', () => {
  it('mapeia cada extensão para o seu tipo de ícone', () => {
    const cases: Array<[string, string]> = [
      ['pdf', 'pdf'],
      ['mkv', 'video'],
      ['mp4', 'video'],
      ['heic', 'image'],
      ['jpg', 'image'],
      ['rar', 'archive'],
      ['zip', 'archive'],
      ['xlsx', 'spreadsheet'],
      ['docx', 'document'],
      ['txt', 'text'],
      ['ts', 'code'],
      ['mp3', 'audio'],
      ['exe', 'program'],
      ['msi', 'installer'],
      ['pptx', 'presentation'],
      ['epub', 'book'],
      ['ttf', 'font'],
      ['sqlite', 'database'],
    ];
    for (const [ext, kind] of cases) {
      assert.equal(fileIconSpec(ext).kind, kind, ext);
    }
  });

  it('extensão desconhecida ou vazia cai no ícone genérico', () => {
    assert.equal(fileIconSpec('xyzabc').kind, 'generic');
    assert.equal(fileIconSpec('').kind, 'generic');
    assert.equal(fileIconSpec('').label, '');
  });

  it('etiqueta em maiúsculas, sem ponto e com no máximo 5 letras', () => {
    assert.equal(fileIconSpec('pdf').label, 'PDF');
    assert.equal(fileIconSpec('.MkV').label, 'MKV');
    assert.equal(fileIconSpec('xlsx').label, 'XLSX');
    assert.equal(fileIconSpec('appimage').label, 'APPIM');
  });

  it('cada tipo tem o seu acento de cor', () => {
    assert.equal(fileIconSpec('pdf').accent, '#d0392b');
    assert.equal(fileIconSpec('xlsx').accent, '#1f8a4f');
    assert.equal(fileIconSpec('docx').accent, '#2a5bd7');
    assert.equal(fileIconSpec('mp3').accent, '#8a4fc7');
    assert.notEqual(fileIconSpec('pdf').accent, fileIconSpec('mkv').accent);
  });
});

describe('specialFolderKind', () => {
  it('reconhece as pastas especiais, com e sem acento', () => {
    assert.equal(specialFolderKind('Downloads'), 'downloads');
    assert.equal(specialFolderKind('Vídeos'), 'videos');
    assert.equal(specialFolderKind('videos'), 'videos');
    assert.equal(specialFolderKind('Imagens'), 'images');
    assert.equal(specialFolderKind('Documentos'), 'documents');
    assert.equal(specialFolderKind('Músicas'), 'music');
    assert.equal(specialFolderKind('Acesso rápido'), 'quick-access');
    assert.equal(specialFolderKind('Prateleira'), 'shelf');
    assert.equal(specialFolderKind('Área de Trabalho'), 'desktop');
  });

  it('pasta comum não é especial', () => {
    assert.equal(specialFolderKind('Biologia'), null);
    assert.equal(specialFolderKind(''), null);
    assert.equal(specialFolderKind('Meus Downloads 2026'), null);
  });
});
