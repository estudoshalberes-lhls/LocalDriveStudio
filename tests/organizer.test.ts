import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cardsByDay,
  cardsInColumn,
  createDefaultData,
  monthGrid,
  moveCard,
  newCard,
  occurrencesInRange,
  parseOrganizerData,
  toIcs,
  upsertCard,
  weekDays,
} from '../src/utils/organizer';

describe('organizador: datas', () => {
  it('monta a grade do mês começando no domingo', () => {
    const g = monthGrid(2026, 11); // dezembro de 2026 começa numa terça
    assert.equal(g.length, 42);
    assert.equal(g[0], '2026-11-29');
    assert.equal(g[2], '2026-12-01');
    assert.deepEqual(weekDays('2026-12-04'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('repete por dia, semana, mês e ano', () => {
    assert.deepEqual(occurrencesInRange({ date: '2026-12-01', repeat: 'weekly' }, '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);
    assert.equal(occurrencesInRange({ date: '2026-01-01', repeat: 'daily' }, '2026-03-01', '2026-03-03').length, 3);
    // Dia 31 cai no último dia dos meses curtos.
    assert.deepEqual(occurrencesInRange({ date: '2026-01-31', repeat: 'monthly' }, '2026-02-01', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
    // Aniversário em 29/02 aparece em 28/02 nos anos comuns; nunca antes da data inicial.
    assert.deepEqual(occurrencesInRange({ date: '2024-02-29', repeat: 'yearly' }, '2023-01-01', '2027-12-31'), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28']);
    assert.deepEqual(occurrencesInRange({ date: '2026-12-10', repeat: 'none' }, '2026-12-01', '2026-12-31'), ['2026-12-10']);
    assert.deepEqual(occurrencesInRange({ date: '2026-12-10', repeat: 'none' }, '2027-01-01', '2027-01-31'), []);
  });

  it('itens de vários dias aparecem em todos eles, inclusive vindos do mês anterior', () => {
    assert.deepEqual(occurrencesInRange({ date: '2026-11-29', endDate: '2026-12-02', repeat: 'none' }, '2026-12-01', '2026-12-31'), ['2026-12-01', '2026-12-02']);
    const weekly = occurrencesInRange({ date: '2026-11-28', endDate: '2026-11-29', repeat: 'weekly' }, '2026-12-01', '2026-12-13');
    assert.deepEqual(weekly, ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13']);
  });

  it('agrupa os cartões por dia em ordem de horário', () => {
    const data = createDefaultData();
    const a = newCard('todo', { title: 'Prova', date: '2026-12-10', time: '14:00' });
    const b = newCard('todo', { title: 'Café', date: '2026-12-10', time: '08:30' });
    const c = newCard('todo', { title: 'Sem hora', date: '2026-12-10' });
    const map = cardsByDay([...data.cards, a, b, c], '2026-12-01', '2026-12-31');
    assert.deepEqual(map.get('2026-12-10')!.map((x) => x.title), ['Café', 'Prova', 'Sem hora']);
  });
});

describe('organizador: quadro', () => {
  it('move cartões entre colunas mantendo a ordem', () => {
    let data = createDefaultData(1);
    for (const t of ['A', 'B', 'C']) data = upsertCard(data, newCard('todo', { title: t }), 1);
    const [a, , c] = cardsInColumn(data, 'todo');
    data = moveCard(data, c.id, 'todo', 0, 2);
    assert.deepEqual(cardsInColumn(data, 'todo').map((x) => x.title), ['C', 'A', 'B']);
    data = moveCard(data, a.id, 'done', 0, 3);
    assert.deepEqual(cardsInColumn(data, 'todo').map((x) => x.title), ['C', 'B']);
    assert.deepEqual(cardsInColumn(data, 'done').map((x) => x.title), ['A']);
  });

  it('lê arquivos antigos ou estragados sem perder o que é válido', () => {
    const d = parseOrganizerData({
      columns: [{ id: 'x', title: 'Coluna X', order: 0 }],
      labels: [{ id: 'l', name: 'Casa', color: 'nope' }],
      cards: [
        { id: '1', columnId: 'sumiu', title: 'Ok', date: '2026-12-01', time: '25:00', repeat: 'weekly', labelIds: ['l', 'zz'] },
        { id: '2', columnId: 'x', title: '', date: 'ontem', repeat: 'yearly', endDate: '2026-01-01' },
        'lixo',
      ],
    });
    assert.equal(d.cards.length, 2);
    assert.equal(d.cards[0].columnId, 'x');
    assert.equal(d.cards[0].time, undefined);
    assert.deepEqual(d.cards[0].labelIds, ['l']);
    assert.equal(d.cards[1].date, undefined);
    assert.equal(d.cards[1].repeat, 'none');
    assert.equal(d.cards[1].title, 'Sem título');
    assert.equal(d.labels[0].color, 'slate');
    assert.equal(parseOrganizerData(null).columns.length, 3);
  });

  it('exporta para Google Agenda / Outlook (.ics)', () => {
    let data = createDefaultData();
    data = upsertCard(data, newCard('todo', { title: 'Aniversário, Ana', date: '2026-03-15', repeat: 'yearly', important: true }));
    data = upsertCard(data, newCard('todo', { title: 'Reunião', date: '2026-12-10', time: '09:30' }));
    data = upsertCard(data, newCard('todo', { title: 'Sem data' }));
    const ics = toIcs(data, new Date('2026-12-04T00:00:00Z'));
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 2);
    assert.match(ics, /DTSTART;VALUE=DATE:20260315/);
    assert.match(ics, /RRULE:FREQ=YEARLY/);
    assert.match(ics, /SUMMARY:★ Aniversário\\, Ana/);
    assert.match(ics, /DTSTART:20261210T093000/);
  });
});
