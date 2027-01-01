import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  entryOpenIdentity,
  sameOpenEntry,
  upsertEditorTab,
} from '../src/utils/editorTabs';
import type { LocalEntry } from '../src/types/files';

const entry = (path: string, extension = 'pdf'): LocalEntry => ({
  path,
  parentPath: '',
  name: path.split('/').pop() ?? path,
  kind: 'file',
  extension,
  category: 'pdf',
  editorKind: 'pdf',
  size: 1,
  lastModified: 0,
  mimeType: '',
});

describe('abrir de novo foca o que já está aberto', () => {
  it('mesmo arquivo local com barras/caixa diferentes é a mesma guia', () => {
    assert.equal(
      entryOpenIdentity(entry('Biologia\\Trabalho.PDF')),
      entryOpenIdentity(entry('biologia/trabalho.pdf'))
    );
    const tabs = upsertEditorTab([entry('Biologia/Trabalho.pdf')], entry('biologia\\trabalho.pdf'));
    assert.equal(tabs.length, 1);
  });

  it('mesmo nome em caminho diferente abre guia separada', () => {
    const tabs = upsertEditorTab(
      [entry('Biologia/Trabalho.pdf')],
      entry('Matematica/Trabalho.pdf')
    );
    assert.equal(tabs.length, 2);
  });

  it('Google Drive: mesmo id é o mesmo arquivo, nome não importa', () => {
    assert.ok(
      sameOpenEntry(entry('gdrive://abc123/foto.jpg', 'jpg'), entry('gdrive://abc123/outra.jpg', 'jpg'))
    );
    assert.ok(
      !sameOpenEntry(entry('gdrive://abc123/foto.jpg', 'jpg'), entry('gdrive://xyz789/foto.jpg', 'jpg'))
    );
    const tabs = upsertEditorTab(
      [entry('gdrive://abc123/edital.pdf')],
      entry('gdrive://abc123/edital (1).pdf')
    );
    assert.equal(tabs.length, 1);
  });
});
