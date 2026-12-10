/**
 * Organizador: planner + calendar + boards (lists and cards), stored as one
 * JSON file in a folder the user picks. A card with a date IS a calendar
 * item: the planner, the calendar and the board show the same data.
 *
 * Version 2 adds several boards, an inbox, done/archived cards, covers,
 * attachments, list limits/collapse and the on-call schedule (plantões).
 * Version 1 files are converted on read.
 */
import {
  BOLETO_STATUS_LABEL,
  BOLETO_STATUS_ORDER,
  EDITAL_DATE_KIND_LABEL,
  EDITAL_DATE_KIND_ORDER,
  EDITAL_STATUS_LABEL,
  EDITAL_STATUS_ORDER,
  EXAM_STATUS_LABEL,
  MASTERY_LABEL,
  MASTERY_ORDER,
  MASTERY_WEIGHT,
  PRIORITY_LABEL,
  REVIEW_INTERVALS,
  SHIFT_KIND_LABEL,
  collectEditalDates,
  computeSwapBalances,
  countdownLabel,
  createSpacedReviews,
  daysUntil,
  editalEffectiveDates,
  editalNextExamDate,
  editalProgress,
  examProgress,
  formatStudyMinutes,
  isEditalConcluded,
  isOvernightShift,
  normalizeEditalSearch,
  parseEditalPointsText,
  searchEditalPoints,
  studyStreakDays,
  suggestWeeklyStudyBlocks,
  weeklyMinutesBySubject,
  weeklyStudyMinutes,
  type BoletoStatus,
  type EditalDateEntry,
  type EditalDateKind,
  type EditalExamDate,
  type EditalPoint,
  type EditalPointMatch,
  type EditalProgress,
  type EditalStatus,
  type EditalSubjectProgress,
  type ExamProgress,
  type ExamShiftConflict,
  type ExamStatus,
  type ExamTopic,
  type OrgEdital,
  type OrgExam,
  type ReviewInterval,
  type ShiftKind,
  type SpacedReview,
  type StudyBlock,
  type StudySession,
  type StudySessionMode,
  type StudySubject,
  type SubjectPriority,
  type SwapBalance,
  type TopicMastery,
} from './organizerAcademic';

export {
  BOLETO_STATUS_LABEL,
  BOLETO_STATUS_ORDER,
  EDITAL_DATE_KIND_LABEL,
  EDITAL_DATE_KIND_ORDER,
  EDITAL_STATUS_LABEL,
  EDITAL_STATUS_ORDER,
  EXAM_STATUS_LABEL,
  MASTERY_LABEL,
  MASTERY_ORDER,
  MASTERY_WEIGHT,
  PRIORITY_LABEL,
  REVIEW_INTERVALS,
  SHIFT_KIND_LABEL,
  collectEditalDates,
  computeSwapBalances,
  countdownLabel,
  createSpacedReviews,
  daysUntil,
  editalEffectiveDates,
  editalNextExamDate,
  editalProgress,
  examProgress,
  formatStudyMinutes,
  isEditalConcluded,
  isOvernightShift,
  normalizeEditalSearch,
  parseEditalPointsText,
  searchEditalPoints,
  studyStreakDays,
  suggestWeeklyStudyBlocks,
  weeklyMinutesBySubject,
  weeklyStudyMinutes,
  type BoletoStatus,
  type EditalDateEntry,
  type EditalDateKind,
  type EditalExamDate,
  type EditalPoint,
  type EditalPointMatch,
  type EditalProgress,
  type EditalStatus,
  type EditalSubjectProgress,
  type ExamProgress,
  type ExamShiftConflict,
  type ExamStatus,
  type ExamTopic,
  type OrgEdital,
  type OrgExam,
  type ReviewInterval,
  type ShiftKind,
  type SpacedReview,
  type StudyBlock,
  type StudySession,
  type StudySessionMode,
  type StudySubject,
  type SubjectPriority,
  type SwapBalance,
  type TopicMastery,
};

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
  /** Minutes before the card's time (or 09:00 on cards without a time) to notify. */
  reminder?: number;
  /** When the card was marked as done (for "archive done cards after N days"). */
  doneAt?: number;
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
  automations?: BoardAutomations;
}

/** Simple Trello-like rules, applied whenever the organizer changes. */
export interface BoardAutomations {
  /** Cards moved into this list are marked as done. */
  doneListId?: string;
  /** Done cards are archived this many days after being completed. */
  archiveDoneDays?: number;
  /** Open cards whose date has passed move to this list. */
  overdueListId?: string;
}

/** Reusable card ("Checklist de plantão", "Revisão da semana"…). */
export interface OrgTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  labelIds: string[];
  checklist: string[];
  cover?: LabelColor;
}

/** A swapped on-call day: I gave `gave` away and/or took `took` from someone. */
export interface ShiftSwap {
  id: string;
  gave?: string;
  took?: string;
  with: string;
  note?: string;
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
  id?: string;
  enabled: boolean;
  name: string;
  location?: string;
  kind?: ShiftKind;
  /** Marks the next day as post-shift recovery (defaults to true for overnight/24h). */
  postShiftRest?: boolean;
  cycleStart: string;
  weeks: number[][];
  startTime?: string;
  endTime?: string;
  until?: string;
  extra: string[];
  skip: string[];
  color: LabelColor;
  /** Legacy optional field retained only for backward-compatible parsing; not displayed in UI. */
  rate?: number;
  /** Minutes before the start (start time, or 07:00) to notify. */
  reminder?: number;
  swaps: ShiftSwap[];
}

export interface OrgData {
  version: 2;
  boards: OrgBoard[];
  activeBoardId: string;
  cards: OrgCard[];
  labels: OrgLabel[];
  shifts: ShiftSchedule;
  /** Multi-location / multi-shift schedules (index 0 stays synced with `shifts`). */
  shiftSchedules?: ShiftSchedule[];
  /** Academic subjects with weekly study goals. */
  subjects?: StudySubject[];
  /** Dedicated exams with countdowns, syllabus topics, and shift conflict alerts. */
  exams?: OrgExam[];
  /** Registered concursos/editais with syllabus points and multiple exam dates. */
  editais?: OrgEdital[];
  /** Recurring weekly study blocks (time-blocking). */
  studyBlocks?: StudyBlock[];
  /** Spaced repetition reviews (1 / 7 / 15 / 30 days). */
  studyReviews?: SpacedReview[];
  /** Logged study sessions from timer or manual entry. */
  studySessions?: StudySession[];
  templates: OrgTemplate[];
  updatedAt: number;
}

export const ORGANIZER_FILE = 'organizador.json';

export function newId(): string {
  return (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 18);
}

export function defaultShifts(overrides: Partial<ShiftSchedule> = {}): ShiftSchedule {
  return {
    id: 'shift-primary',
    enabled: false,
    name: 'Plantão',
    kind: 'noturno',
    cycleStart: toIsoDate(new Date()),
    weeks: [[1, 3, 5], [2, 4]],
    extra: [],
    skip: [],
    color: 'violet',
    swaps: [],
    ...overrides,
  };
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
    subjects: [],
    exams: [],
    editais: [],
    studyBlocks: [],
    studyReviews: [],
    studySessions: [],
    templates: [],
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

const SHIFT_KINDS: ShiftKind[] = ['diurno', 'noturno', '24h', 'sobreaviso', 'outro'];

function parseShifts(raw: unknown, fallbackId = 'shift-primary'): ShiftSchedule {
  const d = defaultShifts({ id: fallbackId });
  if (!isObj(raw)) return d;
  const weeks = Array.isArray(raw.weeks)
    ? raw.weeks.filter(Array.isArray).map((w) => [...new Set((w as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort()).slice(0, 8)
    : d.weeks;
  const kind = SHIFT_KINDS.includes(raw.kind as ShiftKind) ? (raw.kind as ShiftKind) : undefined;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 40) : fallbackId,
    enabled: Boolean(raw.enabled),
    name: str(raw.name, 60) || d.name,
    ...(str(raw.location, 80) ? { location: str(raw.location, 80) } : {}),
    ...(kind ? { kind } : {}),
    ...(typeof raw.postShiftRest === 'boolean' ? { postShiftRest: raw.postShiftRest } : {}),
    cycleStart: DATE_RE.test(str(raw.cycleStart)) ? str(raw.cycleStart) : d.cycleStart,
    weeks: weeks.length ? weeks : d.weeks,
    ...(TIME_RE.test(str(raw.startTime)) ? { startTime: str(raw.startTime) } : {}),
    ...(TIME_RE.test(str(raw.endTime)) ? { endTime: str(raw.endTime) } : {}),
    ...(DATE_RE.test(str(raw.until)) ? { until: str(raw.until) } : {}),
    extra: dateList(raw.extra),
    skip: dateList(raw.skip),
    color: color(raw.color, 'violet'),
    ...(Number(raw.rate) > 0 ? { rate: Math.round(Number(raw.rate) * 100) / 100 } : {}),
    ...(reminderMinutes(raw.reminder) !== undefined ? { reminder: reminderMinutes(raw.reminder) } : {}),
    swaps: Array.isArray(raw.swaps)
      ? raw.swaps.filter(isObj).map((w) => ({
          id: typeof w.id === 'string' ? w.id : newId(),
          ...(DATE_RE.test(str(w.gave)) ? { gave: str(w.gave) } : {}),
          ...(DATE_RE.test(str(w.took)) ? { took: str(w.took) } : {}),
          with: str(w.with, 80),
          ...(str(w.note, 300) ? { note: str(w.note, 300) } : {}),
          createdAt: Number(w.createdAt) || Date.now(),
        })).filter((w) => w.gave || w.took)
      : [],
  };
}

function parseSubjects(raw: unknown): StudySubject[] {
  if (!Array.isArray(raw)) return [];
  const priorities: SubjectPriority[] = ['alta', 'media', 'baixa'];
  return raw
    .filter(isObj)
    .filter((s) => typeof s.id === 'string' && str(s.name, 100))
    .map((s) => ({
      id: String(s.id),
      name: str(s.name, 100),
      color: color(s.color, 'blue'),
      weeklyGoalMinutes: Math.max(30, Math.min(60 * 60, Math.round(Number(s.weeklyGoalMinutes) || 180))),
      priority: priorities.includes(s.priority as SubjectPriority) ? (s.priority as SubjectPriority) : 'media',
      ...(str(s.notes, 1000) ? { notes: str(s.notes, 1000) } : {}),
      ...(typeof s.sourceEditalId === 'string' && s.sourceEditalId.trim()
        ? { sourceEditalId: str(s.sourceEditalId, 80) }
        : {}),
      createdAt: Number(s.createdAt) || Date.now(),
    }));
}

function parseExams(raw: unknown, subjectIds: Set<string>): OrgExam[] {
  if (!Array.isArray(raw)) return [];
  const statuses: ExamStatus[] = ['agendada', 'em_revisao', 'concluida'];
  return raw
    .filter(isObj)
    .filter((e) => typeof e.id === 'string' && DATE_RE.test(str(e.date)))
    .map((e) => {
      const subjectId = typeof e.subjectId === 'string' && subjectIds.has(e.subjectId) ? e.subjectId : undefined;
      const topics: ExamTopic[] = Array.isArray(e.topics)
        ? e.topics
            .filter(isObj)
            .map((t) => ({
              id: typeof t.id === 'string' ? t.id : newId(),
              title: str(t.title, 200) || 'Tópico',
              mastery: MASTERY_ORDER.includes(t.mastery as TopicMastery) ? (t.mastery as TopicMastery) : 'nao_visto',
              ...(Number(t.questionsDone) > 0 ? { questionsDone: Math.floor(Number(t.questionsDone)) } : {}),
              ...(Number(t.questionsCorrect) >= 0 && Number(t.questionsDone) > 0
                ? { questionsCorrect: Math.min(Math.floor(Number(t.questionsDone)), Math.floor(Number(t.questionsCorrect))) }
                : {}),
            }))
        : [];
      return {
        id: String(e.id),
        title: str(e.title, 200) || 'Prova',
        ...(subjectId ? { subjectId } : {}),
        date: str(e.date),
        ...(TIME_RE.test(str(e.time)) ? { time: str(e.time) } : {}),
        ...(str(e.location, 120) ? { location: str(e.location, 120) } : {}),
        ...(Number.isFinite(Number(e.weight)) && Number(e.weight) > 0 ? { weight: Math.round(Number(e.weight) * 100) / 100 } : {}),
        ...(e.grade !== undefined && e.grade !== '' && Number.isFinite(Number(e.grade)) ? { grade: Math.round(Number(e.grade) * 100) / 100 } : {}),
        ...(Number.isFinite(Number(e.maxGrade)) && Number(e.maxGrade) > 0 ? { maxGrade: Math.round(Number(e.maxGrade) * 100) / 100 } : {}),
        status: statuses.includes(e.status as ExamStatus) ? (e.status as ExamStatus) : 'agendada',
        ...(str(e.notes, 4000) ? { notes: str(e.notes, 4000) } : {}),
        ...(reminderMinutes(e.reminder) !== undefined ? { reminder: reminderMinutes(e.reminder) } : {}),
        topics,
        createdAt: Number(e.createdAt) || Date.now(),
        updatedAt: Number(e.updatedAt) || Date.now(),
      };
    });
}

function parseStudyBlocks(raw: unknown, subjectIds: Set<string>): StudyBlock[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isObj)
    .filter((b) => typeof b.id === 'string' && typeof b.subjectId === 'string' && subjectIds.has(b.subjectId))
    .map((b) => ({
      id: String(b.id),
      subjectId: String(b.subjectId),
      weekday: Number.isInteger(Number(b.weekday)) && Number(b.weekday) >= 0 && Number(b.weekday) <= 6 ? Number(b.weekday) : 1,
      startTime: TIME_RE.test(str(b.startTime)) ? str(b.startTime) : '19:00',
      durationMinutes: Math.max(15, Math.min(600, Math.round(Number(b.durationMinutes) || 60))),
      ...(str(b.title, 120) ? { title: str(b.title, 120) } : {}),
      active: b.active !== false,
    }));
}

function parseStudyReviews(raw: unknown, subjectIds: Set<string>, examIds: Set<string>): SpacedReview[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isObj)
    .filter((r) => typeof r.id === 'string' && DATE_RE.test(str(r.dueDate)) && str(r.topic, 200))
    .map((r) => ({
      id: String(r.id),
      ...(typeof r.subjectId === 'string' && subjectIds.has(r.subjectId) ? { subjectId: r.subjectId } : {}),
      ...(typeof r.examId === 'string' && examIds.has(r.examId) ? { examId: r.examId } : {}),
      topic: str(r.topic, 200),
      studiedOn: DATE_RE.test(str(r.studiedOn)) ? str(r.studiedOn) : str(r.dueDate),
      intervalDays: REVIEW_INTERVALS.includes(Number(r.intervalDays) as ReviewInterval) ? (Number(r.intervalDays) as ReviewInterval) : 1,
      dueDate: str(r.dueDate),
      done: Boolean(r.done),
      ...(DATE_RE.test(str(r.doneOn)) ? { doneOn: str(r.doneOn) } : {}),
      ...(r.accuracyPct !== undefined && Number.isFinite(Number(r.accuracyPct)) ? { accuracyPct: Math.max(0, Math.min(100, Math.round(Number(r.accuracyPct)))) } : {}),
    }));
}

function parseStudySessions(raw: unknown, subjectIds: Set<string>, examIds: Set<string>): StudySession[] {
  if (!Array.isArray(raw)) return [];
  const modes: StudySessionMode[] = ['pomodoro', 'livre', 'manual'];
  return raw
    .filter(isObj)
    .filter((s) => typeof s.id === 'string' && DATE_RE.test(str(s.date)) && Number(s.minutes) > 0)
    .map((s) => ({
      id: String(s.id),
      ...(typeof s.subjectId === 'string' && subjectIds.has(s.subjectId) ? { subjectId: s.subjectId } : {}),
      ...(typeof s.examId === 'string' && examIds.has(s.examId) ? { examId: s.examId } : {}),
      ...(str(s.topic, 200) ? { topic: str(s.topic, 200) } : {}),
      date: str(s.date),
      minutes: Math.max(1, Math.min(1440, Math.round(Number(s.minutes)))),
      mode: modes.includes(s.mode as StudySessionMode) ? (s.mode as StudySessionMode) : 'manual',
      createdAt: Number(s.createdAt) || Date.now(),
    }));
}

function parseEditais(raw: unknown): OrgEdital[] {
  if (!Array.isArray(raw)) return [];
  const priorities: SubjectPriority[] = ['alta', 'media', 'baixa'];
  return raw
    .filter(isObj)
    .filter((e) => typeof e.id === 'string' && e.id.trim().length > 0)
    .map((e) => {
      const dates: EditalExamDate[] = Array.isArray(e.dates)
        ? e.dates
            .filter(isObj)
            .filter((d) => DATE_RE.test(str(d.date)))
            .map((d) => ({
              id: typeof d.id === 'string' && d.id ? d.id : newId(),
              label: str(d.label, 120) || 'Prova',
              date: str(d.date),
              ...(TIME_RE.test(str(d.time)) ? { time: str(d.time) } : {}),
              ...(str(d.location, 140) ? { location: str(d.location, 140) } : {}),
              kind: EDITAL_DATE_KIND_ORDER.includes(d.kind as EditalDateKind) ? (d.kind as EditalDateKind) : 'prova',
            }))
        : [];
      const points: EditalPoint[] = Array.isArray(e.points)
        ? e.points
            .filter(isObj)
            .filter((p) => str(p.title, 240))
            .map((p) => ({
              id: typeof p.id === 'string' && p.id ? p.id : newId(),
              subject: str(p.subject, 80) || 'Geral',
              ...(str(p.code, 24) ? { code: str(p.code, 24) } : {}),
              title: str(p.title, 240),
              mastery: MASTERY_ORDER.includes(p.mastery as TopicMastery) ? (p.mastery as TopicMastery) : 'nao_visto',
              ...(priorities.includes(p.priority as SubjectPriority) ? { priority: p.priority as SubjectPriority } : {}),
              ...(str(p.notes, 600) ? { notes: str(p.notes, 600) } : {}),
              ...(typeof p.linkedSubjectId === 'string' && p.linkedSubjectId.trim()
                ? { linkedSubjectId: str(p.linkedSubjectId, 80) }
                : {}),
            }))
        : [];
      return {
        id: String(e.id),
        title: str(e.title, 200) || 'Edital sem título',
        institution: str(e.institution, 120) || 'Concurso',
        ...(str(e.board, 80) ? { board: str(e.board, 80) } : {}),
        ...(str(e.role, 120) ? { role: str(e.role, 120) } : {}),
        ...(str(e.vacancies, 60) ? { vacancies: str(e.vacancies, 60) } : {}),
        ...(str(e.salary, 60) ? { salary: str(e.salary, 60) } : {}),
        ...(str(e.registrationFee, 60) ? { registrationFee: str(e.registrationFee, 60) } : {}),
        status: EDITAL_STATUS_ORDER.includes(e.status as EditalStatus) ? (e.status as EditalStatus) : 'aberto',
        color: color(e.color, 'blue'),
        ...(DATE_RE.test(str(e.openingDate)) ? { openingDate: str(e.openingDate) } : {}),
        ...(DATE_RE.test(str(e.boletoDueDate)) ? { boletoDueDate: str(e.boletoDueDate) } : {}),
        ...(BOLETO_STATUS_ORDER.includes(e.boletoStatus as BoletoStatus)
          ? { boletoStatus: e.boletoStatus as BoletoStatus }
          : {}),
        ...(DATE_RE.test(str(e.examDate)) ? { examDate: str(e.examDate) } : {}),
        ...(TIME_RE.test(str(e.examTime)) ? { examTime: str(e.examTime) } : {}),
        ...(str(e.location, 140) ? { location: str(e.location, 140) } : {}),
        ...(DATE_RE.test(str(e.prelimAnswerDate)) ? { prelimAnswerDate: str(e.prelimAnswerDate) } : {}),
        ...(DATE_RE.test(str(e.finalResultDate)) ? { finalResultDate: str(e.finalResultDate) } : {}),
        dates,
        points,
        ...(str(e.notes, 4000) ? { notes: str(e.notes, 4000) } : {}),
        ...(str(e.examNotes, 8000) ? { examNotes: str(e.examNotes, 8000) } : {}),
        createdAt: Number(e.createdAt) || Date.now(),
        updatedAt: Number(e.updatedAt) || Date.now(),
      };
    });
}

const reminderMinutes = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 60 * 24 * 14 ? Math.round(Number(v)) : undefined);

function parseAutomations(raw: unknown, columns: OrgColumn[]): BoardAutomations | undefined {
  if (!isObj(raw)) return undefined;
  const has = (id: unknown) => typeof id === 'string' && columns.some((c) => c.id === id);
  const a: BoardAutomations = {
    ...(has(raw.doneListId) ? { doneListId: String(raw.doneListId) } : {}),
    ...(Number(raw.archiveDoneDays) > 0 ? { archiveDoneDays: Math.min(365, Math.floor(Number(raw.archiveDoneDays))) } : {}),
    ...(has(raw.overdueListId) ? { overdueListId: String(raw.overdueListId) } : {}),
  };
  return Object.keys(a).length ? a : undefined;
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
      _auto: b.automations,
    })).map(({ _auto, ...b }) => {
      const automations = parseAutomations(_auto, b.columns);
      return automations ? { ...b, automations } : b;
    });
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
          ...(date && reminderMinutes(c.reminder) !== undefined ? { reminder: reminderMinutes(c.reminder) } : {}),
          ...(Number(c.doneAt) > 0 ? { doneAt: Number(c.doneAt) } : {}),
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
  const templates: OrgTemplate[] = Array.isArray(raw.templates)
    ? raw.templates.filter(isObj).map((t) => ({
        id: typeof t.id === 'string' ? t.id : newId(),
        name: str(t.name, 120) || str(t.title, 120) || 'Modelo',
        title: str(t.title, 300),
        description: str(t.description, 20000),
        labelIds: Array.isArray(t.labelIds) ? t.labelIds.map(String).filter((id) => labelIds.has(id)) : [],
        checklist: Array.isArray(t.checklist) ? t.checklist.map((x) => str(x, 500)).filter(Boolean).slice(0, 200) : [],
        ...(t.cover ? { cover: color(t.cover) } : {}),
      }))
    : [];
  const primaryShift = parseShifts(raw.shifts, 'shift-primary');
  const parsedMulti = Array.isArray(raw.shiftSchedules)
    ? raw.shiftSchedules.filter(isObj).map((item, idx) => parseShifts(item, idx === 0 ? 'shift-primary' : `shift-${idx + 1}`)).slice(0, 10)
    : [];
  const shiftSchedules = parsedMulti.length > 1 ? [primaryShift, ...parsedMulti.slice(1)] : [primaryShift];
  const shifts = primaryShift;

  const subjects = parseSubjects(raw.subjects);
  const subjectIds = new Set(subjects.map((s) => s.id));
  const exams = parseExams(raw.exams, subjectIds);
  const editais = parseEditais(raw.editais);
  const examIds = new Set(exams.map((e) => e.id));
  const studyBlocks = parseStudyBlocks(raw.studyBlocks, subjectIds);
  const studyReviews = parseStudyReviews(raw.studyReviews, subjectIds, examIds);
  const studySessions = parseStudySessions(raw.studySessions, subjectIds, examIds);

  return {
    version: 2,
    boards,
    activeBoardId,
    cards,
    labels,
    shifts,
    shiftSchedules,
    subjects,
    exams,
    editais,
    studyBlocks,
    studyReviews,
    studySessions,
    templates,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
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
  if (s.swaps?.some((w) => w.gave === iso)) return false;
  if (s.swaps?.some((w) => w.took === iso)) return true;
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
  const inCycle = isShiftDay({ ...s, extra: [], skip: [], swaps: [] }, iso);
  if (inCycle) {
    return s.skip.includes(iso) ? { ...s, skip: s.skip.filter((d) => d !== iso) } : { ...s, skip: [...s.skip, iso].sort() };
  }
  return s.extra.includes(iso) ? { ...s, extra: s.extra.filter((d) => d !== iso) } : { ...s, extra: [...s.extra, iso].sort() };
}

/** Normalized list of all shift schedules (keeps primary `data.shifts` as authoritative slot 0). */
export function allShiftSchedules(data: Pick<OrgData, 'shifts' | 'shiftSchedules'>): ShiftSchedule[] {
  if (data.shiftSchedules && data.shiftSchedules.length > 1) {
    return [data.shifts, ...data.shiftSchedules.slice(1)];
  }
  return [data.shifts];
}

/** Updates the multi-schedule array while keeping `data.shifts` synced with index 0. */
export function setShiftSchedules(data: OrgData, schedules: ShiftSchedule[], now = Date.now()): OrgData {
  const safe = schedules.length > 0 ? schedules : [defaultShifts()];
  return { ...data, shifts: safe[0], shiftSchedules: safe, updatedAt: now };
}

/** Returns every schedule that has an on-call shift on `iso`. */
export function shiftsOnDay(schedules: ShiftSchedule[], iso: string): ShiftSchedule[] {
  return schedules.filter((s) => isShiftDay(s, iso));
}

/** True if at least one schedule has a shift on `iso`. */
export function isAnyShiftDay(schedules: ShiftSchedule[], iso: string): boolean {
  return schedules.some((s) => isShiftDay(s, iso));
}

/** Returns the overnight/24h shift from the previous day that makes `iso` a post-shift recovery day. */
export function postShiftOnDay(schedules: ShiftSchedule[], iso: string): ShiftSchedule | null {
  const prev = addDays(iso, -1);
  for (const s of schedules) {
    if (isOvernightShift(s) && isShiftDay(s, prev)) return s;
  }
  return null;
}

/** Map of ISO day → active ShiftSchedules across all schedules in `[from, to]`. */
export function allShiftDaysInRange(schedules: ShiftSchedule[], from: string, to: string): Map<string, ShiftSchedule[]> {
  const map = new Map<string, ShiftSchedule[]>();
  for (let d = from, guard = 0; d <= to && guard < 800; d = addDays(d, 1), guard += 1) {
    const active = shiftsOnDay(schedules, d);
    if (active.length > 0) map.set(d, active);
  }
  return map;
}

/** Detects whether an exam collides with a shift on the same day or immediately after an overnight/24h shift. */
export function examShiftConflict(exam: Pick<OrgExam, 'date'>, schedules: ShiftSchedule[]): ExamShiftConflict | null {
  const sameDay = shiftsOnDay(schedules, exam.date);
  if (sameDay.length > 0) {
    return { kind: 'mesmo_dia', shiftName: sameDay[0].name, location: sameDay[0].location };
  }
  const post = postShiftOnDay(schedules, exam.date);
  if (post) {
    return { kind: 'pos_plantao', shiftName: post.name, location: post.location };
  }
  return null;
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
  const prev = data.cards.find((c) => c.id === card.id);
  const exists = Boolean(prev);
  const order = exists ? card.order : cardsInColumn(data, card.boardId, card.columnId).length;
  const next: OrgCard = { ...card, order, updatedAt: now };
  if (next.done && !next.doneAt) next.doneAt = prev?.done && prev.doneAt ? prev.doneAt : now;
  if (!next.done) delete next.doneAt;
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
  const schedules = allShiftSchedules(data);
  schedules.forEach((sched, idx) => {
    const uidPrefix = idx === 0 ? 'plantao' : `plantao-${sched.id ?? idx}`;
    for (const day of shiftDaysInRange(sched, addDays(today, -30), addDays(today, 365))) {
      const d = day.replace(/-/g, '');
      lines.push('BEGIN:VEVENT', `UID:${uidPrefix}-${d}@localdrive`, `DTSTAMP:${stamp}`);
      if (sched.startTime) {
        const end = sched.endTime ?? sched.startTime;
        const endDay = end <= sched.startTime ? addDays(day, 1) : day; // overnight
        lines.push(`DTSTART:${d}T${sched.startTime.replace(':', '')}00`, `DTEND:${endDay.replace(/-/g, '')}T${end.replace(':', '')}00`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(day, 1).replace(/-/g, '')}`);
      }
      const label = sched.location ? `${sched.name} (${sched.location})` : sched.name;
      lines.push(`SUMMARY:${icsEscape(label)}`, 'END:VEVENT');
    }
  });
  for (const exam of data.exams ?? []) {
    const d = exam.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:prova-${exam.id}@localdrive`, `DTSTAMP:${stamp}`);
    if (exam.time) {
      const t = exam.time.replace(':', '') + '00';
      lines.push(`DTSTART:${d}T${t}`, `DTEND:${d}T${t}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(exam.date, 1).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${icsEscape(`Prova: ${exam.title}`)}`);
    if (exam.location) lines.push(`LOCATION:${icsEscape(exam.location)}`);
    lines.push('END:VEVENT');
  }
  for (const edital of data.editais ?? []) {
    for (const { item } of editalEffectiveDates(edital)) {
      const d = item.date.replace(/-/g, '');
      lines.push('BEGIN:VEVENT', `UID:edital-${edital.id}-${item.id}@localdrive`, `DTSTAMP:${stamp}`);
      if (item.time) {
        const t = item.time.replace(':', '') + '00';
        lines.push(`DTSTART:${d}T${t}`, `DTEND:${d}T${t}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(item.date, 1).replace(/-/g, '')}`);
      }
      const paidTag = item.kind === 'pagamento' && edital.boletoStatus === 'pago' ? ' [Pago]' : '';
      lines.push(`SUMMARY:${icsEscape(`${item.label}${paidTag}: ${edital.title}`)}`);
      if (item.kind === 'pagamento' && edital.registrationFee) {
        lines.push(`DESCRIPTION:${icsEscape(`Taxa de inscrição: ${edital.registrationFee} (${edital.boletoStatus === 'pago' ? 'Pago' : 'Pendente'})`)}`);
      }
      if (item.location) lines.push(`LOCATION:${icsEscape(item.location)}`);
      lines.push('END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- plantões: horas, valores, trocas
/** Hours of one on-call day (overnight when the end is not after the start; 24h when equal). */
export function shiftHours(s: Pick<ShiftSchedule, 'startTime' | 'endTime'>): number {
  if (!s.startTime || !s.endTime) return 0;
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let d = m(s.endTime) - m(s.startTime);
  if (d <= 0) d += 24 * 60;
  return Math.round((d / 60) * 100) / 100;
}

export interface ShiftSummary {
  days: string[];
  count: number;
  hours: number;
  total: number;
  swapsGiven: number;
  swapsTaken: number;
}

export function shiftSummary(s: ShiftSchedule, from: string, to: string): ShiftSummary {
  const days = [...shiftDaysInRange(s, from, to)].sort();
  const h = shiftHours(s);
  const inRange = (d?: string) => Boolean(d && d >= from && d <= to);
  return {
    days,
    count: days.length,
    hours: Math.round(days.length * h * 100) / 100,
    total: Math.round(days.length * (s.rate ?? 0) * 100) / 100,
    swapsGiven: s.swaps.filter((w) => inRange(w.gave)).length,
    swapsTaken: s.swaps.filter((w) => inRange(w.took)).length,
  };
}

/** Spreadsheet (CSV with ";" as Excel in Portuguese expects) of the on-call days in a range. */
export function shiftsCsv(s: ShiftSchedule, from: string, to: string): string {
  const sum = shiftSummary(s, from, to);
  const money = (n: number) => n.toFixed(2).replace('.', ',');
  const hours = shiftHours(s);
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [['Data', 'Dia da semana', 'Início', 'Fim', 'Horas', 'Valor (R$)', 'Observação'].join(';')];
  for (const d of sum.days) {
    const swap = s.swaps.find((w) => w.took === d);
    rows.push(
      [formatShortDate(d), WEEKDAY_LONG[fromIsoDate(d).getDay()], s.startTime ?? '', s.endTime ?? '', hours ? String(hours).replace('.', ',') : '', s.rate ? money(s.rate) : '', swap ? cell(`Troca com ${swap.with}${swap.note ? ` – ${swap.note}` : ''}`) : '']
        .join(';')
    );
  }
  rows.push(['Total', `${sum.count} plantões`, '', '', String(sum.hours).replace('.', ','), money(sum.total), ''].join(';'));
  return '﻿' + rows.join('\r\n') + '\r\n';
}

/** Non-financial schedule CSV exporting all shift scales (date, weekday, scale, location, shift kind, times, hours, notes). */
export function schedulesCsv(schedules: ShiftSchedule[], from: string, to: string): string {
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [['Data', 'Dia da semana', 'Escala', 'Local', 'Turno', 'Início', 'Fim', 'Horas', 'Observação'].join(';')];
  let totalCount = 0;
  let totalHours = 0;
  const byDay = allShiftDaysInRange(schedules, from, to);
  for (const day of [...byDay.keys()].sort()) {
    for (const s of byDay.get(day)!) {
      const hours = shiftHours(s);
      totalCount += 1;
      totalHours += hours;
      const swap = s.swaps.find((w) => w.took === day);
      const isExtra = s.extra.includes(day);
      const obs = swap
        ? `Troca com ${swap.with}${swap.note ? ` – ${swap.note}` : ''}`
        : isExtra
          ? 'Plantão extra'
          : '';
      rows.push(
        [
          formatShortDate(day),
          WEEKDAY_LONG[fromIsoDate(day).getDay()],
          cell(s.name),
          cell(s.location ?? ''),
          s.kind ? SHIFT_KIND_LABEL[s.kind] : '',
          s.startTime ?? '',
          s.endTime ?? '',
          hours ? String(hours).replace('.', ',') : '',
          cell(obs),
        ].join(';')
      );
    }
  }
  rows.push(['Total', `${totalCount} ${totalCount === 1 ? 'plantão' : 'plantões'}`, '', '', '', '', '', String(Math.round(totalHours * 100) / 100).replace('.', ','), ''].join(';'));
  return '﻿' + rows.join('\r\n') + '\r\n';
}

export function addSwap(s: ShiftSchedule, swap: Omit<ShiftSwap, 'id' | 'createdAt'>, now = Date.now()): ShiftSchedule {
  if (!swap.gave && !swap.took) return s;
  return { ...s, swaps: [...s.swaps, { ...swap, id: newId(), createdAt: now }] };
}

export function removeSwap(s: ShiftSchedule, id: string): ShiftSchedule {
  return { ...s, swaps: s.swaps.filter((w) => w.id !== id) };
}

// ---------------------------------------------------------------- lembretes
export interface Reminder {
  /** Stable per occurrence, so a notification is shown only once. */
  key: string;
  at: number;
  title: string;
  body: string;
  cardId?: string;
}

export const REMINDER_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Na hora' },
  { value: 10, label: '10 minutos antes' },
  { value: 30, label: '30 minutos antes' },
  { value: 60, label: '1 hora antes' },
  { value: 120, label: '2 horas antes' },
  { value: 720, label: '12 horas antes' },
  { value: 1440, label: '1 dia antes' },
  { value: 2880, label: '2 dias antes' },
  { value: 10080, label: '1 semana antes' },
];

const at = (iso: string, time: string) => {
  const d = fromIsoDate(iso);
  d.setHours(Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0);
  return d.getTime();
};

/** Notifications due between `now - lookbackMs` and `now + horizonDays`. */
export function upcomingReminders(data: OrgData, now = Date.now(), horizonDays = 8, lookbackMs = 6 * 3600000): Reminder[] {
  const out: Reminder[] = [];
  const today = toIsoDate(new Date(now));
  const from = addDays(today, -1);
  const to = addDays(today, horizonDays + 14);
  const min = now - lookbackMs;
  const max = now + horizonDays * DAY_MS;
  for (const c of data.cards) {
    if (c.reminder === undefined || c.done || c.archived || !c.date) continue;
    for (const day of occurrencesInRange({ ...c, endDate: undefined }, from, to)) {
      const when = at(day, c.time ?? '09:00') - c.reminder * 60000;
      if (when < min || when > max) continue;
      out.push({ key: `c:${c.id}:${day}:${c.reminder}`, at: when, title: c.title, body: `${formatLongDate(day)}${c.time ? ` às ${c.time}` : ''}`, cardId: c.id });
    }
  }
  allShiftSchedules(data).forEach((s, idx) => {
    if (s.reminder === undefined) return;
    for (const day of shiftDaysInRange(s, from, to)) {
      const when = at(day, s.startTime ?? '07:00') - s.reminder * 60000;
      if (when < min || when > max) continue;
      const key = idx === 0 ? `s:${day}:${s.reminder}` : `s:${s.id ?? idx}:${day}:${s.reminder}`;
      out.push({
        key,
        at: when,
        title: s.location ? `${s.name} · ${s.location}` : s.name,
        body: `${formatLongDate(day)}${s.startTime ? ` às ${s.startTime}` : ''}${s.endTime ? ` até ${s.endTime}` : ''}`,
      });
    }
  });
  for (const exam of data.exams ?? []) {
    if (exam.reminder === undefined || exam.status === 'concluida') continue;
    const when = at(exam.date, exam.time ?? '08:00') - exam.reminder * 60000;
    if (when < min || when > max) continue;
    out.push({
      key: `e:${exam.id}:${exam.date}:${exam.reminder}`,
      at: when,
      title: `Prova: ${exam.title}`,
      body: `${formatLongDate(exam.date)}${exam.time ? ` às ${exam.time}` : ''}${exam.location ? ` · ${exam.location}` : ''}`,
    });
  }
  for (const edital of data.editais ?? []) {
    if (isEditalConcluded(edital.status)) continue;
    for (const { item } of editalEffectiveDates(edital)) {
      if (
        item.kind !== 'prova' &&
        item.kind !== 'pagamento' &&
        item.kind !== 'inscricao' &&
        item.kind !== 'gabarito' &&
        item.kind !== 'resultado'
      ) {
        continue;
      }
      if (item.kind === 'pagamento' && edital.boletoStatus === 'pago') {
        continue;
      }
      // Default 1 day before reminder for key concurso milestone dates
      const when = at(item.date, item.time ?? '08:00') - 1440 * 60000;
      if (when < min || when > max) continue;
      out.push({
        key: `ed:${edital.id}:${item.id}:${item.date}`,
        at: when,
        title: `${item.label}: ${edital.title}`,
        body: `${formatLongDate(item.date)}${item.time ? ` às ${item.time}` : ''}${item.location ? ` · ${item.location}` : ''}`,
      });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------------------------------------------------------------- automações
/** Applies every board's rules. Returns the same object when nothing changes. */
export function applyAutomations(data: OrgData, now = Date.now()): OrgData {
  const today = toIsoDate(new Date(now));
  let changed = false;
  const byBoard = new Map(data.boards.map((b) => [b.id, b.automations]));
  const cards = data.cards.map((c) => {
    const a = byBoard.get(c.boardId);
    if (!a || c.columnId === INBOX) return c;
    let next = c;
    if (a.doneListId) {
      const inDone = c.columnId === a.doneListId;
      if (inDone && !c.done) next = { ...next, done: true, doneAt: now };
    }
    if (next.done && !next.doneAt) next = { ...next, doneAt: now };
    if (a.archiveDoneDays && next.done && !next.archived && next.doneAt && now - next.doneAt >= a.archiveDoneDays * DAY_MS) next = { ...next, archived: true };
    if (a.overdueListId && !next.done && !next.archived && next.repeat === 'none' && next.columnId !== a.overdueListId) {
      const end = next.endDate ?? next.date;
      if (end && end < today) next = { ...next, columnId: a.overdueListId, order: -1 };
    }
    if (next !== c) {
      changed = true;
      return { ...next, updatedAt: now };
    }
    return c;
  });
  return changed ? { ...data, cards, updatedAt: now } : data;
}

// ---------------------------------------------------------------- modelos
export function templateFromCard(card: OrgCard, name?: string): OrgTemplate {
  return {
    id: newId(),
    name: (name ?? card.title).slice(0, 120) || 'Modelo',
    title: card.title,
    description: card.description,
    labelIds: [...card.labelIds],
    checklist: card.checklist.map((i) => i.text),
    ...(card.cover ? { cover: card.cover } : {}),
  };
}

export function cardFromTemplate(t: OrgTemplate, boardId: string, columnId: string, patch: Partial<OrgCard> = {}, now = Date.now()): OrgCard {
  return newCard(boardId, columnId, {
    title: t.title || t.name,
    description: t.description,
    labelIds: [...t.labelIds],
    checklist: t.checklist.map((text) => ({ id: newId(), text, done: false })),
    ...(t.cover ? { cover: t.cover } : {}),
    ...patch,
  }, now);
}

// ---------------------------------------------------------------- busca global
export interface OrgSearchEntry {
  id: string;
  title: string;
  text: string;
  date?: string;
  where: string;
  done: boolean;
}

/** Small index the main search uses (kept in localStorage, no folder access needed). */
export function organizerSearchIndex(data: OrgData): OrgSearchEntry[] {
  const boards = new Map(data.boards.map((b) => [b.id, b]));
  const cardEntries: OrgSearchEntry[] = data.cards
    .filter((c) => !c.archived)
    .map((c) => {
      const b = boards.get(c.boardId);
      const list = b?.columns.find((col) => col.id === c.columnId)?.title;
      return {
        id: c.id,
        title: c.title,
        text: [c.description.slice(0, 400), ...c.checklist.map((i) => i.text)].join(' ').slice(0, 600),
        ...(c.date ? { date: c.date } : {}),
        where: c.columnId === INBOX ? 'Caixa de entrada' : `${b?.name ?? 'Quadro'} › ${list ?? 'Lista'}`,
        done: c.done,
      };
    });
  const editalEntries: OrgSearchEntry[] = (data.editais ?? []).map((ed) => {
    const firstDate = editalEffectiveDates(ed)[0]?.item.date;
    return {
      id: `edital:${ed.id}`,
      title: ed.title,
      text: [
        ed.institution,
        ed.board ?? '',
        ed.role ?? '',
        ed.vacancies ?? '',
        ed.salary ?? '',
        ed.registrationFee ?? '',
        ...ed.points.slice(0, 25).map((p) => `${p.subject} ${p.title}`),
      ]
        .join(' ')
        .slice(0, 600),
      ...(firstDate ? { date: firstDate } : {}),
      where: `Editais › ${ed.institution}`,
      done: isEditalConcluded(ed.status),
    };
  });
  return [...cardEntries, ...editalEntries];
}

export function searchOrganizer(index: OrgSearchEntry[], query: string, limit = 8): OrgSearchEntry[] {
  const words = query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const scored: Array<{ e: OrgSearchEntry; score: number }> = [];
  for (const e of index) {
    const title = norm(e.title);
    const hay = `${title} ${norm(e.text)} ${norm(e.where)}`;
    if (!words.every((w) => hay.includes(w))) continue;
    scored.push({ e, score: (words.every((w) => title.includes(w)) ? 2 : 0) + (e.done ? 0 : 1) });
  }
  return scored.sort((a, b) => b.score - a.score || a.e.title.localeCompare(b.e.title, 'pt-BR')).slice(0, limit).map((x) => x.e);
}

// ---------------------------------------------------------------- merge (computer + phone)
/**
 * Combines two versions edited at the same time (computer and phone), both
 * started from the version saved at `base` (its updatedAt): each card keeps
 * its newest edit; a card missing on one side was deleted there, unless it
 * was created or edited after `base`. Boards, labels, on-call days and
 * templates come from the version saved last.
 */
export function mergeOrganizer(mine: OrgData, theirs: OrgData, base: number): OrgData {
  const newer = theirs.updatedAt > mine.updatedAt ? theirs : mine;
  const keep = (c: OrgCard, other: OrgData) => other.cards.some((x) => x.id === c.id) || c.createdAt > base || c.updatedAt > base;
  const byId = new Map<string, OrgCard>();
  for (const c of mine.cards) if (keep(c, theirs)) byId.set(c.id, c);
  for (const c of theirs.cards) {
    if (!keep(c, mine)) continue;
    const cur = byId.get(c.id);
    if (!cur || c.updatedAt > cur.updatedAt) byId.set(c.id, c);
  }
  // Merge exams by id keeping newest edit
  const examById = new Map<string, OrgExam>();
  const myExams = mine.exams ?? [];
  const theirExams = theirs.exams ?? [];
  const keepExam = (e: OrgExam, other: OrgExam[]) => other.some((x) => x.id === e.id) || e.createdAt > base || e.updatedAt > base;
  for (const e of myExams) if (keepExam(e, theirExams)) examById.set(e.id, e);
  for (const e of theirExams) {
    if (!keepExam(e, myExams)) continue;
    const cur = examById.get(e.id);
    if (!cur || e.updatedAt > cur.updatedAt) examById.set(e.id, e);
  }
  // Merge editais by id keeping newest edit
  const editalById = new Map<string, OrgEdital>();
  const myEditais = mine.editais ?? [];
  const theirEditais = theirs.editais ?? [];
  const keepEdital = (e: OrgEdital, other: OrgEdital[]) => other.some((x) => x.id === e.id) || e.createdAt > base || e.updatedAt > base;
  for (const e of myEditais) if (keepEdital(e, theirEditais)) editalById.set(e.id, e);
  for (const e of theirEditais) {
    if (!keepEdital(e, myEditais)) continue;
    const cur = editalById.get(e.id);
    if (!cur || e.updatedAt > cur.updatedAt) editalById.set(e.id, e);
  }
  // Union study sessions by id so focus logs from phone and PC never vanish
  const sessionById = new Map<string, StudySession>();
  for (const s of [...(mine.studySessions ?? []), ...(theirs.studySessions ?? [])]) sessionById.set(s.id, s);

  return {
    ...newer,
    cards: [...byId.values()],
    exams: [...examById.values()],
    editais: [...editalById.values()],
    studySessions: [...sessionById.values()],
    updatedAt: Math.max(mine.updatedAt, theirs.updatedAt),
  };
}
