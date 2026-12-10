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

export interface StudySubject {
  id: string;
  name: string;
  color: LabelColor;
  /** Target study minutes per week (e.g. 240 = 4h/semana). */
  weeklyGoalMinutes: number;
  priority: SubjectPriority;
  notes?: string;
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
