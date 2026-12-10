import { useMemo } from 'react';
import { AlertTriangle, BookOpen, CalendarClock, GraduationCap, RotateCcw } from 'lucide-react';
import {
  addDays,
  allShiftDaysInRange,
  allShiftSchedules,
  countdownLabel,
  editalEffectiveDates,
  editalProgress,
  examProgress,
  examShiftConflict,
  formatShortDate,
  formatStudyMinutes,
  isEditalConcluded,
  shiftHours,
  studyStreakDays,
  weekStart,
  weeklyStudyMinutes,
  type OrgData,
} from '../../utils/organizer';

export type OrganizerSectionTarget = 'exams' | 'editais' | 'study' | 'reviews' | 'shifts';

interface Props {
  data: OrgData;
  today: string;
  onJump: (target: OrganizerSectionTarget) => void;
}

/**
 * Executive top summary strip for the Organizador:
 * Next Exam (countdown + conflict), Next Shift (multi-schedule + monthly hours),
 * Weekly Study Goal (progress + streak), and Due Spaced Reviews.
 * Zero financial data, zero pill clutter, tabular numerals throughout.
 */
export function OrganizerSummaryBar({ data, today, onJump }: Props) {
  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const subjects = data.subjects ?? [];
  const exams = data.exams ?? [];
  const editais = data.editais ?? [];
  const reviews = data.studyReviews ?? [];
  const sessions = data.studySessions ?? [];

  const nextExamInfo = useMemo(() => {
    const candidates: Array<{
      target: 'exams' | 'editais';
      title: string;
      date: string;
      time?: string;
      progressTotal: number;
      progressPct: number;
    }> = [];

    for (const e of exams) {
      if (e.status === 'concluida' || e.date < today) continue;
      const p = examProgress(e);
      candidates.push({
        target: 'exams',
        title: e.title,
        date: e.date,
        time: e.time,
        progressTotal: p.total,
        progressPct: p.pct,
      });
    }

    for (const ed of editais) {
      if (isEditalConcluded(ed.status)) continue;
      const p = editalProgress(ed);
      for (const { item } of editalEffectiveDates(ed)) {
        if (item.kind !== 'prova' || item.date < today) continue;
        candidates.push({
          target: 'editais',
          title: `${ed.title} · ${item.label}`,
          date: item.date,
          time: item.time,
          progressTotal: p.total,
          progressPct: p.pct,
        });
      }
    }

    candidates.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99:99').localeCompare(b.time ?? '99:99'));
    const next = candidates[0];
    if (!next) return null;
    return {
      ...next,
      conflict: examShiftConflict({ date: next.date }, schedules),
    };
  }, [editais, exams, schedules, today]);

  const shiftStats = useMemo(() => {
    const horizonEnd = addDays(today, 60);
    const futureMap = allShiftDaysInRange(schedules, today, horizonEnd);
    const sortedFuture = [...futureMap.keys()].sort();
    const nextDay = sortedFuture[0];
    const nextShift = nextDay ? futureMap.get(nextDay)![0] : null;

    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const lastDay = new Date(year, month, 0).getDate();
    const monthFrom = `${today.slice(0, 7)}-01`;
    const monthTo = `${today.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`;
    const monthMap = allShiftDaysInRange(schedules, monthFrom, monthTo);
    let monthCount = 0;
    let monthHours = 0;
    for (const list of monthMap.values()) {
      for (const s of list) {
        monthCount += 1;
        monthHours += shiftHours(s);
      }
    }
    return { nextDay, nextShift, monthCount, monthHours: Math.round(monthHours * 10) / 10 };
  }, [schedules, today]);

  const studyStats = useMemo(() => {
    const ws = weekStart(today);
    const doneMin = weeklyStudyMinutes(sessions, ws);
    const goalMin = subjects.reduce((acc, s) => acc + s.weeklyGoalMinutes, 0);
    const pct = goalMin > 0 ? Math.min(100, Math.round((doneMin / goalMin) * 100)) : 0;
    const streak = studyStreakDays(sessions, today);
    return { doneMin, goalMin, pct, streak };
  }, [sessions, subjects, today]);

  const reviewStats = useMemo(() => {
    const due = reviews
      .filter((r) => !r.done && r.dueDate <= today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const upcoming = reviews
      .filter((r) => !r.done && r.dueDate > today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return { dueCount: due.length, firstDue: due[0], nextUpcoming: upcoming[0] };
  }, [reviews, today]);

  return (
    <section
      aria-label="Resumo acadêmico e plantões"
      className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] ld-glass-main overflow-hidden"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-white/[0.07]">
        {/* 1. Next Exam */}
        <button
          type="button"
          onClick={() => onJump(nextExamInfo?.target ?? 'exams')}
          className="text-left px-4 py-3 hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors flex flex-col justify-between min-w-0"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <GraduationCap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Próxima prova
            </span>
            {nextExamInfo && (
              <span className="font-mono font-semibold text-blue-700 dark:text-blue-300 tabular-nums shrink-0">
                {countdownLabel(nextExamInfo.date, today)}
              </span>
            )}
          </div>
          {nextExamInfo ? (
            <div className="mt-1.5 min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                {nextExamInfo.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {formatShortDate(nextExamInfo.date).slice(0, 5)}
                {nextExamInfo.time ? ` · ${nextExamInfo.time}` : ''}
                {nextExamInfo.progressTotal > 0 ? ` · ${nextExamInfo.progressPct}% preparado` : ''}
              </p>
              {nextExamInfo.conflict && (
                <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 truncate max-w-full">
                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {nextExamInfo.conflict.kind === 'mesmo_dia'
                      ? `Conflito com ${nextExamInfo.conflict.shiftName}`
                      : `Pós-plantão de ${nextExamInfo.conflict.shiftName}`}
                  </span>
                </p>
              )}
            </div>
          ) : (
            <div className="mt-1.5">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Nenhuma prova agendada</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Clique para cadastrar provas e editais</p>
            </div>
          )}
        </button>

        {/* 2. Next Shift */}
        <button
          type="button"
          onClick={() => onJump('shifts')}
          className="text-left px-4 py-3 hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors flex flex-col justify-between min-w-0"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Próximo plantão
            </span>
            {shiftStats.nextDay && (
              <span className="font-mono font-semibold text-violet-700 dark:text-violet-300 tabular-nums shrink-0">
                {countdownLabel(shiftStats.nextDay, today)}
              </span>
            )}
          </div>
          {shiftStats.nextShift && shiftStats.nextDay ? (
            <div className="mt-1.5 min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                {shiftStats.nextShift.name}
                {shiftStats.nextShift.location ? ` · ${shiftStats.nextShift.location}` : ''}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {formatShortDate(shiftStats.nextDay).slice(0, 5)}
                {shiftStats.nextShift.startTime ? ` · ${shiftStats.nextShift.startTime}` : ''}
                {shiftStats.monthCount > 0 ? ` · ${shiftStats.monthCount} no mês` : ''}
                {shiftStats.monthHours > 0 ? ` (${shiftStats.monthHours}h)` : ''}
              </p>
            </div>
          ) : (
            <div className="mt-1.5">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Sem plantões ativos</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Configure escalas, locais e pós-plantão</p>
            </div>
          )}
        </button>

        {/* 3. Weekly Study Goal */}
        <button
          type="button"
          onClick={() => onJump('study')}
          className="text-left px-4 py-3 hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors flex flex-col justify-between min-w-0"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Estudos na semana
            </span>
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums shrink-0">
              {studyStats.goalMin > 0 ? `${studyStats.pct}%` : formatStudyMinutes(studyStats.doneMin)}
            </span>
          </div>
          <div className="mt-1.5 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 tabular-nums truncate">
              {formatStudyMinutes(studyStats.doneMin)}
              {studyStats.goalMin > 0 && (
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  {' '}de {formatStudyMinutes(studyStats.goalMin)}
                </span>
              )}
            </p>
            {studyStats.goalMin > 0 ? (
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.max(studyStats.doneMin > 0 ? 4 : 0, studyStats.pct)}%`,
                    backgroundColor: 'var(--ld-accent-solid)',
                  }}
                />
              </div>
            ) : (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {studyStats.streak > 0
                  ? `Sequência atual: ${studyStats.streak} ${studyStats.streak === 1 ? 'dia' : 'dias'}`
                  : 'Defina matérias e metas semanais'}
              </p>
            )}
          </div>
        </button>

        {/* 4. Spaced Reviews Due */}
        <button
          type="button"
          onClick={() => onJump('reviews')}
          className="text-left px-4 py-3 hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors flex flex-col justify-between min-w-0"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Revisões espaçadas
            </span>
            {reviewStats.dueCount > 0 && (
              <span className="font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums shrink-0">
                {reviewStats.dueCount} hoje
              </span>
            )}
          </div>
          {reviewStats.dueCount > 0 && reviewStats.firstDue ? (
            <div className="mt-1.5 min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                {reviewStats.firstDue.topic}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                Ciclo +{reviewStats.firstDue.intervalDays}d
                {reviewStats.dueCount > 1 ? ` · +${reviewStats.dueCount - 1} pendente(s)` : ''}
              </p>
            </div>
          ) : reviewStats.nextUpcoming ? (
            <div className="mt-1.5 min-w-0">
              <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">Em dia hoje</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                Próxima em {formatShortDate(reviewStats.nextUpcoming.dueDate).slice(0, 5)} · {reviewStats.nextUpcoming.topic}
              </p>
            </div>
          ) : (
            <div className="mt-1.5">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Sem revisões agendadas</p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Ciclos automáticos 1 · 7 · 15 · 30 dias</p>
            </div>
          )}
        </button>
      </div>
    </section>
  );
}
