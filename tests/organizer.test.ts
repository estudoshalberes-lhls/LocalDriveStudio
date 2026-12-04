import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FILTER,
  INBOX,
  activeBoard,
  cardsByDay,
  cardsInColumn,
  copyCard,
  createDefaultData,
  isShiftDay,
  matchesFilter,
  monthGrid,
  moveCard,
  moveColumn,
  newCard,
  occurrencesInRange,
  parseOrganizerData,
  prefersDarkText,
  shiftDaysInRange,
  sortedColumns,
  toIcs,
  toggleShiftDay,
  upsertCard,
  weekDays,
  type ShiftSchedule,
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
  const s: ShiftSchedule = { enabled: true, name: 'Plantão', cycleStart: '2026-11-30', weeks: [[1, 3, 5], [2, 4]], extra: [], skip: [], color: 'violet' };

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
