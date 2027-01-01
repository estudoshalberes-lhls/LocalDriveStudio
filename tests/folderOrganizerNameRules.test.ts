import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOrganizeGroups,
  matchNameRule,
  nameRuleWord,
  resolvePathTokens,
} from '../src/services/folderOrganizer';
import {
  buildWatchedRuleGroups,
  type WatchedFolderRule,
} from '../src/services/watchedFolders';
import type { CustomOrganizeRule, LocalEntry } from '../src/types/files';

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
  createdAt: new Date(2026, 11, 30, 23, 30).getTime(),
  mimeType: '',
  ...partial,
});

const named = (name: string, partial: Partial<LocalEntry> = {}): LocalEntry =>
  entry({
    name,
    path: name,
    extension: name.split('.').pop() ?? '',
    category: name.endsWith('.pdf') ? 'pdf' : 'other',
    ...partial,
  });

/** O exemplo do Leandro: livreto (PDF) → PDFs\Livretos. */
const livretoRule: CustomOrganizeRule = {
  id: 'nr-livreto',
  name: 'PDF + "livreto"',
  extensions: ['pdf'],
  namePattern: 'livreto',
  targetFolder: 'PDFs/Livretos',
};

const typeDate = {
  mode: 'type' as const,
  modes: ['type', 'date'] as Array<'type' | 'date'>,
  dateTemplate: 'iso-day' as const,
};

const byFolder = (groups: ReturnType<typeof buildOrganizeGroups>) =>
  Object.fromEntries(groups.map((g) => [g.folderName, g.files.map((f) => f.name)]));

describe('regra por nome (tipo + palavra → pasta)', () => {
  it('PDF + livreto vence o preset tipo+data; quem não casa segue o preset', () => {
    const groups = buildOrganizeGroups({
      entries: [named('livreto-pmal.pdf'), named('edital.pdf')],
      ...typeDate,
      nameRules: [livretoRule],
    });
    assert.deepEqual(byFolder(groups), {
      'PDFs/Livretos': ['livreto-pmal.pdf'],
      'PDFs/2026-12-30': ['edital.pdf'],
    });
    assert.equal(groups.find((g) => g.folderName === 'PDFs/Livretos')?.viaNameRule, true);
    assert.equal(groups.find((g) => g.folderName === 'PDFs/2026-12-30')?.viaNameRule, undefined);
  });

  it('não diferencia maiúsculas nem acentos, dos dois lados', () => {
    for (const name of ['LIVRETO.pdf', 'Livréto PM.pdf', 'meu-livreto.pdf']) {
      assert.equal(matchNameRule(named(name), [livretoRule])?.folderName, 'PDFs/Livretos', name);
    }
    const accented: CustomOrganizeRule = { ...livretoRule, namePattern: 'livréto' };
    assert.equal(matchNameRule(named('livreto.pdf'), [accented])?.folderName, 'PDFs/Livretos');
  });

  it('prioridade é a ordem da lista: a primeira regra que casa vence', () => {
    const pmRule: CustomOrganizeRule = {
      id: 'nr-pm',
      extensions: ['pdf'],
      namePattern: 'pmal',
      targetFolder: 'PDFs/PMAL',
    };
    const file = named('livreto-pmal.pdf');
    assert.equal(matchNameRule(file, [livretoRule, pmRule])?.folderName, 'PDFs/Livretos');
    assert.equal(matchNameRule(file, [pmRule, livretoRule])?.folderName, 'PDFs/PMAL');
  });

  it('tipo restringe: livreto que não é PDF não casa e segue o preset', () => {
    const groups = buildOrganizeGroups({
      entries: [named('livreto.docx', { category: 'document' })],
      ...typeDate,
      nameRules: [livretoRule],
    });
    assert.deepEqual(byFolder(groups), { 'Documentos Word/2026-12-30': ['livreto.docx'] });

    // Sem restrição de tipo, a palavra sozinha manda.
    const anyType: CustomOrganizeRule = { ...livretoRule, extensions: [] };
    assert.equal(matchNameRule(named('livreto.docx'), [anyType])?.folderName, 'PDFs/Livretos');
  });

  it('combinável com data: {data} é o dia do download/criação (ano-mês-dia)', () => {
    const withDate: CustomOrganizeRule = {
      ...livretoRule,
      targetFolder: 'PDFs/Livretos/{data}',
    };
    const downloaded = named('livreto.pdf', {
      createdAt: new Date(2026, 11, 30, 2, 0).getTime(),
      lastModified: new Date(2026, 11, 29, 20, 0).getTime(),
    });
    assert.equal(matchNameRule(downloaded, [withDate])?.folderName, 'PDFs/Livretos/2026-12-30');

    // Cópia em massa: criação muito depois da modificação perde (getDownloadDateMs).
    const bulkCopied = named('livreto.pdf', {
      createdAt: new Date(2026, 11, 30, 10, 0).getTime(),
      lastModified: new Date(2026, 10, 28, 21, 0).getTime(),
    });
    assert.equal(matchNameRule(bulkCopied, [withDate])?.folderName, 'PDFs/Livretos/2026-11-28');

    // Tipo\Palavra\ano-mês-dia montado só com tokens.
    const tokens: CustomOrganizeRule = { ...livretoRule, targetFolder: '{tipo}/{palavra}s/{data}' };
    assert.equal(matchNameRule(named('livreto.pdf'), [tokens])?.folderName, 'PDFs/Livretos/2026-12-30');
    assert.equal(nameRuleWord(livretoRule), 'Livreto');
    assert.equal(resolvePathTokens('{data}', entry({})), '2026-12-30');
    assert.equal(resolvePathTokens('X/{data}', entry({ lastModified: 0, createdAt: 0 })), 'X/Sem data');
  });

  it('regra sem palavra não dispara (não engole o preset) e já-no-destino é pulado', () => {
    const wordless: CustomOrganizeRule = { id: 'nr-x', extensions: ['pdf'], targetFolder: 'PDFs' };
    assert.equal(matchNameRule(named('edital.pdf'), [wordless]), null);

    const groups = buildOrganizeGroups({
      entries: [
        entry({ name: 'livreto.pdf', path: 'PDFs/Livretos/livreto.pdf', parentPath: 'PDFs/Livretos' }),
      ],
      ...typeDate,
      nameRules: [livretoRule],
    });
    assert.deepEqual(groups, []);
  });

  it('vale sobre achatar e não desmonta pasta de programa', () => {
    const flat = buildOrganizeGroups({
      entries: [
        named('livreto.pdf', { path: 'Estudos/livreto.pdf', parentPath: 'Estudos' }),
        named('resumo.md', { path: 'Estudos/resumo.md', parentPath: 'Estudos', category: 'text' }),
      ],
      mode: 'flatten',
      nameRules: [livretoRule],
    });
    assert.deepEqual(byFolder(flat), {
      'PDFs/Livretos': ['livreto.pdf'],
      '.': ['resumo.md'],
    });

    const guarded = buildOrganizeGroups({
      entries: [
        named('TinyTask.exe', { path: 'App/TinyTask.exe', parentPath: 'App' }),
        named('livreto.pdf', { path: 'App/livreto.pdf', parentPath: 'App' }),
      ],
      ...typeDate,
      protectProgramFolders: true,
      nameRules: [livretoRule],
    });
    assert.deepEqual(guarded, []);
  });

  it('legenda companheira segue o vídeo que casou a regra', () => {
    const aulaRule: CustomOrganizeRule = {
      id: 'nr-aula',
      extensions: ['mp4'],
      namePattern: 'aula',
      targetFolder: 'Vídeos/Aulas',
    };
    const groups = buildOrganizeGroups({
      entries: [named('aula-01.mp4'), named('aula-01.srt')],
      ...typeDate,
      keepCompanionsTogether: true,
      nameRules: [aulaRule],
    });
    assert.deepEqual(byFolder(groups), { 'Vídeos/Aulas': ['aula-01.mp4', 'aula-01.srt'] });
  });

  it('rotina automática (vigia): arquivo que chega com a palavra cai na pasta da regra', () => {
    const rule: WatchedFolderRule = {
      id: 'w-livreto',
      name: 'Automático: tipo+data',
      folderPath: 'Downloads',
      enabled: true,
      mode: 'type',
      modes: ['type', 'date'],
      extensionFormat: 'upper',
      dateTemplate: 'iso-day',
      baseSubfolder: '',
      operation: 'move',
      conflictMode: 'keep-both-numbered',
      customRules: [],
      nameRules: [livretoRule],
      createdAt: 1,
      existing: [],
    };
    const inDownloads = (name: string) =>
      named(name, { path: `Downloads/${name}`, parentPath: 'Downloads' });
    const groups = buildWatchedRuleGroups(rule, [
      inDownloads('LIVRETO-novo.pdf'),
      inDownloads('edital.pdf'),
      inDownloads('livreto.docx'),
    ]);
    assert.deepEqual(byFolder(groups), {
      'PDFs/Livretos': ['LIVRETO-novo.pdf'],
      'PDFs/2026-12-30': ['edital.pdf'],
      'Documentos Word/2026-12-30': ['livreto.docx'],
    });
  });
});
