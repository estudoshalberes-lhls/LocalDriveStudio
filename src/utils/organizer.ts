/**
 * Organizador: planner + calendar + boards (lists and cards), stored as one
 * JSON file in a folder the user picks. A card with a date IS a calendar
 * item: the planner, the calendar and the board show the same data.
 *
 * Version 2 adds several boards, an inbox, done/archived cards, covers,
 * attachments, list limits/collapse and the on-call schedule (plantões).
 * Version 1 files are converted on read.
 */

export type RepeatRule = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type PresetColor = 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'pink' | 'teal' | 'slate';
/** A preset name or any color as "#rrggbb". */
export type LabelColor = PresetColor | `#${string}`;
export const LABEL_COLORS: PresetColor[] = ['blue', 'green', 'amber', 'red', 'violet', 'pink', 'teal', 'slate'];
export const HEX_RE = /^#[0-9a-f]{6}$/i;
export const isHexColor = (c: string): c is `#${string}` => HEX_RE.test(c);

export type BoardGradient = 'ocean' | 'sunset' | 'forest' | 'graphite' | 'lavender' | 'sand';
/** A preset gradient or a solid color "#rrggbb". A photo goes in OrgBoard.backgroundImage. */
export type BoardBackground = BoardGradient | `#${string}`;
export const BOARD_BACKGROUNDS: BoardGradient[] = ['ocean', 'sunset', 'forest', 'graphite', 'lavender', 'sand'];

export interface OrgChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface OrgAttachment {
  id: string;
  name: string;
  /** Path inside the organizer folder, e.g. "anexos/<card>/<file>". */
  path: string;
  size: number;
  type: string;
  addedAt: number;
}

/** Cards in the inbox have no board. */
export const INBOX = 'inbox';

export interface OrgCard {
  id: string;
  boardId: string;
  /** List id, or INBOX. */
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
  done: boolean;
  archived: boolean;
  cover?: LabelColor;
  /** Image used as cover: path of one of the card's attachments. */
  coverImage?: string;
  labelIds: string[];
  checklist: OrgChecklistItem[];
  attachments: OrgAttachment[];
  /** Order inside the list (lower first). */
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface OrgColumn {
  id: string;
  title: string;
  order: number;
  /** Header cover color (like a colored first card). */
  color?: LabelColor;
  /** Max cards (the list is highlighted above it). */
  wipLimit?: number;
  collapsed?: boolean;
  archived?: boolean;
}

export interface OrgBoard {
  id: string;
  name: string;
  background: BoardBackground;
  /** Photo inside the organizer folder (e.g. "anexos/fundo-<id>/praia.jpg"). */
  backgroundImage?: string;
  columns: OrgColumn[];
  createdAt: number;
}

export interface OrgLabel {
  id: string;
  name: string;
  color: LabelColor;
}

/**
 * On-call schedule. The cycle repeats every `weeks.length` weeks from the
 * week of `cycleStart`: weeks = [[1,3,5],[2,4]] means Mon/Wed/Fri on the
 * first week and Tue/Thu on the next. `extra` adds single days, `skip`
 * removes them (swaps, holidays).
 */
export interface ShiftSchedule {
  enabled: boolean;
  name: string;
  cycleStart: string;
  weeks: number[][];
  startTime?: string;
  endTime?: string;
  until?: string;
  extra: string[];
  skip: string[];
  color: LabelColor;
}

export interface OrgData {
  version: 2;
  boards: OrgBoard[];
  activeBoardId: string;
  cards: OrgCard[];
  labels: OrgLabel[];
  shifts: ShiftSchedule;
  updatedAt: number;
}

export const ORGANIZER_FILE = 'organizador.json';

export function newId(): string {
  return (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 18);
}

export function defaultShifts(): ShiftSchedule {
  return { enabled: false, name: 'Plantão', cycleStart: toIsoDate(new Date()), weeks: [[1, 3, 5], [2, 4]], extra: [], skip: [], color: 'violet' };
}

export function createBoard(name: string, background: BoardBackground = 'ocean', now = Date.now()): OrgBoard {
  return {
    id: newId(),
    name,
    background,
    createdAt: now,
    columns: [
      { id: newId(), title: 'A fazer', order: 0 },
      { id: newId(), title: 'Fazendo', order: 1 },
      { id: newId(), title: 'Feito', order: 2 },
    ],
  };
}

export function createDefaultData(now = Date.now()): OrgData {
  const board = createBoard('Meu quadro', 'ocean', now);
  return {
    version: 2,
    boards: [board],
    activeBoardId: board.id,
    cards: [],
    labels: [
      { id: 'estudos', name: 'Estudos', color: 'blue' },
      { id: 'trabalho', name: 'Trabalho', color: 'amber' },
      { id: 'pessoal', name: 'Pessoal', color: 'green' },
      { id: 'urgente', name: 'Urgente', color: 'red' },
    ],
    shifts: defaultShifts(),
    updatedAt: now,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v: unknown, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');
const color = (v: unknown, fallback: LabelColor = 'slate'): LabelColor =>
  LABEL_COLORS.includes(v as PresetColor) ? (v as PresetColor) : typeof v === 'string' && isHexColor(v) ? (v.toLowerCase() as `#${string}`) : fallback;
const safePath = (v: unknown) => (typeof v === 'string' && v && !v.includes('..') && !v.startsWith('/') ? v.slice(0, 500) : undefined);
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const dateList = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String).filter((d) => DATE_RE.test(d)))].sort() : []);

function parseColumns(raw: unknown): OrgColumn[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isObj).filter((c) => typeof c.id === 'string').map((c, i) => ({
    id: String(c.id),
    title: str(c.title, 200) || 'Lista',
    order: Number.isFinite(c.order) ? Number(c.order) : i,
    ...(c.color ? { color: color(c.color) } : {}),
    ...(Number(c.wipLimit) > 0 ? { wipLimit: Math.floor(Number(c.wipLimit)) } : {}),
    ...(c.collapsed ? { collapsed: true } : {}),
    ...(c.archived ? { archived: true } : {}),
  }));
}

function parseShifts(raw: unknown): ShiftSchedule {
  const d = defaultShifts();
  if (!isObj(raw)) return d;
  const weeks = Array.isArray(raw.weeks)
    ? raw.weeks.filter(Array.isArray).map((w) => [...new Set((w as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort()).slice(0, 8)
    : d.weeks;
  return {
    enabled: Boolean(raw.enabled),
    name: str(raw.name, 60) || d.name,
    cycleStart: DATE_RE.test(str(raw.cycleStart)) ? str(raw.cycleStart) : d.cycleStart,
    weeks: weeks.length ? weeks : d.weeks,
    ...(TIME_RE.test(str(raw.startTime)) ? { startTime: str(raw.startTime) } : {}),
    ...(TIME_RE.test(str(raw.endTime)) ? { endTime: str(raw.endTime) } : {}),
    ...(DATE_RE.test(str(raw.until)) ? { until: str(raw.until) } : {}),
    extra: dateList(raw.extra),
    skip: dateList(raw.skip),
    color: color(raw.color, 'violet'),
  };
}

/** Reads a file written by any version (v1 is converted), dropping anything malformed. */
export function parseOrganizerData(raw: unknown): OrgData {
  const base = createDefaultData();
  if (!isObj(raw)) return base;

  let boards: OrgBoard[];
  // v1: one implicit board with "columns"; a column flagged isDone marked its cards as done.
  const v1DoneColumns = new Set<string>();
  if (Array.isArray(raw.boards)) {
    boards = raw.boards.filter(isObj).filter((b) => typeof b.id === 'string').map((b) => ({
      id: String(b.id),
      name: str(b.name, 120) || 'Quadro',
      background: BOARD_BACKGROUNDS.includes(b.background as BoardGradient)
        ? (b.background as BoardGradient)
        : typeof b.background === 'string' && isHexColor(b.background)
          ? (b.background.toLowerCase() as `#${string}`)
          : 'ocean',
      ...(safePath(b.backgroundImage) ? { backgroundImage: safePath(b.backgroundImage) } : {}),
      columns: parseColumns(b.columns),
      createdAt: Number(b.createdAt) || Date.now(),
    }));
  } else if (Array.isArray(raw.columns)) {
    for (const c of raw.columns.filter(isObj)) if (c.isDone) v1DoneColumns.add(String(c.id));
    boards = [{ id: 'board-1', name: 'Meu quadro', background: 'ocean', columns: parseColumns(raw.columns), createdAt: Date.now() }];
  } else {
    boards = base.boards;
  }
  for (const b of boards) if (b.columns.length === 0) b.columns = createBoard('x').columns;
  if (boards.length === 0) boards = base.boards;

  const labels: OrgLabel[] = Array.isArray(raw.labels)
    ? raw.labels.filter(isObj).filter((l) => typeof l.id === 'string').map((l) => ({ id: String(l.id), name: str(l.name, 60) || 'Etiqueta', color: color(l.color) }))
    : base.labels;
  const labelIds = new Set(labels.map((l) => l.id));
  const boardById = new Map(boards.map((b) => [b.id, b]));
  const firstColumn = (b: OrgBoard) => [...b.columns].sort((x, y) => x.order - y.order)[0].id;

  const cards: OrgCard[] = Array.isArray(raw.cards)
    ? raw.cards.filter(isObj).filter((c) => typeof c.id === 'string').map((c, i) => {
        const date = DATE_RE.test(str(c.date)) ? str(c.date) : undefined;
        const endDate = date && DATE_RE.test(str(c.endDate)) && str(c.endDate) > date ? str(c.endDate) : undefined;
        const time = date && TIME_RE.test(str(c.time)) ? str(c.time) : undefined;
        const repeat = (['none', 'daily', 'weekly', 'monthly', 'yearly'] as const).includes(c.repeat as RepeatRule) && date ? (c.repeat as RepeatRule) : 'none';
        const inInbox = c.columnId === INBOX;
        const board = boardById.get(String(c.boardId)) ?? boards[0];
        const columnId = inInbox ? INBOX : board.columns.some((col) => col.id === String(c.columnId)) ? String(c.columnId) : firstColumn(board);
        return {
          id: String(c.id),
          boardId: inInbox ? '' : board.id,
          columnId,
          title: str(c.title, 300) || 'Sem título',
          description: str(c.description, 20000),
          ...(date ? { date } : {}),
          ...(time ? { time } : {}),
          ...(endDate ? { endDate } : {}),
          repeat,
          important: Boolean(c.important),
          done: Boolean(c.done) || v1DoneColumns.has(String(c.columnId)),
          archived: Boolean(c.archived),
          ...(c.cover ? { cover: color(c.cover) } : {}),
          ...(safePath(c.coverImage) ? { coverImage: safePath(c.coverImage) } : {}),
          labelIds: Array.isArray(c.labelIds) ? c.labelIds.map(String).filter((id) => labelIds.has(id)) : [],
          checklist: Array.isArray(c.checklist)
            ? c.checklist.filter(isObj).map((it) => ({ id: typeof it.id === 'string' ? it.id : newId(), text: str(it.text, 500), done: Boolean(it.done) }))
            : [],
          attachments: Array.isArray(c.attachments)
            ? c.attachments.filter(isObj).filter((a) => typeof a.path === 'string' && !String(a.path).includes('..')).map((a) => ({
                id: typeof a.id === 'string' ? a.id : newId(),
                name: str(a.name, 255) || 'arquivo',
                path: String(a.path),
                size: Number(a.size) || 0,
                type: str(a.type, 100),
                addedAt: Number(a.addedAt) || Date.now(),
              }))
            : [],
          order: Number.isFinite(c.order) ? Number(c.order) : i,
          createdAt: Number(c.createdAt) || Date.now(),
          updatedAt: Number(c.updatedAt) || Date.now(),
        };
      })
    : [];

  const activeBoardId = boardById.has(String(raw.activeBoardId)) ? String(raw.activeBoardId) : boards[0].id;
  return { version: 2, boards, activeBoardId, cards, labels, shifts: parseShifts(raw.shifts), updatedAt: Number(raw.updatedAt) || Date.now() };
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


// ---------------------------------------------------------------- colors
/** True when dark text reads better than white on this color (WCAG luminance). */
export function prefersDarkText(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  // Contrast with white vs with near-black (#0f172a ≈ 0.009).
  return (L + 0.05) / 0.059 > 1.05 / (L + 0.05);
}

// ---------------------------------------------------------------- plantões
const DAY_MS = 86400000;

/** Sunday of the week that contains `iso`. */
export function weekStart(iso: string): string {
  return addDays(iso, -fromIsoDate(iso).getDay());
}

/** True when `iso` is an on-call day (cycle, plus extra days, minus skipped ones). */
export function isShiftDay(s: ShiftSchedule, iso: string): boolean {
  if (s.skip.includes(iso)) return false;
  if (s.extra.includes(iso)) return true;
  if (!s.enabled || !s.weeks.length || iso < weekStart(s.cycleStart)) return false;
  if (s.until && iso > s.until) return false;
  const weeksFromStart = Math.floor(Math.round((fromIsoDate(weekStart(iso)).getTime() - fromIsoDate(weekStart(s.cycleStart)).getTime()) / DAY_MS) / 7);
  const week = s.weeks[((weeksFromStart % s.weeks.length) + s.weeks.length) % s.weeks.length];
  return week.includes(fromIsoDate(iso).getDay());
}

export function shiftDaysInRange(s: ShiftSchedule, from: string, to: string): Set<string> {
  const out = new Set<string>();
  for (let d = from, guard = 0; d <= to && guard < 800; d = addDays(d, 1), guard += 1) if (isShiftDay(s, d)) out.add(d);
  return out;
}

/** Clicking a day toggles it: a cycle day becomes skipped, any other day becomes an extra one. */
export function toggleShiftDay(s: ShiftSchedule, iso: string): ShiftSchedule {
  const inCycle = isShiftDay({ ...s, extra: [], skip: [] }, iso);
  if (inCycle) {
    return s.skip.includes(iso) ? { ...s, skip: s.skip.filter((d) => d !== iso) } : { ...s, skip: [...s.skip, iso].sort() };
  }
  return s.extra.includes(iso) ? { ...s, extra: s.extra.filter((d) => d !== iso) } : { ...s, extra: [...s.extra, iso].sort() };
}

// ---------------------------------------------------------------- boards & cards
export function activeBoard(data: OrgData): OrgBoard {
  return data.boards.find((b) => b.id === data.activeBoardId) ?? data.boards[0];
}

export function sortedColumns(board: OrgBoard, includeArchived = false): OrgColumn[] {
  return board.columns.filter((c) => includeArchived || !c.archived).sort((a, b) => a.order - b.order);
}

export function cardsInColumn(data: OrgData, boardId: string, columnId: string, includeArchived = false): OrgCard[] {
  return data.cards
    .filter((c) => c.columnId === columnId && (columnId === INBOX || c.boardId === boardId) && (includeArchived || !c.archived))
    .sort((a, b) => a.order - b.order);
}

export function updateBoard(data: OrgData, boardId: string, fn: (b: OrgBoard) => OrgBoard, now = Date.now()): OrgData {
  return { ...data, updatedAt: now, boards: data.boards.map((b) => (b.id === boardId ? fn(b) : b)) };
}

/** Moves a card to a list (of any board, or the inbox) at an index, renumbering that list. */
export function moveCard(data: OrgData, cardId: string, boardId: string, columnId: string, index: number, now = Date.now()): OrgData {
  const card = data.cards.find((c) => c.id === cardId);
  if (!card) return data;
  const toInbox = columnId === INBOX;
  if (!toInbox && !data.boards.find((b) => b.id === boardId)?.columns.some((c) => c.id === columnId)) return data;
  const target = cardsInColumn(data, boardId, columnId).filter((c) => c.id !== cardId);
  const at = Math.max(0, Math.min(index, target.length));
  target.splice(at, 0, { ...card });
  const order = new Map(target.map((c, i) => [c.id, i]));
  return {
    ...data,
    updatedAt: now,
    cards: data.cards.map((c) =>
      c.id === cardId
        ? { ...c, boardId: toInbox ? '' : boardId, columnId, order: order.get(c.id)!, archived: false, updatedAt: now }
        : order.has(c.id)
          ? { ...c, order: order.get(c.id)! }
          : c
    ),
  };
}

export function moveColumn(data: OrgData, boardId: string, columnId: string, index: number, now = Date.now()): OrgData {
  return updateBoard(data, boardId, (b) => {
    const cols = sortedColumns(b).filter((c) => c.id !== columnId);
    const col = b.columns.find((c) => c.id === columnId);
    if (!col) return b;
    cols.splice(Math.max(0, Math.min(index, cols.length)), 0, col);
    const order = new Map(cols.map((c, i) => [c.id, i]));
    return { ...b, columns: b.columns.map((c) => (order.has(c.id) ? { ...c, order: order.get(c.id)! } : c)) };
  }, now);
}

export function upsertCard(data: OrgData, card: OrgCard, now = Date.now()): OrgData {
  const exists = data.cards.some((c) => c.id === card.id);
  const order = exists ? card.order : cardsInColumn(data, card.boardId, card.columnId).length;
  const next = { ...card, order, updatedAt: now };
  return { ...data, updatedAt: now, cards: exists ? data.cards.map((c) => (c.id === card.id ? next : c)) : [...data.cards, next] };
}

export function removeCard(data: OrgData, cardId: string, now = Date.now()): OrgData {
  return { ...data, updatedAt: now, cards: data.cards.filter((c) => c.id !== cardId) };
}

/** Copy of a card right below it (new id, same contents, attachments shared). */
export function copyCard(data: OrgData, cardId: string, now = Date.now()): OrgData {
  const card = data.cards.find((c) => c.id === cardId);
  if (!card) return data;
  const copy: OrgCard = { ...card, id: newId(), title: `${card.title} (cópia)`, checklist: card.checklist.map((i) => ({ ...i, id: newId() })), createdAt: now };
  const withCopy = upsertCard(data, copy, now);
  return moveCard(withCopy, copy.id, card.boardId, card.columnId, card.order + 1, now);
}

export function newCard(boardId: string, columnId: string, patch: Partial<OrgCard> = {}, now = Date.now()): OrgCard {
  return {
    id: newId(),
    boardId: columnId === INBOX ? '' : boardId,
    columnId,
    title: '',
    description: '',
    repeat: 'none',
    important: false,
    done: false,
    archived: false,
    labelIds: [],
    checklist: [],
    attachments: [],
    order: 0,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

// ---------------------------------------------------------------- filters
export type DueFilter = 'none' | 'overdue' | 'day' | 'week' | 'month';
export interface CardFilter {
  text: string;
  status: 'all' | 'done' | 'open';
  due: DueFilter[];
  labelIds: string[];
  noLabels: boolean;
}
export const EMPTY_FILTER: CardFilter = { text: '', status: 'all', due: [], labelIds: [], noLabels: false };

export function filterActive(f: CardFilter): boolean {
  return Boolean(f.text.trim()) || f.status !== 'all' || f.due.length > 0 || f.labelIds.length > 0 || f.noLabels;
}

export function matchesFilter(card: OrgCard, f: CardFilter, labelNames: Map<string, string>, today: string): boolean {
  const q = f.text.trim().toLowerCase();
  if (q) {
    const hay = [card.title, card.description, ...card.labelIds.map((id) => labelNames.get(id) ?? ''), ...card.checklist.map((i) => i.text)].join(' ').toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (f.status === 'done' && !card.done) return false;
  if (f.status === 'open' && card.done) return false;
  if (f.due.length) {
    const end = card.endDate ?? card.date;
    const ok = f.due.some((d) => {
      if (d === 'none') return !card.date;
      if (!end || card.done) return false;
      if (d === 'overdue') return end < today;
      const limit = addDays(today, d === 'day' ? 1 : d === 'week' ? 7 : 30);
      return end >= today && end <= limit;
    });
    if (!ok) return false;
  }
  if (f.labelIds.length || f.noLabels) {
    const ok = (f.noLabels && card.labelIds.length === 0) || f.labelIds.some((id) => card.labelIds.includes(id));
    if (!ok) return false;
  }
  return true;
}

// ---------------------------------------------------------------- export
const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** iCalendar file (Google Agenda, Outlook, celular) with every dated card and the on-call days of the next year. */
export function toIcs(data: OrgData, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const rrule: Record<RepeatRule, string> = { none: '', daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LocalDrive Studio//Organizador//PT', 'CALSCALE:GREGORIAN'];
  for (const c of data.cards) {
    if (!c.date || c.archived) continue;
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
  const today = toIsoDate(now);
  for (const day of shiftDaysInRange(data.shifts, addDays(today, -30), addDays(today, 365))) {
    const d = day.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:plantao-${d}@localdrive`, `DTSTAMP:${stamp}`);
    if (data.shifts.startTime) {
      const end = data.shifts.endTime ?? data.shifts.startTime;
      const endDay = end <= data.shifts.startTime ? addDays(day, 1) : day; // overnight
      lines.push(`DTSTART:${d}T${data.shifts.startTime.replace(':', '')}00`, `DTEND:${endDay.replace(/-/g, '')}T${end.replace(':', '')}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(day, 1).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${icsEscape(data.shifts.name)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
