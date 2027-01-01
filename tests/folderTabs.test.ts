import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deduplicateFolderTabs,
  findFolderTab,
  normalizeTabPath,
} from '../src/utils/folderTabs';
import type { ExplorerTab } from '../src/types/files';

const tab = (patch: Partial<ExplorerTab>): ExplorerTab => ({
  id: 'tab-x',
  title: 'Pasta',
  workspaceId: 'ws-1',
  workspaceName: 'HD',
  section: 'drive',
  path: 'Biologia',
  filter: 'all',
  tagId: null,
  history: [],
  historyIdx: 0,
  ...patch,
});

test('normalização: barras do Windows, repetidas, finais e caixa', () => {
  assert.equal(normalizeTabPath('Biologia\\Celulas\\'), 'biologia/celulas');
  assert.equal(normalizeTabPath('/BIOLOGIA//Celulas/'), 'biologia/celulas');
  assert.equal(normalizeTabPath(' ./Biologia/./Celulas '), 'biologia/celulas');
  assert.equal(normalizeTabPath(''), '');
});

test('mesma pasta com caixa/barras diferentes é a mesma aba', () => {
  const tabs = [tab({ id: 'a', path: 'Biologia/Celulas' })];
  const found = findFolderTab(tabs, {
    workspaceId: 'ws-1',
    section: 'drive',
    path: 'biologia\\CELULAS\\',
  });
  assert.equal(found?.id, 'a');
});

test('pastas de mesmo nome em caminhos diferentes são abas distintas', () => {
  const tabs = [
    tab({ id: 'a', path: 'Biologia/Provas' }),
    tab({ id: 'b', path: 'Quimica/Provas' }),
  ];
  assert.equal(deduplicateFolderTabs(tabs).length, 2);
  assert.equal(
    findFolderTab(tabs, { workspaceId: 'ws-1', section: 'drive', path: 'Quimica/Provas' })?.id,
    'b'
  );
});

test('mesma pasta em outro HD ou outra seção não mistura', () => {
  const tabs = [tab({ id: 'a', path: 'Biologia' })];
  assert.equal(
    findFolderTab(tabs, { workspaceId: 'ws-2', section: 'drive', path: 'Biologia' }),
    undefined
  );
  assert.equal(
    findFolderTab(tabs, { workspaceId: 'ws-1', section: 'favorites', path: 'Biologia' }),
    undefined
  );
});

test('filtro diferente na mesma pasta não duplica a aba', () => {
  const tabs = [
    tab({ id: 'a', path: 'Biologia', filter: 'all' }),
    tab({ id: 'b', path: 'biologia', filter: 'document' }),
  ];
  const deduped = deduplicateFolderTabs(tabs);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'a');
});

test('dedupe mantém a fixada, senão a ativa, e fixadas primeiro', () => {
  const tabs = [
    tab({ id: 'solto', path: 'Biologia' }),
    tab({ id: 'fixada', path: 'BIOLOGIA', pinned: true }),
    tab({ id: 'outra', path: 'Quimica' }),
  ];
  const deduped = deduplicateFolderTabs(tabs);
  assert.deepEqual(deduped.map((t) => t.id), ['fixada', 'outra']);
  assert.equal(deduped[0].pinned, true);

  const active = deduplicateFolderTabs(
    [tab({ id: 'a', path: 'Biologia' }), tab({ id: 'b', path: 'biologia' })],
    'b'
  );
  assert.deepEqual(active.map((t) => t.id), ['b']);
});
