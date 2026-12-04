/**
 * Organizador: calendar + Trello-style board, stored as one JSON file in a
 * folder the user picks. A card with a date IS a calendar item: the calendar
 * and the board show the same data.
 */

export type RepeatRule = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface OrgChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface OrgCard {
  id: string;
  columnId: string;
  title: string;
  description: string;
  /** Local date "YYYY-MM-DD" (optional). */
  date?: string;
  /** "HH:MM" (optional, needs a date). */
  time?: string;
  /** Last day for multi-day items, "YYYY-MM-DD". */
  endDate?: string;
  repeat: RepeatRule;
  /** "Data importante": highlighted in the calendar. */
  important: boolean;
  labelIds: string[];
  checklist: OrgChecklistItem[];
  /** Order inside the column (lower first). */
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface OrgColumn {
  id: string;
  title: string;
  order: number;
  /** Cards moved here count as finished (crossed out in the calendar). */
  isDone?: boolean;
}

export interface OrgLabel {
  id: string;
  name: string;
  color: LabelColor;
}

export type LabelColor = 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'pink' | 'teal' | 'slate';
export const LABEL_COLORS: LabelColor[] = ['blue', 'green', 'amber', 'red', 'violet', 'pink', 'teal', 'slate'];

export interface OrgData {
  version: 1;
  columns: OrgColumn[];
  cards: OrgCard[];
  labels: OrgLabel[];
  updatedAt: number;
}

export const ORGANIZER_FILE = 'organizador.json';

export function newId(): string {
  return (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 18);
}

export function createDefaultData(now = Date.now()): OrgData {
  return {
    version: 1,
    columns: [
      { id: 'todo', title: 'A fazer', order: 0 },
      { id: 'doing', title: 'Fazendo', order: 1 },
      { id: 'done', title: 'Feito', order: 2, isDone: true },
    ],
    cards: [],
    labels: [
      { id: 'estudos', name: 'Estudos', color: 'blue' },
      { id: 'trabalho', name: 'Trabalho', color: 'amber' },
      { id: 'pessoal', name: 'Pessoal', color: 'green' },
      { id: 'urgente', name: 'Urgente', color: 'red' },
    ],
    updatedAt: now,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v: unknown, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Reads a file written by any version, dropping anything malformed. */
export function parseOrganizerData(raw: unknown): OrgData {
  const base = createDefaultData();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  const columns: OrgColumn[] = Array.isArray(o.columns)
    ? o.columns
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string')
        .map((c, i) => ({ id: String(c.id), title: str(c.title, 200) || 'Coluna', order: Number.isFinite(c.order) ? Number(c.order) : i, ...(c.isDone ? { isDone: true } : {}) }))
    : base.columns;
  if (columns.length === 0) columns.push(...base.columns);
  const columnIds = new Set(columns.map((c) => c.id));
  const labels: OrgLabel[] = Array.isArray(o.labels)
    ? o.labels
        .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object' && typeof (l as { id?: unknown }).id === 'string')
        .map((l) => ({ id: String(l.id), name: str(l.name, 60) || 'Etiqueta', color: LABEL_COLORS.includes(l.color as LabelColor) ? (l.color as LabelColor) : 'slate' }))
    : base.labels;
  const labelIds = new Set(labels.map((l) => l.id));
  const firstColumn = [...columns].sort((a, b) => a.order - b.order)[0].id;
  const cards: OrgCard[] = Array.isArray(o.cards)
    ? o.cards
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object' && typeof (c as { id?: unknown }).id === 'string')
        .map((c, i) => {
          const date = DATE_RE.test(str(c.date)) ? str(c.date) : undefined;
          const endDate = date && DATE_RE.test(str(c.endDate)) && str(c.endDate) >= date ? str(c.endDate) : undefined;
          const time = date && TIME_RE.test(str(c.time)) ? str(c.time) : undefined;
          const repeat = (['none', 'daily', 'weekly', 'monthly', 'yearly'] as const).includes(c.repeat as RepeatRule) && date ? (c.repeat as RepeatRule) : 'none';
          return {
            id: String(c.id),
            columnId: columnIds.has(String(c.columnId)) ? String(c.columnId) : firstColumn,
            title: str(c.title, 300) || 'Sem título',
            description: str(c.description, 20000),
            ...(date ? { date } : {}),
            ...(time ? { time } : {}),
            ...(endDate && endDate !== date ? { endDate } : {}),
            repeat,
            important: Boolean(c.important),
            labelIds: Array.isArray(c.labelIds) ? c.labelIds.map(String).filter((id) => labelIds.has(id)) : [],
            checklist: Array.isArray(c.checklist)
              ? c.checklist
                  .filter((it): it is Record<string, unknown> => Boolean(it) && typeof it === 'object')
                  .map((it) => ({ id: typeof it.id === 'string' ? it.id : newId(), text: str(it.text, 500), done: Boolean(it.done) }))
              : [],
            order: Number.isFinite(c.order) ? Number(c.order) : i,
            createdAt: Number(c.createdAt) || Date.now(),
            updatedAt: Number(c.updatedAt) || Date.now(),
          };
        })
    : [];
  return { version: 1, columns, cards, labels, updatedAt: Number(o.updatedAt) || Date.now() };
}

// ---------------------------------------------------------------- dates
export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fromIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso: string, n: number): string {
  const d = fromIsoDate(iso);
  d.setDate(d.getDate() + n);
  return toIsoDate(d);
}

/** 6×7 grid (weeks start on Sunday, as in Brazilian calendars). */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => toIsoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
}

export function weekDays(iso: string): string[] {
  const d = fromIsoDate(iso);
  const start = addDays(iso, -d.getDay());
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

const daysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

/**
 * Days between `from` and `to` (inclusive) on which the card shows up:
 * its date range, repeated by its rule. Monthly on the 31st falls on the
 * last day of shorter months; yearly on Feb 29 falls on Feb 28.
 */
export function occurrencesInRange(card: Pick<OrgCard, 'date' | 'endDate' | 'repeat'>, from: string, to: string): string[] {
  if (!card.date) return [];
  const span = card.endDate ? Math.round((fromIsoDate(card.endDate).getTime() - fromIsoDate(card.date).getTime()) / 86400000) : 0;
  const out = new Set<string>();
  const addSpan = (start: string) => {
    for (let i = 0; i <= span; i += 1) {
      const day = addDays(start, i);
      if (day >= from && day <= to) out.add(day);
    }
  };
  const base = fromIsoDate(card.date);
  if (card.repeat === 'none') {
    addSpan(card.date);
  } else if (card.repeat === 'daily' || card.repeat === 'weekly') {
    const step = card.repeat === 'daily' ? 1 : 7;
    let cur = card.date;
    if (cur < from) {
      const gap = Math.floor((fromIsoDate(from).getTime() - base.getTime()) / 86400000);
      cur = addDays(card.date, Math.max(0, Math.floor((gap - span) / step) * step));
    }
    for (let guard = 0; cur <= to && guard < 3000; guard += 1) {
      addSpan(cur);
      cur = addDays(cur, step);
    }
  } else {
    const fromD = fromIsoDate(from);
    const toD = fromIsoDate(to);
    const day = base.getDate();
    if (card.repeat === 'monthly') {
      // Start one month early so a multi-day item that began last month shows.
      let y = fromD.getFullYear();
      let m = fromD.getMonth() - 1;
      if (m < 0) {
        m = 11;
        y -= 1;
      }
      while (y < toD.getFullYear() || (y === toD.getFullYear() && m <= toD.getMonth())) {
        const iso = toIsoDate(new Date(y, m, Math.min(day, daysInMonth(y, m))));
        if (iso >= card.date) addSpan(iso);
        m += 1;
        if (m > 11) {
          m = 0;
          y += 1;
        }
      }
    } else {
      for (let y = fromD.getFullYear() - 1; y <= toD.getFullYear(); y += 1) {
        const iso = toIsoDate(new Date(y, base.getMonth(), Math.min(day, daysInMonth(y, base.getMonth()))));
        if (iso >= card.date) addSpan(iso);
      }
    }
  }
  return [...out].sort();
}

/** Cards per day for a range, sorted by time then title. */
export function cardsByDay(cards: OrgCard[], from: string, to: string): Map<string, OrgCard[]> {
  const map = new Map<string, OrgCard[]>();
  for (const card of cards) {
    for (const day of occurrencesInRange(card, from, to)) {
      if (!map.has(day)) map.set(day, []);
      map.get(day)!.push(card);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.title.localeCompare(b.title, 'pt-BR'));
  }
  return map;
}

export const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const WEEKDAY_LONG = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function formatLongDate(iso: string): string {
  const d = fromIsoDate(iso);
  return `${WEEKDAY_LONG[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}

export function formatShortDate(iso: string): string {
  const d = fromIsoDate(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export const REPEAT_LABEL: Record<RepeatRule, string> = {
  none: 'Não repete',
  daily: 'Todo dia',
  weekly: 'Toda semana',
  monthly: 'Todo mês',
  yearly: 'Todo ano',
};

// ---------------------------------------------------------------- board ops
export function sortedColumns(data: OrgData): OrgColumn[] {
  return [...data.columns].sort((a, b) => a.order - b.order);
}

export function cardsInColumn(data: OrgData, columnId: string): OrgCard[] {
  return data.cards.filter((c) => c.columnId === columnId).sort((a, b) => a.order - b.order);
}

/** Moves a card to a column at an index, renumbering that column. */
export function moveCard(data: OrgData, cardId: string, columnId: string, index: number, now = Date.now()): OrgData {
  const card = data.cards.find((c) => c.id === cardId);
  if (!card || !data.columns.some((c) => c.id === columnId)) return data;
  const target = cardsInColumn(data, columnId).filter((c) => c.id !== cardId);
  const at = Math.max(0, Math.min(index, target.length));
  target.splice(at, 0, { ...card, columnId });
  const order = new Map(target.map((c, i) => [c.id, i]));
  return {
    ...data,
    updatedAt: now,
    cards: data.cards.map((c) =>
      order.has(c.id) ? { ...c, columnId, order: order.get(c.id)!, ...(c.id === cardId ? { updatedAt: now } : {}) } : c
    ),
  };
}

export function upsertCard(data: OrgData, card: OrgCard, now = Date.now()): OrgData {
  const exists = data.cards.some((c) => c.id === card.id);
  const order = exists ? card.order : cardsInColumn(data, card.columnId).length;
  const next = { ...card, order, updatedAt: now };
  return {
    ...data,
    updatedAt: now,
    cards: exists ? data.cards.map((c) => (c.id === card.id ? next : c)) : [...data.cards, next],
  };
}

export function removeCard(data: OrgData, cardId: string, now = Date.now()): OrgData {
  return { ...data, updatedAt: now, cards: data.cards.filter((c) => c.id !== cardId) };
}

export function newCard(columnId: string, patch: Partial<OrgCard> = {}, now = Date.now()): OrgCard {
  return {
    id: newId(),
    columnId,
    title: '',
    description: '',
    repeat: 'none',
    important: false,
    labelIds: [],
    checklist: [],
    order: 0,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

// ---------------------------------------------------------------- export
const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** iCalendar file (Google Agenda, Outlook, celular) with every dated card. */
export function toIcs(data: OrgData, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const rrule: Record<RepeatRule, string> = { none: '', daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LocalDrive Studio//Organizador//PT', 'CALSCALE:GREGORIAN'];
  for (const c of data.cards) {
    if (!c.date) continue;
    const d = c.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${c.id}@localdrive`, `DTSTAMP:${stamp}`);
    if (c.time) {
      const t = c.time.replace(':', '') + '00';
      lines.push(`DTSTART:${d}T${t}`, `DTEND:${(c.endDate ?? c.date).replace(/-/g, '')}T${t}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(c.endDate ?? c.date, 1).replace(/-/g, '')}`);
    }
    if (c.repeat !== 'none') lines.push(`RRULE:FREQ=${rrule[c.repeat]}`);
    lines.push(`SUMMARY:${icsEscape((c.important ? '★ ' : '') + c.title)}`);
    if (c.description) lines.push(`DESCRIPTION:${icsEscape(c.description)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
