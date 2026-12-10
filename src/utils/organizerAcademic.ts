/**
 * Academic & multi-shift domain types and pure helpers for the Organizador:
 * - Multiple on-call schedules (locations, shift kinds, automatic post-shift rest, swap balances)
 * - Exams center (countdowns, syllabus topics with mastery, shift conflict detection)
 * - Study schedule (subjects & weekly goals, weekly time-blocking + auto-suggest,
 *   spaced repetition 1/7/15/30d, focus timer session logging)
 *
 * Strictly non-financial: focused 100% on study planning, exams, and shift routines.
 */
import type { LabelColor, ShiftSchedule } from './organizer';

export type ShiftKind = 'diurno' | 'noturno' | '24h' | 'sobreaviso' | 'outro';

export const SHIFT_KIND_LABEL: Record<ShiftKind, string> = {
  diurno: 'Diurno',
  noturno: 'Noturno',
  '24h': '24 horas',
  sobreaviso: 'Sobreaviso',
  outro: 'Outro',
};

export type SubjectPriority = 'alta' | 'media' | 'baixa';

export const PRIORITY_LABEL: Record<SubjectPriority, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

export interface LinkedMaterial {
  id: string;
  name: string;
  /** Relative path inside the user's connected workspace folder. */
  path: string;
  size?: number;
  kind?: string;
}

export type ErrorReason = 'base' | 'atencao' | 'pegadinha' | 'tempo' | 'outro';

export const ERROR_REASON_ORDER: ErrorReason[] = ['base', 'atencao', 'pegadinha', 'tempo', 'outro'];

export const ERROR_REASON_LABEL: Record<ErrorReason, string> = {
  base: 'Falta de base',
  atencao: 'Falta de atenção',
  pegadinha: 'Pegadinha / interpretação',
  tempo: 'Tempo insuficiente',
  outro: 'Outro motivo',
};

export interface ExamErrorEntry {
  id: string;
  topicId?: string;
  question: string;
  reason: ErrorReason;
  correction: string;
  createdAt: number;
  sentToReview?: boolean;
}

export interface StudySubject {
  id: string;
  name: string;
  color: LabelColor;
  /** Target study minutes per week (e.g. 240 = 4h/semana). */
  weeklyGoalMinutes: number;
  priority: SubjectPriority;
  notes?: string;
  /** Edital ID when created/linked from an edital discipline or point. */
  sourceEditalId?: string;
  linkedFiles?: LinkedMaterial[];
  createdAt: number;
}

export type TopicMastery = 'nao_visto' | 'estudado' | 'revisado' | 'dominado';

export const MASTERY_LABEL: Record<TopicMastery, string> = {
  nao_visto: 'Não visto',
  estudado: 'Estudado',
  revisado: 'Revisado',
  dominado: 'Dominado',
};

export const MASTERY_WEIGHT: Record<TopicMastery, number> = {
  nao_visto: 0,
  estudado: 0.45,
  revisado: 0.75,
  dominado: 1,
};

export const MASTERY_ORDER: TopicMastery[] = ['nao_visto', 'estudado', 'revisado', 'dominado'];

export interface ExamTopic {
  id: string;
  title: string;
  mastery: TopicMastery;
  questionsDone?: number;
  questionsCorrect?: number;
}

export type ExamStatus = 'agendada' | 'em_revisao' | 'concluida';

export const EXAM_STATUS_LABEL: Record<ExamStatus, string> = {
  agendada: 'Agendada',
  em_revisao: 'Em revisão',
  concluida: 'Concluída',
};

export interface OrgExam {
  id: string;
  title: string;
  subjectId?: string;
  /** Local ISO date YYYY-MM-DD */
  date: string;
  /** Optional HH:MM */
  time?: string;
  location?: string;
  weight?: number;
  grade?: number;
  maxGrade?: number;
  status: ExamStatus;
  notes?: string;
  /** Minutes before exam to notify. */
  reminder?: number;
  topics: ExamTopic[];
  errors?: ExamErrorEntry[];
  linkedFiles?: LinkedMaterial[];
  createdAt: number;
  updatedAt: number;
}

export interface StudyBlock {
  id: string;
  subjectId: string;
  /** 0 = Sunday .. 6 = Saturday */
  weekday: number;
  /** HH:MM */
  startTime: string;
  durationMinutes: number;
  title?: string;
  active: boolean;
}

export type ReviewInterval = 1 | 7 | 15 | 30;
export const REVIEW_INTERVALS: ReviewInterval[] = [1, 7, 15, 30];

export interface SpacedReview {
  id: string;
  subjectId?: string;
  examId?: string;
  topic: string;
  /** ISO date YYYY-MM-DD when the topic was initially studied. */
  studiedOn: string;
  intervalDays: ReviewInterval;
  /** ISO date YYYY-MM-DD when this review is due. */
  dueDate: string;
  done: boolean;
  doneOn?: string;
  accuracyPct?: number;
}

export type StudySessionMode = 'pomodoro' | 'livre' | 'manual';

export interface StudySession {
  id: string;
  subjectId?: string;
  examId?: string;
  topic?: string;
  /** ISO date YYYY-MM-DD */
  date: string;
  minutes: number;
  mode: StudySessionMode;
  createdAt: number;
}

export interface ExamProgress {
  total: number;
  studied: number;
  mastered: number;
  pct: number;
  questionsDone: number;
  questionsCorrect: number;
  accuracyPct: number | null;
}

export interface ExamShiftConflict {
  kind: 'mesmo_dia' | 'pos_plantao';
  shiftName: string;
  location?: string;
}

export interface SwapBalance {
  person: string;
  /** Shifts you gave away to this colleague (you owe them). */
  given: number;
  /** Shifts you covered for this colleague (they owe you). */
  taken: number;
  /** Positive = they owe you; negative = you owe them; 0 = even. */
  net: number;
}

const DAY_MS = 86400000;

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function fmtIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftIso(iso: string, n: number): string {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return fmtIso(d);
}

/** Integer days from `today` to `targetIso` (0 = today, 1 = tomorrow, -1 = yesterday). */
export function daysUntil(targetIso: string, todayIso: string): number {
  return Math.round((parseIso(targetIso).getTime() - parseIso(todayIso).getTime()) / DAY_MS);
}

/** Short human countdown badge text (unboxed metadata). */
export function countdownLabel(targetIso: string, todayIso: string): string {
  const diff = daysUntil(targetIso, todayIso);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Amanhã';
  if (diff > 1) return `D-${diff}`;
  if (diff === -1) return 'Ontem';
  return `há ${Math.abs(diff)} d`;
}

/** Format minutes cleanly as "2h 30min", "4h", or "45min". */
export function formatStudyMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}min`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}min`;
}

/** True when a shift runs overnight or 24h and therefore triggers a post-shift recovery day. */
export function isOvernightShift(s: Pick<ShiftSchedule, 'startTime' | 'endTime' | 'kind' | 'postShiftRest'>): boolean {
  if (s.postShiftRest === false) return false;
  if (s.postShiftRest === true) return true;
  if (s.kind === 'noturno' || s.kind === '24h') return true;
  if (s.startTime && s.endTime && s.endTime <= s.startTime) return true;
  return false;
}

/** Computes syllabus mastery and question accuracy stats for an exam. */
export function examProgress(exam: Pick<OrgExam, 'topics'>): ExamProgress {
  const total = exam.topics.length;
  let score = 0;
  let studied = 0;
  let mastered = 0;
  let questionsDone = 0;
  let questionsCorrect = 0;
  for (const t of exam.topics) {
    score += MASTERY_WEIGHT[t.mastery] ?? 0;
    if (t.mastery !== 'nao_visto') studied += 1;
    if (t.mastery === 'dominado') mastered += 1;
    if (t.questionsDone && t.questionsDone > 0) {
      questionsDone += t.questionsDone;
      questionsCorrect += Math.min(t.questionsDone, t.questionsCorrect ?? 0);
    }
  }
  const pct = total > 0 ? Math.round((score / total) * 100) : 0;
  const accuracyPct = questionsDone > 0 ? Math.round((questionsCorrect / questionsDone) * 100) : null;
  return { total, studied, mastered, pct, questionsDone, questionsCorrect, accuracyPct };
}

/** Generates the 4 standard spaced repetition reviews (1, 7, 15, 30 days) for a studied topic. */
export function createSpacedReviews(
  topic: string,
  studiedOn: string,
  idGen: () => string,
  opts?: { subjectId?: string; examId?: string }
): SpacedReview[] {
  const clean = topic.trim().slice(0, 200);
  if (!clean) return [];
  return REVIEW_INTERVALS.map((intervalDays) => ({
    id: idGen(),
    ...(opts?.subjectId ? { subjectId: opts.subjectId } : {}),
    ...(opts?.examId ? { examId: opts.examId } : {}),
    topic: clean,
    studiedOn,
    intervalDays,
    dueDate: shiftIso(studiedOn, intervalDays),
    done: false,
  }));
}

/** Total study minutes logged in the 7-day week starting on `weekStartIso` (Sunday). */
export function weeklyStudyMinutes(sessions: StudySession[], weekStartIso: string): number {
  const weekEnd = shiftIso(weekStartIso, 6);
  let total = 0;
  for (const s of sessions) {
    if (s.date >= weekStartIso && s.date <= weekEnd) total += s.minutes;
  }
  return total;
}

/** Study minutes logged per subject in the week starting on `weekStartIso`. */
export function weeklyMinutesBySubject(sessions: StudySession[], weekStartIso: string): Map<string, number> {
  const weekEnd = shiftIso(weekStartIso, 6);
  const map = new Map<string, number>();
  for (const s of sessions) {
    if (s.date < weekStartIso || s.date > weekEnd) continue;
    const key = s.subjectId ?? '__geral';
    map.set(key, (map.get(key) ?? 0) + s.minutes);
  }
  return map;
}

/** Consecutive days with at least one study session ending today (or yesterday if none yet today). */
export function studyStreakDays(sessions: StudySession[], todayIso: string): number {
  const dates = new Set(sessions.filter((s) => s.minutes > 0 && s.date <= todayIso).map((s) => s.date));
  if (dates.size === 0) return 0;
  let cursor = dates.has(todayIso) ? todayIso : shiftIso(todayIso, -1);
  if (!dates.has(cursor)) return 0;
  let streak = 0;
  while (dates.has(cursor) && streak < 3660) {
    streak += 1;
    cursor = shiftIso(cursor, -1);
  }
  return streak;
}

/** Aggregates shift swaps per colleague across all schedules to show who owes whom. */
export function computeSwapBalances(schedules: ShiftSchedule[]): SwapBalance[] {
  const map = new Map<string, { person: string; given: number; taken: number }>();
  for (const s of schedules) {
    for (const w of s.swaps) {
      const person = w.with.trim();
      if (!person) continue;
      const key = person.toLowerCase();
      const cur = map.get(key) ?? { person, given: 0, taken: 0 };
      if (w.gave) cur.given += 1;
      if (w.took) cur.taken += 1;
      map.set(key, cur);
    }
  }
  return [...map.values()]
    .map((x) => ({ ...x, net: x.taken - x.given }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.person.localeCompare(b.person, 'pt-BR'));
}

/**
 * Smart weekly study-block suggester:
 * Looks at each subject's remaining weekly minutes (`weeklyGoalMinutes - existingBlocks`),
 * prioritizes high-priority subjects and avoids days with shifts or post-shift recovery.
 */
export function suggestWeeklyStudyBlocks(
  subjects: StudySubject[],
  existingBlocks: StudyBlock[],
  busyWeekdays: Set<number>,
  postShiftWeekdays: Set<number>,
  idGen: () => string
): StudyBlock[] {
  if (subjects.length === 0) return [];
  const scheduledBySubject = new Map<string, number>();
  const minutesOnDay = new Map<number, number>();
  for (let wd = 0; wd < 7; wd += 1) minutesOnDay.set(wd, 0);

  for (const b of existingBlocks) {
    if (!b.active) continue;
    scheduledBySubject.set(b.subjectId, (scheduledBySubject.get(b.subjectId) ?? 0) + b.durationMinutes);
    minutesOnDay.set(b.weekday, (minutesOnDay.get(b.weekday) ?? 0) + b.durationMinutes);
  }

  const priorityRank: Record<SubjectPriority, number> = { alta: 0, media: 1, baixa: 2 };
  const orderedSubjects = [...subjects].sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority] || b.weeklyGoalMinutes - a.weeklyGoalMinutes
  );

  // Rank candidate weekdays: free days first, then post-shift (light), then shift days last.
  const pickBestWeekday = (): number => {
    const candidates = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun
    candidates.sort((a, b) => {
      const score = (wd: number) => {
        const penalty = busyWeekdays.has(wd) ? 600 : postShiftWeekdays.has(wd) ? 240 : 0;
        return penalty + (minutesOnDay.get(wd) ?? 0);
      };
      return score(a) - score(b);
    });
    return candidates[0];
  };

  const slots = ['08:00', '10:00', '14:00', '16:00', '19:00', '20:30'];
  const nextStartForDay = (wd: number, all: StudyBlock[]): string => {
    const used = new Set(all.filter((b) => b.active && b.weekday === wd).map((b) => b.startTime));
    for (const s of slots) if (!used.has(s)) return s;
    return '21:00';
  };

  const created: StudyBlock[] = [];
  const all = [...existingBlocks];

  for (const sub of orderedSubjects) {
    let remaining = Math.max(0, sub.weeklyGoalMinutes - (scheduledBySubject.get(sub.id) ?? 0));
    let guard = 0;
    while (remaining >= 30 && guard < 12) {
      guard += 1;
      const chunk = remaining >= 120 ? 90 : remaining >= 60 ? 60 : remaining;
      const wd = pickBestWeekday();
      const block: StudyBlock = {
        id: idGen(),
        subjectId: sub.id,
        weekday: wd,
        startTime: nextStartForDay(wd, all),
        durationMinutes: chunk,
        active: true,
      };
      created.push(block);
      all.push(block);
      minutesOnDay.set(wd, (minutesOnDay.get(wd) ?? 0) + chunk);
      remaining -= chunk;
    }
  }

  return created;
}

// ---------------------------------------------------------------- editais & concursos

export type EditalStatus = 'aberto' | 'inscrito' | 'previsto' | 'concluido' | 'encerrado';

export const EDITAL_STATUS_ORDER: EditalStatus[] = ['aberto', 'inscrito', 'previsto', 'concluido', 'encerrado'];

export const EDITAL_STATUS_LABEL: Record<EditalStatus, string> = {
  aberto: 'Aberto',
  inscrito: 'Inscrito',
  previsto: 'Previsto',
  concluido: 'Concluído',
  encerrado: 'Encerrado',
};

export function isEditalConcluded(status: EditalStatus): boolean {
  return status === 'concluido' || status === 'encerrado';
}

export type BoletoStatus = 'pendente' | 'pago';

export const BOLETO_STATUS_ORDER: BoletoStatus[] = ['pendente', 'pago'];

export const BOLETO_STATUS_LABEL: Record<BoletoStatus, string> = {
  pendente: 'Pendente',
  pago: 'Pago',
};

export type EditalDateKind = 'prova' | 'inscricao' | 'pagamento' | 'gabarito' | 'etapa' | 'resultado';

export const EDITAL_DATE_KIND_ORDER: EditalDateKind[] = [
  'prova',
  'inscricao',
  'pagamento',
  'gabarito',
  'etapa',
  'resultado',
];

export const EDITAL_DATE_KIND_LABEL: Record<EditalDateKind, string> = {
  prova: 'Prova',
  inscricao: 'Inscrição / Abertura',
  pagamento: 'Boleto / Pagamento',
  gabarito: 'Gabarito Preliminar',
  etapa: 'Etapa',
  resultado: 'Resultado Definitivo',
};

export interface EditalExamDate {
  id: string;
  label: string;
  /** Local ISO date YYYY-MM-DD */
  date: string;
  /** Optional HH:MM */
  time?: string;
  location?: string;
  kind: EditalDateKind;
}

export interface EditalPoint {
  id: string;
  /** Disciplina / bloco do edital (ex.: "Direito Constitucional", "Clínica Médica"). */
  subject: string;
  /** Código opcional do item no edital (ex.: "1.2", "3.4.1"). */
  code?: string;
  title: string;
  mastery: TopicMastery;
  priority?: SubjectPriority;
  notes?: string;
  /** ID of linked StudySubject when marked as a study subject. */
  linkedSubjectId?: string;
}

export interface OrgEdital {
  id: string;
  /** Nome do concurso / edital (ex.: "TRT 2ª Região — Analista"). */
  title: string;
  /** Órgão ou instituição (ex.: "TRT-2", "Ebserh", "Polícia Federal"). */
  institution: string;
  /** Banca organizadora (ex.: "Cebraspe", "FGV", "FCC", "Vunesp"). */
  board?: string;
  /** Cargo ou especialidade. */
  role?: string;
  /** Quantitativo de vagas (ex.: "50", "12 + CR"). */
  vacancies?: string;
  /** Remuneração / salário (ex.: "R$ 8.500,00"). */
  salary?: string;
  /** Taxa de inscrição (ex.: "R$ 120,00"). */
  registrationFee?: string;
  status: EditalStatus;
  color: LabelColor;
  /** Dia de abertura do edital / inscrições (YYYY-MM-DD). */
  openingDate?: string;
  /** Dia de vencimento/pagamento do boleto (YYYY-MM-DD). */
  boletoDueDate?: string;
  /** Situação de pagamento do boleto de inscrição ('pendente' ou 'pago'). */
  boletoStatus?: BoletoStatus;
  /** Data principal da prova (YYYY-MM-DD), opcional se cadastrada em `dates`. */
  examDate?: string;
  examTime?: string;
  location?: string;
  /** Dia de liberação do gabarito preliminar (YYYY-MM-DD). */
  prelimAnswerDate?: string;
  /** Dia dos resultados definitivos (YYYY-MM-DD). */
  finalResultDate?: string;
  /** Datas de provas e etapas do concurso. */
  dates: EditalExamDate[];
  /** Pontos / tópicos do conteúdo programático do edital. */
  points: EditalPoint[];
  notes?: string;
  /** Anotações, bibliografia e estratégia da prova exibidas na aba Provas. */
  examNotes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface EditalSubjectProgress {
  subject: string;
  total: number;
  studied: number;
  mastered: number;
  pct: number;
}

export interface EditalProgress {
  total: number;
  studied: number;
  mastered: number;
  pct: number;
  bySubject: EditalSubjectProgress[];
}

export interface EditalPointMatch {
  edital: OrgEdital;
  point: EditalPoint;
  nextExamDate: EditalExamDate | null;
}

export interface EditalDateEntry {
  edital: OrgEdital;
  dateItem: EditalExamDate;
  daysLeft: number;
  isPrimarySynthetic: boolean;
}

/** Accent-insensitive lowercase text normalization for Portuguese search. */
export function normalizeEditalSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Computes overall and per-discipline mastery progress for an edital. */
export function editalProgress(edital: Pick<OrgEdital, 'points'>): EditalProgress {
  const total = edital.points.length;
  let score = 0;
  let studied = 0;
  let mastered = 0;
  const groups = new Map<string, { subject: string; total: number; studied: number; mastered: number; score: number }>();

  for (const p of edital.points) {
    const w = MASTERY_WEIGHT[p.mastery] ?? 0;
    score += w;
    if (p.mastery !== 'nao_visto') studied += 1;
    if (p.mastery === 'dominado') mastered += 1;

    const subjectName = p.subject.trim() || 'Geral';
    const key = subjectName.toLowerCase();
    const cur = groups.get(key) ?? { subject: subjectName, total: 0, studied: 0, mastered: 0, score: 0 };
    cur.total += 1;
    cur.score += w;
    if (p.mastery !== 'nao_visto') cur.studied += 1;
    if (p.mastery === 'dominado') cur.mastered += 1;
    groups.set(key, cur);
  }

  const bySubject: EditalSubjectProgress[] = [...groups.values()]
    .map((g) => ({
      subject: g.subject,
      total: g.total,
      studied: g.studied,
      mastered: g.mastered,
      pct: g.total > 0 ? Math.round((g.score / g.total) * 100) : 0,
    }))
    .sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'));

  return {
    total,
    studied,
    mastered,
    pct: total > 0 ? Math.round((score / total) * 100) : 0,
    bySubject,
  };
}

/**
 * Returns every date associated with an edital sorted chronologically.
 * Synthesizes structured milestone dates (abertura, boleto, prova principal,
 * gabarito preliminar e resultado definitivo) whenever not already duplicated in `dates`.
 */
export function editalEffectiveDates(
  edital: Pick<
    OrgEdital,
    'id' | 'openingDate' | 'boletoDueDate' | 'examDate' | 'examTime' | 'location' | 'prelimAnswerDate' | 'finalResultDate' | 'dates'
  >
): Array<{ item: EditalExamDate; synthetic: boolean }> {
  const list: Array<{ item: EditalExamDate; synthetic: boolean }> = edital.dates.map((d) => ({ item: d, synthetic: false }));

  if (edital.openingDate) {
    const alreadyHas = edital.dates.some((d) => d.date === edital.openingDate && d.kind === 'inscricao');
    if (!alreadyHas) {
      list.push({
        item: {
          id: `${edital.id}-opening-date`,
          label: 'Abertura das Inscrições',
          date: edital.openingDate,
          kind: 'inscricao',
        },
        synthetic: true,
      });
    }
  }

  if (edital.boletoDueDate) {
    const alreadyHas = edital.dates.some((d) => d.date === edital.boletoDueDate && d.kind === 'pagamento');
    if (!alreadyHas) {
      list.push({
        item: {
          id: `${edital.id}-boleto-date`,
          label: 'Vencimento do Boleto',
          date: edital.boletoDueDate,
          kind: 'pagamento',
        },
        synthetic: true,
      });
    }
  }

  if (edital.examDate) {
    const alreadyHas = edital.dates.some((d) => d.date === edital.examDate && d.kind === 'prova');
    if (!alreadyHas) {
      list.push({
        item: {
          id: `${edital.id}-main-exam`,
          label: 'Data da Prova',
          date: edital.examDate,
          ...(edital.examTime ? { time: edital.examTime } : {}),
          ...(edital.location ? { location: edital.location } : {}),
          kind: 'prova',
        },
        synthetic: true,
      });
    }
  }

  if (edital.prelimAnswerDate) {
    const alreadyHas = edital.dates.some((d) => d.date === edital.prelimAnswerDate && d.kind === 'gabarito');
    if (!alreadyHas) {
      list.push({
        item: {
          id: `${edital.id}-prelim-gabarito`,
          label: 'Gabarito Preliminar',
          date: edital.prelimAnswerDate,
          kind: 'gabarito',
        },
        synthetic: true,
      });
    }
  }

  if (edital.finalResultDate) {
    const alreadyHas = edital.dates.some((d) => d.date === edital.finalResultDate && d.kind === 'resultado');
    if (!alreadyHas) {
      list.push({
        item: {
          id: `${edital.id}-final-result`,
          label: 'Resultado Definitivo',
          date: edital.finalResultDate,
          kind: 'resultado',
        },
        synthetic: true,
      });
    }
  }

  return list.sort(
    (a, b) => a.item.date.localeCompare(b.item.date) || (a.item.time ?? '99:99').localeCompare(b.item.time ?? '99:99')
  );
}

/** Finds the nearest upcoming exam date (prioritizing `kind === 'prova'`) or the most recent date if all are past. */
export function editalNextExamDate(
  edital: Pick<
    OrgEdital,
    'id' | 'openingDate' | 'boletoDueDate' | 'examDate' | 'examTime' | 'location' | 'prelimAnswerDate' | 'finalResultDate' | 'dates'
  >,
  todayIso: string
): EditalExamDate | null {
  const all = editalEffectiveDates(edital).map((x) => x.item);
  if (all.length === 0) return null;
  const upcomingProvas = all.filter((d) => d.kind === 'prova' && d.date >= todayIso);
  if (upcomingProvas.length > 0) return upcomingProvas[0];
  const upcomingAny = all.filter((d) => d.date >= todayIso);
  if (upcomingAny.length > 0) return upcomingAny[0];
  const pastProvas = all.filter((d) => d.kind === 'prova');
  if (pastProvas.length > 0) return pastProvas[pastProvas.length - 1];
  return all[all.length - 1];
}

/**
 * Parses pasted syllabus text from an edital into structured points.
 * Supports discipline headers (`DIREITO CONSTITUCIONAL:`, `[Português]`, `## Clínica Médica`),
 * numbered items (`1.2 Controle de constitucionalidade`), bullet lists, and optional semicolon splitting.
 */
export function parseEditalPointsText(
  rawText: string,
  defaultSubject = 'Geral',
  splitSemicolon = false
): Array<{ subject: string; code?: string; title: string }> {
  const lines = rawText.split(/\r?\n/);
  const result: Array<{ subject: string; code?: string; title: string }> = [];
  let currentSubject = defaultSubject.trim() || 'Geral';

  const headingBracketRe = /^\[([^\]]{2,80})\]$/;
  const headingHashRe = /^#{1,4}\s+(.{2,80})$/;
  const headingColonRe = /^([^:]{2,70}):\s*$/;
  const numberedRe = /^(\d+(?:\.\d+){0,3})[.)\-\s]+(.+)$/;
  const bulletRe = /^[-•*–—]\s+(.+)$/;

  const pushPoint = (subject: string, rawItem: string, explicitCode?: string) => {
    const cleaned = rawItem.replace(/^\s*[-•*–—]\s*/, '').replace(/[;.\s]+$/, '').trim();
    if (!cleaned) return;
    if (explicitCode) {
      result.push({ subject, code: explicitCode.slice(0, 24), title: cleaned.slice(0, 240) });
      return;
    }
    const numMatch = numberedRe.exec(cleaned);
    if (numMatch) {
      result.push({ subject, code: numMatch[1].slice(0, 24), title: numMatch[2].trim().slice(0, 240) });
      return;
    }
    result.push({ subject, title: cleaned.slice(0, 240) });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect discipline header lines
    const bMatch = headingBracketRe.exec(line);
    if (bMatch) {
      currentSubject = bMatch[1].trim().slice(0, 80);
      continue;
    }
    const hMatch = headingHashRe.exec(line);
    if (hMatch) {
      currentSubject = hMatch[1].trim().slice(0, 80);
      continue;
    }
    const cMatch = headingColonRe.exec(line);
    if (cMatch && !/^\d/.test(cMatch[1].trim())) {
      currentSubject = cMatch[1].trim().slice(0, 80);
      continue;
    }

    // Inline "DISCIPLINA: item 1; item 2" when uppercase heading precedes a colon with content
    const inlineHeading = /^([A-ZÀ-Ú][A-ZÀ-Ú0-9\s/&-]{2,55}):\s+(.+)$/.exec(line);
    if (inlineHeading) {
      currentSubject = inlineHeading[1].trim().slice(0, 80);
      const rest = inlineHeading[2].trim();
      const parts = splitSemicolon ? rest.split(/\s*;\s*/) : [rest];
      for (const part of parts) pushPoint(currentSubject, part);
      continue;
    }

    if (splitSemicolon && line.includes(';')) {
      for (const part of line.split(/\s*;\s*/)) {
        pushPoint(currentSubject, part);
      }
      continue;
    }

    const numMatch = numberedRe.exec(line);
    if (numMatch) {
      pushPoint(currentSubject, numMatch[2], numMatch[1]);
      continue;
    }
    const bulMatch = bulletRe.exec(line);
    if (bulMatch) {
      pushPoint(currentSubject, bulMatch[1]);
      continue;
    }

    pushPoint(currentSubject, line);
  }

  return result;
}

/** Searches syllabus points across all registered editais with accent-insensitive multi-word matching. */
export function searchEditalPoints(
  editais: OrgEdital[],
  opts: {
    query?: string;
    editalId?: string;
    subject?: string;
    mastery?: TopicMastery | 'all';
    todayIso: string;
  }
): EditalPointMatch[] {
  const words = normalizeEditalSearch(opts.query ?? '').split(/\s+/).filter(Boolean);
  const subjectFilter = normalizeEditalSearch(opts.subject ?? '');
  const matches: EditalPointMatch[] = [];

  for (const edital of editais) {
    if (opts.editalId && opts.editalId !== 'all' && edital.id !== opts.editalId) continue;
    const nextExam = editalNextExamDate(edital, opts.todayIso);
    const editalMeta = normalizeEditalSearch(
      `${edital.title} ${edital.institution} ${edital.board ?? ''} ${edital.role ?? ''}`
    );

    for (const point of edital.points) {
      if (opts.mastery && opts.mastery !== 'all' && point.mastery !== opts.mastery) continue;
      if (subjectFilter && normalizeEditalSearch(point.subject) !== subjectFilter) continue;

      if (words.length > 0) {
        const hay = `${normalizeEditalSearch(point.title)} ${normalizeEditalSearch(point.subject)} ${normalizeEditalSearch(point.code ?? '')} ${normalizeEditalSearch(point.notes ?? '')} ${editalMeta}`;
        if (!words.every((w) => hay.includes(w))) continue;
      }

      matches.push({ edital, point, nextExamDate: nextExam });
    }
  }

  return matches.sort((a, b) => {
    const aDate = a.nextExamDate?.date ?? '9999-99-99';
    const bDate = b.nextExamDate?.date ?? '9999-99-99';
    return (
      aDate.localeCompare(bDate) ||
      a.edital.title.localeCompare(b.edital.title, 'pt-BR') ||
      a.point.subject.localeCompare(b.point.subject, 'pt-BR') ||
      a.point.title.localeCompare(b.point.title, 'pt-BR')
    );
  });
}

/** Collects and filters all exam & milestone dates across every registered edital. */
export function collectEditalDates(
  editais: OrgEdital[],
  opts: {
    query?: string;
    kind?: EditalDateKind | 'all';
    scope?: 'all' | 'upcoming' | 'past';
    todayIso: string;
  }
): EditalDateEntry[] {
  const words = normalizeEditalSearch(opts.query ?? '').split(/\s+/).filter(Boolean);
  const out: EditalDateEntry[] = [];

  for (const edital of editais) {
    const entries = editalEffectiveDates(edital);
    for (const { item, synthetic } of entries) {
      if (opts.kind && opts.kind !== 'all' && item.kind !== opts.kind) continue;
      const diff = daysUntil(item.date, opts.todayIso);
      if (opts.scope === 'upcoming' && diff < 0) continue;
      if (opts.scope === 'past' && diff >= 0) continue;

      if (words.length > 0) {
        const [y, m, d] = item.date.split('-');
        const brDate = `${d}/${m}/${y}`;
        const hay = normalizeEditalSearch(
          `${edital.title} ${edital.institution} ${edital.board ?? ''} ${edital.role ?? ''} ${item.label} ${item.location ?? ''} ${item.date} ${brDate}`
        );
        if (!words.every((w) => hay.includes(w))) continue;
      }

      out.push({ edital, dateItem: item, daysLeft: diff, isPrimarySynthetic: synthetic });
    }
  }

  return out.sort((a, b) => {
    const aPast = a.daysLeft < 0 ? 1 : 0;
    const bPast = b.daysLeft < 0 ? 1 : 0;
    if (aPast !== bPast) return aPast - bPast;
    if (aPast === 0) {
      return a.dateItem.date.localeCompare(b.dateItem.date) || (a.dateItem.time ?? '99:99').localeCompare(b.dateItem.time ?? '99:99');
    }
    return b.dateItem.date.localeCompare(a.dateItem.date);
  });
}

