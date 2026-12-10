import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FILTER,
  INBOX,
  activeBoard,
  allShiftSchedules,
  cardsByDay,
  cardsInColumn,
  computeSwapBalances,
  copyCard,
  createDefaultData,
  createSpacedReviews,
  examProgress,
  examShiftConflict,
  isShiftDay,
  matchesFilter,
  monthGrid,
  moveCard,
  moveColumn,
  newCard,
  occurrencesInRange,
  parseOrganizerData,
  postShiftOnDay,
  mergeOrganizer,
  addSwap,
  applyAutomations,
  cardFromTemplate,
  organizerSearchIndex,
  schedulesCsv,
  searchOrganizer,
  setShiftSchedules,
  shiftHours,
  shiftSummary,
  shiftsCsv,
  studyStreakDays,
  suggestWeeklyStudyBlocks,
  templateFromCard,
  upcomingReminders,
  prefersDarkText,
  shiftDaysInRange,
  sortedColumns,
  collectEditalDates,
  editalEffectiveDates,
  editalNextExamDate,
  editalProgress,
  isEditalConcluded,
  parseEditalPointsText,
  searchEditalPoints,
  toIcs,
  toggleShiftDay,
  upsertCard,
  weekDays,
  type OrgEdital,
  type OrgExam,
  type ShiftSchedule,
  type StudySubject,
} from '../src/utils/organizer';

describe('organizador: datas', () => {
  it('monta a grade do mês começando no domingo', () => {
    const g = monthGrid(2026, 11);
    assert.equal(g.length, 42);
    assert.equal(g[0], '2026-11-29');
    assert.deepEqual(weekDays('2026-12-04'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('repete por dia, semana, mês e ano', () => {
    assert.deepEqual(occurrencesInRange({ date: '2026-12-01', repeat: 'weekly' }, '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);
    assert.deepEqual(occurrencesInRange({ date: '2026-01-31', repeat: 'monthly' }, '2026-02-01', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
    assert.deepEqual(occurrencesInRange({ date: '2024-02-29', repeat: 'yearly' }, '2023-01-01', '2027-12-31'), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28']);
    assert.deepEqual(occurrencesInRange({ date: '2026-11-29', endDate: '2026-12-02', repeat: 'none' }, '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-02']);
  });

  it('agrupa os cartões por dia em ordem de horário', () => {
    const b = createDefaultData().boards[0];
    const col = b.columns[0].id;
    const cards = [
      newCard(b.id, col, { title: 'Prova', date: '2026-12-10', time: '14:00' }),
      newCard(b.id, col, { title: 'Café', date: '2026-12-10', time: '08:30' }),
      newCard(b.id, col, { title: 'Sem hora', date: '2026-12-10' }),
    ];
    assert.deepEqual(cardsByDay(cards, '2026-12-01', '2026-12-31').get('2026-12-10')!.map((x) => x.title), ['Café', 'Prova', 'Sem hora']);
  });
});

describe('organizador: plantões', () => {
  // Semana 1: seg/qua/sex; semana 2: ter/qui — começando na semana de 30/11/2026.
  const s: ShiftSchedule = { enabled: true, name: 'Plantão', cycleStart: '2026-11-30', weeks: [[1, 3, 5], [2, 4]], extra: [], skip: [], color: 'violet', swaps: [] };

  it('alterna as semanas da escala', () => {
    const days = [...shiftDaysInRange(s, '2026-11-29', '2026-12-19')];
    assert.deepEqual(days, ['2026-11-30', '2026-12-02', '2026-12-04', '2026-12-08', '2026-12-10', '2026-12-14', '2026-12-16', '2026-12-18']);
    assert.equal(isShiftDay(s, '2026-11-23'), false, 'antes do início não há plantão');
    assert.equal(isShiftDay({ ...s, until: '2026-12-05' }, '2026-12-08'), false, 'respeita a data final');
    assert.equal(isShiftDay({ ...s, enabled: false }, '2026-11-30'), false);
  });

  it('marca e desmarca dias avulsos (trocas, folgas)', () => {
    let x = toggleShiftDay(s, '2026-12-02'); // dia da escala → folga
    assert.equal(isShiftDay(x, '2026-12-02'), false);
    x = toggleShiftDay(x, '2026-12-02'); // volta
    assert.equal(isShiftDay(x, '2026-12-02'), true);
    x = toggleShiftDay(x, '2026-12-06'); // domingo fora da escala → plantão extra
    assert.equal(isShiftDay(x, '2026-12-06'), true);
    // Só dias marcados, sem escala
    const manual = toggleShiftDay({ ...s, enabled: false }, '2026-12-25');
    assert.equal(isShiftDay(manual, '2026-12-25'), true);
  });

  it('exporta plantões noturnos para a agenda (.ics)', () => {
    const data = { ...createDefaultData(), shifts: { ...s, startTime: '19:00', endTime: '07:00' } };
    const ics = toIcs(data, new Date('2026-12-01T12:00:00Z'));
    assert.match(ics, /UID:plantao-20261202@localdrive\r\nDTSTAMP:[^\r]+\r\nDTSTART:20261202T190000\r\nDTEND:20261203T070000/);
  });
});

describe('organizador: quadros e cartões', () => {
  it('move cartões entre listas, quadros e a caixa de entrada', () => {
    let data = createDefaultData(1);
    const b = activeBoard(data);
    const [todo, doing] = sortedColumns(b);
    for (const t of ['A', 'B', 'C']) data = upsertCard(data, newCard(b.id, todo.id, { title: t }), 1);
    const [a, , c] = cardsInColumn(data, b.id, todo.id);
    data = moveCard(data, c.id, b.id, todo.id, 0);
    assert.deepEqual(cardsInColumn(data, b.id, todo.id).map((x) => x.title), ['C', 'A', 'B']);
    data = moveCard(data, a.id, b.id, doing.id, 0);
    assert.deepEqual(cardsInColumn(data, b.id, doing.id).map((x) => x.title), ['A']);
    data = moveCard(data, a.id, '', INBOX, 0);
    assert.equal(data.cards.find((x) => x.id === a.id)!.boardId, '');
    assert.deepEqual(cardsInColumn(data, '', INBOX).map((x) => x.title), ['A']);
  });

  it('reordena listas e copia cartões', () => {
    let data = createDefaultData(1);
    const b = activeBoard(data);
    const [todo, , done] = sortedColumns(b);
    data = moveColumn(data, b.id, done.id, 0);
    assert.deepEqual(sortedColumns(activeBoard(data)).map((c) => c.title), ['Feito', 'A fazer', 'Fazendo']);
    data = upsertCard(data, newCard(b.id, todo.id, { title: 'Original', checklist: [{ id: 'x', text: 'item', done: false }] }));
    const orig = data.cards[0];
    data = copyCard(data, orig.id);
    const list = cardsInColumn(data, b.id, todo.id);
    assert.deepEqual(list.map((x) => x.title), ['Original', 'Original (cópia)']);
    assert.notEqual(list[1].checklist[0].id, 'x');
  });

  it('filtra por texto, status, prazo e etiquetas', () => {
    const today = '2026-12-04';
    const names = new Map([['urgente', 'Urgente']]);
    const card = newCard('b', 'c', { title: 'Pagar luz', date: '2026-12-03', labelIds: ['urgente'] });
    assert.equal(matchesFilter(card, { ...EMPTY_FILTER, text: 'urgente' }, names, today), true);
    assert.equal(matchesFilter(card, { ...EMPTY_FILTER, due: ['overdue'] }, names, today), true);
    assert.equal(matchesFilter(card, { ...EMPTY_FILTER, due: ['week'] }, names, today), false);
    assert.equal(matchesFilter({ ...card, done: true }, { ...EMPTY_FILTER, status: 'open' }, names, today), false);
    assert.equal(matchesFilter(card, { ...EMPTY_FILTER, noLabels: true }, names, today), false);
    assert.equal(matchesFilter(newCard('b', 'c', { title: 'x' }), { ...EMPTY_FILTER, due: ['none'] }, names, today), true);
  });

  it('converte o arquivo da versão anterior sem perder nada', () => {
    const v1 = {
      version: 1,
      columns: [
        { id: 'todo', title: 'A fazer', order: 0 },
        { id: 'done', title: 'Feito', order: 1, isDone: true },
      ],
      labels: [{ id: 'l', name: 'Casa', color: 'nope' }],
      cards: [
        { id: '1', columnId: 'todo', title: 'Ok', date: '2026-12-01', time: '25:00', repeat: 'weekly', labelIds: ['l', 'zz'] },
        { id: '2', columnId: 'done', title: 'Feito antes', date: 'ontem', repeat: 'yearly' },
        'lixo',
      ],
    };
    const d = parseOrganizerData(v1);
    assert.equal(d.version, 2);
    assert.equal(d.boards.length, 1);
    assert.deepEqual(sortedColumns(d.boards[0]).map((c) => c.title), ['A fazer', 'Feito']);
    assert.equal(d.cards.length, 2);
    assert.equal(d.cards[0].boardId, d.boards[0].id);
    assert.equal(d.cards[0].time, undefined);
    assert.deepEqual(d.cards[0].labelIds, ['l']);
    assert.equal(d.cards[1].done, true, 'cartões da coluna "feito" viram concluídos');
    assert.equal(d.cards[1].repeat, 'none');
    assert.equal(d.labels[0].color, 'slate');
    assert.equal(d.shifts.enabled, false);
    assert.equal(parseOrganizerData(null).boards.length, 1);
  });
});

describe('cores e imagens personalizadas', () => {
  it('mantém cores livres (#hex) e descarta valores inválidos', () => {
    const base = createDefaultData();
    const raw = JSON.parse(JSON.stringify(base));
    raw.labels[0].color = '#12ab9F';
    raw.labels[1].color = 'url(javascript:alert(1))';
    raw.boards[0].background = '#fafafa';
    raw.boards[0].columns[0].color = '#000000';
    const d = parseOrganizerData(raw);
    assert.equal(d.labels[0].color, '#12ab9f');
    assert.notEqual(d.labels[1].color, 'url(javascript:alert(1))');
    assert.equal(d.boards[0].background, '#fafafa');
    assert.equal(d.boards[0].columns[0].color, '#000000');
  });

  it('guarda caminhos de imagem só dentro da pasta do organizador', () => {
    const base = createDefaultData();
    const raw = JSON.parse(JSON.stringify(base));
    raw.boards[0].backgroundImage = 'anexos/fundo-x/foto.jpg';
    raw.cards = [{ ...newCard(base.boards[0].id, base.boards[0].columns[0].id, { title: 'A' }), coverImage: '../../segredo.png' }];
    const d = parseOrganizerData(raw);
    assert.equal(d.boards[0].backgroundImage, 'anexos/fundo-x/foto.jpg');
    assert.equal(d.cards[0].coverImage, undefined);
  });

  it('escolhe texto escuro em fundos claros', () => {
    assert.equal(prefersDarkText('#ffffff'), true);
    assert.equal(prefersDarkText('#fde047'), true);
    assert.equal(prefersDarkText('#000000'), false);
    assert.equal(prefersDarkText('#1e3a8a'), false);
  });
});

describe('plantões: horas, valores e trocas', () => {
  const base: ShiftSchedule = { enabled: true, name: 'Plantão', cycleStart: '2026-11-30', weeks: [[1, 3, 5], [2, 4]], extra: [], skip: [], color: 'violet', swaps: [], startTime: '19:00', endTime: '07:00', rate: 850.5 };

  it('conta horas atravessando a meia-noite', () => {
    assert.equal(shiftHours(base), 12);
    assert.equal(shiftHours({ startTime: '07:00', endTime: '19:00' }), 12);
    assert.equal(shiftHours({ startTime: '07:00', endTime: '07:00' }), 24);
    assert.equal(shiftHours({}), 0);
  });

  it('resume a semana com valor e trocas', () => {
    // 30/11 (seg) a 06/12: seg, qua, sex = 3 plantões
    let s = base;
    assert.deepEqual(shiftSummary(s, '2026-11-30', '2026-12-06').count, 3);
    s = addSwap(s, { gave: '2026-12-02', took: '2026-12-05', with: 'Ana' });
    const sum = shiftSummary(s, '2026-11-30', '2026-12-06');
    assert.deepEqual(sum.days, ['2026-11-30', '2026-12-04', '2026-12-05']);
    assert.equal(sum.hours, 36);
    assert.equal(sum.total, 2551.5);
    assert.equal(sum.swapsGiven, 1);
    assert.equal(sum.swapsTaken, 1);
    const csv = shiftsCsv(s, '2026-11-30', '2026-12-06');
    assert.match(csv, /05\/12\/2026;Sábado;19:00;07:00;12;850,50;Troca com Ana/);
    assert.match(csv, /Total;3 plantões;;;36;2551,50;/);
  });

  it('lê trocas, valor e lembrete do arquivo', () => {
    const d = parseOrganizerData({ ...createDefaultData(), shifts: { ...base, reminder: 720, swaps: [{ gave: '2026-12-02', with: 'Ana' }, { with: 'nada' }] } });
    assert.equal(d.shifts.rate, 850.5);
    assert.equal(d.shifts.reminder, 720);
    assert.equal(d.shifts.swaps.length, 1);
  });
});

describe('lembretes', () => {
  it('avisa cartões e plantões no horário certo, uma chave por ocorrência', () => {
    const data = createDefaultData();
    const b = data.boards[0];
    const now = new Date(2026, 11, 4, 8, 0).getTime();
    data.cards = [
      newCard(b.id, b.columns[0].id, { title: 'Prova', date: '2026-12-04', time: '14:00', reminder: 60 }),
      newCard(b.id, b.columns[0].id, { title: 'Sem hora', date: '2026-12-05', reminder: 0 }),
      newCard(b.id, b.columns[0].id, { title: 'Feito', date: '2026-12-04', time: '14:00', reminder: 0, done: true }),
      newCard(b.id, b.columns[0].id, { title: 'Sem lembrete', date: '2026-12-04', time: '14:00' }),
    ];
    data.shifts = { ...data.shifts, enabled: true, cycleStart: '2026-11-30', weeks: [[1, 3, 5], [2, 4]], startTime: '19:00', reminder: 720 };
    const r = upcomingReminders(data, now, 2);
    const prova = r.find((x) => x.title === 'Prova')!;
    assert.equal(prova.at, new Date(2026, 11, 4, 13, 0).getTime());
    assert.equal(r.find((x) => x.title === 'Sem hora')!.at, new Date(2026, 11, 5, 9, 0).getTime());
    assert.ok(!r.some((x) => x.title === 'Feito' || x.title === 'Sem lembrete'));
    // sexta 04/12 é plantão (semana 1): aviso 12h antes das 19:00
    assert.ok(r.some((x) => x.key === 's:2026-12-04:720' && x.at === new Date(2026, 11, 4, 7, 0).getTime()));
  });
});

describe('automações e modelos', () => {
  it('marca como feito na lista Feito, arquiva depois de N dias e move atrasados', () => {
    let data = createDefaultData();
    const b = data.boards[0];
    const [todo, doing, done] = b.columns;
    data.boards = [{ ...b, automations: { doneListId: done.id, archiveDoneDays: 7, overdueListId: doing.id } }];
    const t0 = new Date(2026, 11, 4, 12).getTime();
    data.cards = [
      newCard(b.id, done.id, { title: 'Movido para Feito' }),
      newCard(b.id, todo.id, { title: 'Atrasado', date: '2026-12-01' }),
      newCard(b.id, todo.id, { title: 'Futuro', date: '2026-12-20' }),
    ];
    data = applyAutomations(data, t0);
    const get = (t: string) => data.cards.find((c) => c.title === t)!;
    assert.equal(get('Movido para Feito').done, true);
    assert.equal(get('Atrasado').columnId, doing.id);
    assert.equal(get('Futuro').columnId, todo.id);
    assert.equal(applyAutomations(data, t0 + 1000), data, 'sem mudanças, mesmo objeto');
    data = applyAutomations(data, t0 + 8 * 86400000);
    assert.equal(get('Movido para Feito').archived, true);
  });

  it('upsertCard registra quando foi concluído', () => {
    const data = createDefaultData();
    const b = data.boards[0];
    const c = newCard(b.id, b.columns[0].id, { title: 'X' });
    let d = upsertCard(data, c, 1000);
    d = upsertCard(d, { ...d.cards[0], done: true }, 2000);
    assert.equal(d.cards[0].doneAt, 2000);
    d = upsertCard(d, { ...d.cards[0], done: false }, 3000);
    assert.equal(d.cards[0].doneAt, undefined);
  });

  it('cria cartão a partir de modelo', () => {
    const data = createDefaultData();
    const b = data.boards[0];
    const card = newCard(b.id, b.columns[0].id, { title: 'Checklist de plantão', labelIds: ['trabalho'], checklist: [{ id: '1', text: 'Mochila', done: true }] });
    const t = templateFromCard(card);
    const c2 = cardFromTemplate(t, b.id, b.columns[1].id, { date: '2026-12-05' });
    assert.equal(c2.title, 'Checklist de plantão');
    assert.deepEqual(c2.checklist.map((i) => [i.text, i.done]), [['Mochila', false]]);
    assert.equal(c2.columnId, b.columns[1].id);
    const parsed = parseOrganizerData({ ...data, templates: [t, { name: 'Ruim', labelIds: ['nao-existe'] }] });
    assert.equal(parsed.templates.length, 2);
    assert.deepEqual(parsed.templates[1].labelIds, []);
  });
});

describe('busca global no organizador', () => {
  it('encontra por título, descrição e checklist, sem acentos', () => {
    const data = createDefaultData();
    const b = data.boards[0];
    data.cards = [
      newCard(b.id, b.columns[0].id, { title: 'Reunião com coordenação', date: '2026-12-10' }),
      newCard(b.id, b.columns[0].id, { title: 'Compras', checklist: [{ id: '1', text: 'Café', done: false }] }),
      newCard(b.id, b.columns[0].id, { title: 'Arquivado reuniao', archived: true }),
    ];
    const idx = organizerSearchIndex(data);
    assert.deepEqual(searchOrganizer(idx, 'reuniao').map((e) => e.title), ['Reunião com coordenação']);
    assert.deepEqual(searchOrganizer(idx, 'cafe').map((e) => e.title), ['Compras']);
    assert.equal(searchOrganizer(idx, 'reuniao')[0].where, 'Meu quadro › A fazer');
  });
});

describe('juntar versões do computador e do celular', () => {
  it('mantém a edição mais nova de cada cartão e os criados nos dois lados', () => {
    const base = createDefaultData(1000);
    const b = base.boards[0];
    const a = newCard(b.id, b.columns[0].id, { title: 'A', updatedAt: 1000, createdAt: 1000 });
    const del = newCard(b.id, b.columns[0].id, { title: 'Apagar', updatedAt: 1000, createdAt: 1000 });
    base.cards = [a, del];
    const pc: typeof base = { ...base, updatedAt: 3000, cards: [{ ...a, title: 'A (pc)', updatedAt: 3000 }, newCard(b.id, b.columns[0].id, { title: 'Novo pc', createdAt: 2500, updatedAt: 2500 })] };
    const phone: typeof base = { ...base, updatedAt: 2000, cards: [{ ...a, title: 'A (cel)', updatedAt: 2000 }, del, newCard(b.id, b.columns[0].id, { title: 'Novo cel', createdAt: 2000, updatedAt: 2000 })] };
    const m = mergeOrganizer(pc, phone, 1000);
    assert.deepEqual(m.cards.map((c) => c.title).sort(), ['A (pc)', 'Novo cel', 'Novo pc']);
    assert.equal(m.updatedAt, 3000);
  });
});

describe('organizador acadêmico e escalas múltiplas (sem financeiro)', () => {
  const nightShift: ShiftSchedule = {
    id: 's-night',
    enabled: true,
    name: 'Noturno UTI',
    location: 'Hospital Central',
    kind: 'noturno',
    cycleStart: '2026-11-30',
    weeks: [[1, 3]], // seg (30/11) e qua (02/12)
    extra: [],
    skip: [],
    color: 'violet',
    swaps: [],
    startTime: '19:00',
    endTime: '07:00',
    postShiftRest: true,
  };
  const dayShift: ShiftSchedule = {
    id: 's-day',
    enabled: true,
    name: 'Diurno PS',
    location: 'UPA Norte',
    kind: 'diurno',
    cycleStart: '2026-11-30',
    weeks: [[5]], // sex (04/12)
    extra: [],
    skip: [],
    color: 'blue',
    swaps: [],
    startTime: '07:00',
    endTime: '19:00',
    postShiftRest: false,
  };

  it('detecta pós-plantão, conflitos com provas e exporta schedulesCsv sem colunas financeiras', () => {
    const schedules = [nightShift, dayShift];
    // 30/11 é plantão noturno -> 01/12 é pós-plantão
    assert.equal(postShiftOnDay(schedules, '2026-12-01')?.name, 'Noturno UTI');
    // 04/12 é diurno sem postShiftRest -> 05/12 não é pós-plantão
    assert.equal(postShiftOnDay(schedules, '2026-12-05'), null);

    const examOnShift: OrgExam = {
      id: 'ex1',
      title: 'Prova de Clínica',
      date: '2026-12-04',
      status: 'agendada',
      topics: [
        { id: 't1', title: 'Cardio', mastery: 'dominado', questionsDone: 20, questionsCorrect: 18 },
        { id: 't2', title: 'Pneumo', mastery: 'estudado', questionsDone: 10, questionsCorrect: 7 },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    };
    const conflictDirect = examShiftConflict(examOnShift, schedules);
    assert.equal(conflictDirect?.kind, 'mesmo_dia');
    assert.equal(conflictDirect?.shiftName, 'Diurno PS');

    const conflictPost = examShiftConflict({ ...examOnShift, date: '2026-12-01' }, schedules);
    assert.equal(conflictPost?.kind, 'pos_plantao');
    assert.equal(conflictPost?.shiftName, 'Noturno UTI');

    const prog = examProgress(examOnShift);
    assert.equal(prog.total, 2);
    assert.equal(prog.mastered, 1);
    assert.equal(prog.accuracyPct, 83);
    assert.ok(prog.pct > 50);

    const csv = schedulesCsv(schedules, '2026-11-30', '2026-12-06');
    assert.match(csv, /Noturno UTI;Hospital Central;Noturno/);
    assert.match(csv, /Diurno PS;UPA Norte;Diurno/);
    assert.doesNotMatch(csv, /R\$|Valor/i);
  });

  it('calcula saldo de trocas por colega, revisões espaçadas, sequência e sugestão de cronograma', () => {
    const sWithSwaps: ShiftSchedule = {
      ...nightShift,
      swaps: [
        { id: 'w1', gave: '2026-12-02', with: 'Ana', createdAt: 1 },
        { id: 'w2', took: '2026-12-06', with: 'Ana', createdAt: 2 },
        { id: 'w3', took: '2026-12-07', with: 'Ana', createdAt: 3 },
        { id: 'w4', gave: '2026-12-09', with: 'Carlos', createdAt: 4 },
      ],
    };
    const balances = computeSwapBalances([sWithSwaps]);
    const ana = balances.find((b) => b.person === 'Ana')!;
    const carlos = balances.find((b) => b.person === 'Carlos')!;
    assert.equal(ana.net, 1); // pegou 2, passou 1 -> Ana te deve 1
    assert.equal(carlos.net, -1); // passou 1, pegou 0 -> você deve 1

    let seq = 0;
    const gen = () => `id-${++seq}`;
    const reviews = createSpacedReviews('Sepse', '2026-12-01', gen, { subjectId: 'sub1' });
    assert.deepEqual(
      reviews.map((r) => [r.intervalDays, r.dueDate]),
      [
        [1, '2026-12-02'],
        [7, '2026-12-08'],
        [15, '2026-12-16'],
        [30, '2026-12-31'],
      ]
    );

    const streak = studyStreakDays(
      [
        { id: '1', date: '2026-12-04', minutes: 50, mode: 'pomodoro', createdAt: 1 },
        { id: '2', date: '2026-12-03', minutes: 25, mode: 'pomodoro', createdAt: 1 },
        { id: '3', date: '2026-12-02', minutes: 30, mode: 'livre', createdAt: 1 },
      ],
      '2026-12-04'
    );
    assert.equal(streak, 3);

    const subjects: StudySubject[] = [
      { id: 'sub1', name: 'Clínica', color: 'blue', weeklyGoalMinutes: 180, priority: 'alta', createdAt: 1 },
    ];
    const suggested = suggestWeeklyStudyBlocks(
      subjects,
      [],
      new Set([1, 3, 5]), // seg, qua, sex com plantão
      new Set([2, 4]), // ter, qui pós-plantão
      gen
    );
    assert.ok(suggested.length >= 2);
    assert.ok(suggested.every((b) => !new Set([1, 3, 5]).has(b.weekday)));
  });

  it('persiste e carrega escalas múltiplas, matérias, provas, blocos, revisões e sessões', () => {
    let seq = 0;
    const gen = () => `r-${++seq}`;
    let data = createDefaultData(1000);
    data = setShiftSchedules(data, [nightShift, dayShift]);
    data = {
      ...data,
      subjects: [{ id: 'sub1', name: 'Anatomia', color: 'teal', weeklyGoalMinutes: 240, priority: 'alta', createdAt: 1000 }],
      exams: [{ id: 'ex1', title: 'P1 Anatomia', subjectId: 'sub1', date: '2026-12-15', time: '08:00', status: 'em_revisao', topics: [], createdAt: 1000, updatedAt: 1000 }],
      studyBlocks: [{ id: 'blk1', subjectId: 'sub1', weekday: 2, startTime: '09:00', durationMinutes: 60, active: true }],
      studyReviews: createSpacedReviews('Plexo Braquial', '2026-12-01', gen, { subjectId: 'sub1' }),
      studySessions: [{ id: 'ses1', subjectId: 'sub1', date: '2026-12-04', minutes: 50, mode: 'pomodoro', createdAt: 1000 }],
    };
    const parsed = parseOrganizerData(JSON.parse(JSON.stringify(data)));
    assert.equal(allShiftSchedules(parsed).length, 2);
    assert.equal(parsed.subjects?.length, 1);
    assert.equal(parsed.exams?.length, 1);
    assert.equal(parsed.studyBlocks?.length, 1);
    assert.equal(parsed.studyReviews?.length, 4);
    assert.equal(parsed.studySessions?.length, 1);
  });
});

describe('editais e concursos: cadastro, pontos e datas', () => {
  const editalTrt: OrgEdital = {
    id: 'ed-trt',
    title: 'TRT 2ª Região — Analista Judiciário',
    institution: 'TRT-2',
    board: 'FCC',
    role: 'Analista Judiciário',
    status: 'inscrito',
    color: 'blue',
    examDate: '2026-12-20',
    examTime: '08:30',
    location: 'São Paulo - SP',
    dates: [
      { id: 'd1', label: 'Fim das Inscrições', date: '2026-12-05', kind: 'inscricao' },
      { id: 'd2', label: 'Prova Objetiva', date: '2026-12-20', time: '08:30', location: 'São Paulo - SP', kind: 'prova' },
      { id: 'd3', label: 'Prova Discursiva', date: '2027-01-18', time: '14:00', kind: 'prova' },
    ],
    points: [
      { id: 'p1', subject: 'Direito Constitucional', code: '1.1', title: 'Controle de constitucionalidade', mastery: 'dominado' },
      { id: 'p2', subject: 'Direito Administrativo', code: '2.1', title: 'Licitações e contratos (Lei 14.133)', mastery: 'estudado' },
      { id: 'p3', subject: 'Português', code: '1', title: 'Concordância verbal e nominal', mastery: 'nao_visto' },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  };

  const editalPf: OrgEdital = {
    id: 'ed-pf',
    title: 'Polícia Federal — Agente',
    institution: 'PF',
    board: 'Cebraspe',
    status: 'aberto',
    color: 'violet',
    examDate: '2027-02-14',
    dates: [],
    points: [
      { id: 'p4', subject: 'Direito Administrativo', code: '3.2', title: 'Nova Lei de Licitações e dispensa', mastery: 'revisado' },
      { id: 'p5', subject: 'Informática', code: '1.1', title: 'Redes de computadores e segurança', mastery: 'nao_visto' },
    ],
    createdAt: 1500,
    updatedAt: 2500,
  };

  it('extrai disciplinas, códigos e pontos colados em lote (com e sem ponto e vírgula)', () => {
    const raw = `
DIREITO CONSTITUCIONAL:
1. Princípios fundamentais; 1.2 Direitos e garantias fundamentais
[Português]
- Interpretação de texto
• Crase e regência
## Informática
2.1 Segurança da informação
`;
    const parsed = parseEditalPointsText(raw, 'Geral', true);
    assert.deepEqual(parsed, [
      { subject: 'DIREITO CONSTITUCIONAL', code: '1', title: 'Princípios fundamentais' },
      { subject: 'DIREITO CONSTITUCIONAL', code: '1.2', title: 'Direitos e garantias fundamentais' },
      { subject: 'Português', title: 'Interpretação de texto' },
      { subject: 'Português', title: 'Crase e regência' },
      { subject: 'Informática', code: '2.1', title: 'Segurança da informação' },
    ]);
  });

  it('pesquisa pontos sem acento entre vários concursos e calcula progresso por disciplina', () => {
    const prog = editalProgress(editalTrt);
    assert.equal(prog.total, 3);
    assert.equal(prog.mastered, 1);
    assert.equal(prog.bySubject.length, 3);

    const hits = searchEditalPoints([editalTrt, editalPf], {
      query: 'licitacoes',
      todayIso: '2026-12-10',
    });
    assert.equal(hits.length, 2);
    assert.deepEqual(
      hits.map((h) => h.edital.id),
      ['ed-trt', 'ed-pf']
    );

    const onlyReviewed = searchEditalPoints([editalTrt, editalPf], {
      query: 'licitacoes',
      mastery: 'revisado',
      todayIso: '2026-12-10',
    });
    assert.equal(onlyReviewed.length, 1);
    assert.equal(onlyReviewed[0].edital.id, 'ed-pf');
  });

  it('coleta e filtra datas das provas de todos os editais incluindo data principal sintética', () => {
    const upcomingProvas = collectEditalDates([editalTrt, editalPf], {
      kind: 'prova',
      scope: 'upcoming',
      todayIso: '2026-12-10',
    });
    assert.deepEqual(
      upcomingProvas.map((d) => [d.edital.id, d.dateItem.date]),
      [
        ['ed-trt', '2026-12-20'],
        ['ed-trt', '2027-01-18'],
        ['ed-pf', '2027-02-14'],
      ]
    );
    assert.equal(editalNextExamDate(editalTrt, '2026-12-10')?.date, '2026-12-20');

    const byBrDate = collectEditalDates([editalTrt, editalPf], {
      query: '14/02/2027',
      scope: 'all',
      todayIso: '2026-12-10',
    });
    assert.equal(byBrDate.length, 1);
    assert.equal(byBrDate[0].edital.id, 'ed-pf');
  });

  it('persiste, exporta para ICS, indexa na busca global e mescla editais entre dispositivos', () => {
    const base = createDefaultData(1000);
    const withEditais = { ...base, editais: [editalTrt, editalPf], updatedAt: 3000 };
    const parsed = parseOrganizerData(JSON.parse(JSON.stringify(withEditais)));
    assert.equal(parsed.editais?.length, 2);
    assert.equal(parsed.editais?.[0].points.length, 3);

    const ics = toIcs(parsed, new Date('2026-12-10T12:00:00Z'));
    assert.match(ics, /SUMMARY:Prova Objetiva: TRT 2ª Região — Analista Judiciário/);
    assert.match(ics, /UID:edital-ed-pf-ed-pf-main-exam@localdrive/);

    const idx = organizerSearchIndex(parsed);
    assert.ok(searchOrganizer(idx, 'constitucionalidade').some((e) => e.id === 'edital:ed-trt'));

    const pc = { ...base, editais: [{ ...editalTrt, title: 'TRT-2 (Atualizado)', updatedAt: 4000 }], updatedAt: 4000 };
    const phone = { ...base, editais: [editalTrt, editalPf], updatedAt: 3000 };
    const merged = mergeOrganizer(pc, phone, 1000);
    assert.equal(merged.editais?.length, 2);
    assert.equal(merged.editais?.find((e) => e.id === 'ed-trt')?.title, 'TRT-2 (Atualizado)');
  });

  it('suporta status concluido, 5 datas separadas com calendário/lembrete e vínculo de ponto como matéria', () => {
    assert.equal(isEditalConcluded('concluido'), true);
    assert.equal(isEditalConcluded('encerrado'), true);
    assert.equal(isEditalConcluded('inscrito'), false);

    const editalCompleto: OrgEdital = {
      id: 'ed-full',
      title: 'TRf 3ª Região — Analista',
      institution: 'TRF-3',
      status: 'inscrito',
      color: 'teal',
      openingDate: '2026-12-01',
      boletoDueDate: '2026-12-10',
      examDate: '2027-01-25',
      examTime: '09:00',
      prelimAnswerDate: '2027-01-27',
      finalResultDate: '2027-02-20',
      dates: [],
      points: [
        {
          id: 'pt-1',
          subject: 'Direito Civil',
          code: '1.1',
          title: 'Obrigações e Contratos',
          mastery: 'estudado',
          linkedSubjectId: 'sub-civil',
        },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const effective = editalEffectiveDates(editalCompleto);
    assert.deepEqual(
      effective.map((x) => [x.item.kind, x.item.date]),
      [
        ['inscricao', '2026-12-01'],
        ['pagamento', '2026-12-10'],
        ['prova', '2027-01-25'],
        ['gabarito', '2027-01-27'],
        ['resultado', '2027-02-20'],
      ]
    );

    const base = createDefaultData(1000);
    const parsed = parseOrganizerData(
      JSON.parse(
        JSON.stringify({
          ...base,
          subjects: [
            {
              id: 'sub-civil',
              name: 'Direito Civil',
              color: 'teal',
              weeklyGoalMinutes: 180,
              priority: 'alta',
              sourceEditalId: 'ed-full',
              createdAt: 1000,
            },
          ],
          editais: [editalCompleto],
        })
      )
    );
    assert.equal(parsed.subjects?.[0].sourceEditalId, 'ed-full');
    assert.equal(parsed.editais?.[0].openingDate, '2026-12-01');
    assert.equal(parsed.editais?.[0].boletoDueDate, '2026-12-10');
    assert.equal(parsed.editais?.[0].prelimAnswerDate, '2027-01-27');
    assert.equal(parsed.editais?.[0].finalResultDate, '2027-02-20');
    assert.equal(parsed.editais?.[0].points[0].linkedSubjectId, 'sub-civil');

    const ics = toIcs(parsed, new Date('2026-12-01T12:00:00Z'));
    assert.match(ics, /SUMMARY:Vencimento do Boleto: TRf 3ª Região/);
    assert.match(ics, /SUMMARY:Gabarito Preliminar: TRf 3ª Região/);
    assert.match(ics, /SUMMARY:Resultado Definitivo: TRf 3ª Região/);

    // 08/12 às 10:00 -> lembrete do boleto de 10/12 (09/12 às 08:00) está dentro do horizonte de 2 dias
    const now = new Date(2026, 11, 8, 10, 0).getTime();
    const reminders = upcomingReminders(parsed, now, 3);
    assert.ok(reminders.some((r) => r.title.startsWith('Vencimento do Boleto:')));

    // Concurso concluído não dispara lembretes
    const concludedData = {
      ...parsed,
      editais: [{ ...parsed.editais![0], status: 'concluido' as const }],
    };
    assert.equal(upcomingReminders(concludedData, now, 3).length, 0);
  });

  it('preserva pontos de edital mesmo com título temporariamente vazio e mantém examNotes da aba Provas', () => {
    const base = createDefaultData(1000);
    const parsed = parseOrganizerData({
      ...base,
      editais: [
        {
          id: 'ed-draft',
          title: '',
          institution: 'PM-AL',
          status: 'previsto',
          color: 'blue',
          examDate: '2027-01-17',
          examNotes: 'Revisar Direito Penal Militar e Estatuto da PMAL.',
          dates: [],
          points: [
            { id: 'pt-1', subject: 'Direito Penal', title: 'Aplicação da lei penal', mastery: 'estudado' },
          ],
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
    });
    assert.equal(parsed.editais?.length, 1);
    assert.equal(parsed.editais?.[0].title, 'Edital sem título');
    assert.equal(parsed.editais?.[0].points.length, 1);
    assert.equal(parsed.editais?.[0].points[0].title, 'Aplicação da lei penal');
    assert.equal(parsed.editais?.[0].examNotes, 'Revisar Direito Penal Militar e Estatuto da PMAL.');
  });

  it('persiste vagas, salário, taxa de inscrição e status do boleto (pago/pendente) sincronizando lembretes e ICS', () => {
    const base = createDefaultData(1000);
    const editalComBoleto: OrgEdital = {
      id: 'ed-boleto',
      title: 'Polícia Militar de Alagoas',
      institution: 'PM-AL',
      board: 'Cebraspe',
      role: 'Soldado',
      vacancies: '1.000 + CR',
      salary: 'R$ 5.200,00',
      registrationFee: 'R$ 110,00',
      status: 'inscrito',
      color: 'blue',
      boletoDueDate: '2026-12-10',
      boletoStatus: 'pendente',
      examDate: '2027-01-17',
      dates: [],
      points: [],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const parsedPending = parseOrganizerData(
      JSON.parse(JSON.stringify({ ...base, editais: [editalComBoleto] }))
    );
    const loaded = parsedPending.editais?.[0];
    assert.equal(loaded?.vacancies, '1.000 + CR');
    assert.equal(loaded?.salary, 'R$ 5.200,00');
    assert.equal(loaded?.registrationFee, 'R$ 110,00');
    assert.equal(loaded?.boletoStatus, 'pendente');

    const now = new Date(2026, 11, 8, 10, 0).getTime();
    assert.ok(upcomingReminders(parsedPending, now, 3).some((r) => r.title.startsWith('Vencimento do Boleto:')));

    // Quando marcado como pago, não dispara mais lembrete de pagamento e anota [Pago] no .ics
    const parsedPaid = parseOrganizerData(
      JSON.parse(JSON.stringify({ ...base, editais: [{ ...editalComBoleto, boletoStatus: 'pago' }] }))
    );
    assert.equal(parsedPaid.editais?.[0].boletoStatus, 'pago');
    assert.ok(!upcomingReminders(parsedPaid, now, 3).some((r) => r.title.startsWith('Vencimento do Boleto:')));

    const icsPaid = toIcs(parsedPaid, new Date('2026-12-01T12:00:00Z'));
    assert.match(icsPaid, /SUMMARY:Vencimento do Boleto \[Pago\]: Polícia Militar de Alagoas/);
    assert.match(icsPaid, /DESCRIPTION:Taxa de inscrição: R\$ 110\\,00 \(Pago\)/);
  });
});
