import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Timer,
  Trash2,
} from 'lucide-react';
import {
  PRIORITY_LABEL,
  WEEKDAY_SHORT,
  allShiftSchedules,
  createSpacedReviews,
  formatShortDate,
  formatStudyMinutes,
  newId,
  postShiftOnDay,
  shiftsOnDay,
  studyStreakDays,
  suggestWeeklyStudyBlocks,
  weekDays,
  weekStart,
  weeklyMinutesBySubject,
  weeklyStudyMinutes,
  type LabelColor,
  type OrgData,
  type StudyBlock,
  type StudySession,
  type StudySubject,
  type SubjectPriority,
} from '../../utils/organizer';
import { ColorSelect, coverClass, fieldClass, hexOf, type Notify, type Update } from './shared';

export type StudySubTab = 'schedule' | 'subjects' | 'reviews' | 'timer';

interface Props {
  data: OrgData;
  today: string;
  initialSubTab?: StudySubTab;
  update: Update;
  onNotify: Notify;
}

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Seg..Dom
const WEEKDAY_NAME = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function StudyScheduleView({ data, today, initialSubTab = 'schedule', update, onNotify }: Props) {
  const [subTab, setSubTab] = useState<StudySubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const subjects = data.subjects ?? [];
  const blocks = data.studyBlocks ?? [];
  const reviews = data.studyReviews ?? [];
  const sessions = data.studySessions ?? [];
  const exams = data.exams ?? [];
  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const currentWeekStart = useMemo(() => weekStart(today), [today]);
  const currentWeekDates = useMemo(() => weekDays(today), [today]); // index 0 = Sun .. 6 = Sat
  const weekMinutesTotal = useMemo(() => weeklyStudyMinutes(sessions, currentWeekStart), [sessions, currentWeekStart]);
  const weekBySubject = useMemo(() => weeklyMinutesBySubject(sessions, currentWeekStart), [sessions, currentWeekStart]);
  const totalGoalMinutes = useMemo(() => subjects.reduce((a, s) => a + s.weeklyGoalMinutes, 0), [subjects]);
  const streak = useMemo(() => studyStreakDays(sessions, today), [sessions, today]);

  // ---------------- Subject creation state ----------------
  const [subDraft, setSubDraft] = useState({
    name: '',
    color: 'blue' as LabelColor,
    hours: '4',
    priority: 'alta' as SubjectPriority,
  });

  // ---------------- Block creation state ----------------
  const [blockDraft, setBlockDraft] = useState({
    subjectId: '',
    weekday: 1,
    startTime: '19:00',
    durationMinutes: 60,
    title: '',
  });

  // ---------------- Spaced Review creation state ----------------
  const [reviewDraft, setReviewDraft] = useState({
    subjectId: '',
    topic: '',
    studiedOn: today,
  });
  const [showDoneReviews, setShowDoneReviews] = useState(false);

  // ---------------- Focus Timer state ----------------
  const [timerMode, setTimerMode] = useState<'pomodoro25' | 'pomodoro50' | 'free'>('pomodoro25');
  const [timerSubjectId, setTimerSubjectId] = useState<string>('');
  const [timerTopic, setTimerTopic] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [manualMinutes, setManualMinutes] = useState('45');
  const tickRef = useRef<number | null>(null);

  const targetSec = timerMode === 'pomodoro25' ? 25 * 60 : timerMode === 'pomodoro50' ? 50 * 60 : 0;

  useEffect(() => {
    if (!running) {
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = null;
      return;
    }
    tickRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = null;
    };
  }, [running]);

  const logSession = (minutes: number, mode: StudySession['mode'], subjectId?: string, topic?: string) => {
    const cleanMin = Math.max(1, Math.round(minutes));
    const session: StudySession = {
      id: newId(),
      ...(subjectId ? { subjectId } : {}),
      ...(topic?.trim() ? { topic: topic.trim().slice(0, 200) } : {}),
      date: today,
      minutes: cleanMin,
      mode,
      createdAt: Date.now(),
    };
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      studySessions: [session, ...(d.studySessions ?? [])],
    }));
    const subName = subjectId ? subjectById.get(subjectId)?.name : undefined;
    onNotify({
      type: 'success',
      title: `${formatStudyMinutes(cleanMin)} registrados no cronograma`,
      description: subName ? `Matéria: ${subName}${topic ? ` · ${topic}` : ''}` : topic || undefined,
    });
  };

  // Auto-complete Pomodoro when reaching target
  useEffect(() => {
    if (running && targetSec > 0 && elapsedSec >= targetSec) {
      setRunning(false);
      logSession(Math.round(targetSec / 60), 'pomodoro', timerSubjectId || undefined, timerTopic);
      setElapsedSec(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsedSec, running, targetSec]);

  const handleAddSubject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subDraft.name.trim()) return;
    const hrs = Math.max(0.5, Math.min(40, Number(subDraft.hours.replace(',', '.')) || 2));
    const subject: StudySubject = {
      id: newId(),
      name: subDraft.name.trim().slice(0, 100),
      color: subDraft.color,
      weeklyGoalMinutes: Math.round(hrs * 60),
      priority: subDraft.priority,
      createdAt: Date.now(),
    };
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      subjects: [...(d.subjects ?? []), subject],
    }));
    setSubDraft({ name: '', color: 'teal', hours: '4', priority: 'media' });
    onNotify({ type: 'success', title: 'Matéria adicionada', description: `${subject.name} · meta de ${formatStudyMinutes(subject.weeklyGoalMinutes)}/semana` });
  };

  const handleDeleteSubject = (sub: StudySubject) => {
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      subjects: (d.subjects ?? []).filter((s) => s.id !== sub.id),
      studyBlocks: (d.studyBlocks ?? []).filter((b) => b.subjectId !== sub.id),
    }));
    onNotify({ type: 'info', title: 'Matéria removida', description: sub.name });
  };

  const handleAddBlock = (e: React.FormEvent) => {
    e.preventDefault();
    const chosenSubjectId = blockDraft.subjectId || subjects[0]?.id;
    if (!chosenSubjectId) return;
    const block: StudyBlock = {
      id: newId(),
      subjectId: chosenSubjectId,
      weekday: blockDraft.weekday,
      startTime: blockDraft.startTime || '19:00',
      durationMinutes: Math.max(15, Math.min(360, Number(blockDraft.durationMinutes) || 60)),
      ...(blockDraft.title.trim() ? { title: blockDraft.title.trim().slice(0, 120) } : {}),
      active: true,
    };
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      studyBlocks: [...(d.studyBlocks ?? []), block],
    }));
    setBlockDraft((prev) => ({ ...prev, title: '' }));
  };

  const handleAutoSuggestWeek = () => {
    if (subjects.length === 0) {
      onNotify({ type: 'warning', title: 'Cadastre suas matérias primeiro', description: 'Vá em "Matérias e metas" para definir as horas semanais de cada disciplina.' });
      setSubTab('subjects');
      return;
    }
    const busyWeekdays = new Set<number>();
    const postWeekdays = new Set<number>();
    for (let wd = 0; wd < 7; wd += 1) {
      const iso = currentWeekDates[wd];
      if (shiftsOnDay(schedules, iso).length > 0) busyWeekdays.add(wd);
      if (postShiftOnDay(schedules, iso)) postWeekdays.add(wd);
    }
    const suggested = suggestWeeklyStudyBlocks(subjects, blocks, busyWeekdays, postWeekdays, newId);
    if (suggested.length === 0) {
      onNotify({ type: 'info', title: 'Sua grade já cobre todas as metas semanais', description: 'Todas as matérias já possuem blocos suficientes na semana.' });
      return;
    }
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      studyBlocks: [...(d.studyBlocks ?? []), ...suggested],
    }));
    onNotify({
      type: 'success',
      title: `${suggested.length} blocos encaixados na semana`,
      description: 'Priorizamos os dias livres fora de plantões e pós-plantões.',
    });
  };

  const handleCreateReviews = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewDraft.topic.trim()) return;
    const created = createSpacedReviews(reviewDraft.topic, reviewDraft.studiedOn || today, newId, {
      subjectId: reviewDraft.subjectId || undefined,
    });
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      studyReviews: [...(d.studyReviews ?? []), ...created],
    }));
    setReviewDraft((prev) => ({ ...prev, topic: '' }));
    onNotify({
      type: 'success',
      title: 'Ciclo de revisões criado',
      description: 'Revisões agendadas para +1, +7, +15 e +30 dias.',
    });
  };

  const dueReviews = useMemo(
    () => reviews.filter((r) => !r.done && r.dueDate <= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [reviews, today]
  );
  const upcomingReviews = useMemo(
    () => reviews.filter((r) => !r.done && r.dueDate > today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [reviews, today]
  );
  const completedReviews = useMemo(
    () => reviews.filter((r) => r.done).sort((a, b) => (b.doneOn ?? b.dueDate).localeCompare(a.doneOn ?? a.dueDate)),
    [reviews]
  );

  const launchFocusFor = (subjectId: string, topic?: string) => {
    setTimerSubjectId(subjectId);
    if (topic) setTimerTopic(topic);
    setSubTab('timer');
  };

  const displaySeconds = targetSec > 0 ? Math.max(0, targetSec - elapsedSec) : elapsedSec;

  return (
    <div className="flex-1 min-h-0 flex flex-col ld-glass-main ld-animate-view overflow-hidden">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-slate-200/75 dark:border-white/[0.08]">
        <div role="tablist" aria-label="Seções do cronograma de estudos" className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06] overflow-x-auto max-w-full">
          {(
            [
              ['schedule', 'Grade semanal', <CalendarDays key="s" className="w-3.5 h-3.5" />],
              ['subjects', `Matérias (${subjects.length})`, <BookOpen key="m" className="w-3.5 h-3.5" />],
              ['reviews', `Revisões${dueReviews.length > 0 ? ` (${dueReviews.length})` : ''}`, <RotateCcw key="r" className="w-3.5 h-3.5" />],
              ['timer', running ? `Foco · ${formatClock(displaySeconds)}` : 'Cronômetro', <Timer key="t" className="w-3.5 h-3.5" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                subTab === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {icon}
              <span className="tabular-nums">{label}</span>
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span>
            Semana: <strong className="text-slate-900 dark:text-slate-100">{formatStudyMinutes(weekMinutesTotal)}</strong>
            {totalGoalMinutes > 0 && ` / ${formatStudyMinutes(totalGoalMinutes)}`}
          </span>
          {streak > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{streak} {streak === 1 ? 'dia seguido' : 'dias seguidos'}</span>
            </>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
        {/* ================= 1. WEEKLY SCHEDULE GRID ================= */}
        {subTab === 'schedule' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Grade semanal de estudos
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Semana de {formatShortDate(currentWeekDates[0]).slice(0, 5)} a {formatShortDate(currentWeekDates[6]).slice(0, 5)} · Plantões e pós-plantões já sinalizados automaticamente.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAutoSuggestWeek}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Sugerir encaixe na semana
                </button>
              </div>
            </div>

            {/* Quick add study block */}
            {subjects.length > 0 ? (
              <form onSubmit={handleAddBlock} className="grid grid-cols-2 sm:grid-cols-6 gap-2 p-3 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03]">
                <select
                  value={blockDraft.subjectId || subjects[0].id}
                  onChange={(e) => setBlockDraft({ ...blockDraft, subjectId: e.target.value })}
                  aria-label="Matéria do bloco"
                  className={`${fieldClass} text-xs sm:col-span-2`}
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={blockDraft.weekday}
                  onChange={(e) => setBlockDraft({ ...blockDraft, weekday: Number(e.target.value) })}
                  aria-label="Dia da semana"
                  className={`${fieldClass} text-xs`}
                >
                  {WEEK_ORDER.map((wd) => (
                    <option key={wd} value={wd}>
                      {WEEKDAY_NAME[wd]}
                    </option>
                  ))}
                </select>
                <input
                  type="time"
                  value={blockDraft.startTime}
                  onChange={(e) => setBlockDraft({ ...blockDraft, startTime: e.target.value })}
                  aria-label="Horário de início"
                  className={`${fieldClass} text-xs`}
                />
                <select
                  value={blockDraft.durationMinutes}
                  onChange={(e) => setBlockDraft({ ...blockDraft, durationMinutes: Number(e.target.value) })}
                  aria-label="Duração"
                  className={`${fieldClass} text-xs`}
                >
                  {[30, 45, 60, 90, 120, 180].map((m) => (
                    <option key={m} value={m}>
                      {formatStudyMinutes(m)}
                    </option>
                  ))}
                </select>
                <button type="submit" className="h-9 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap">
                  + Bloco
                </button>
              </form>
            ) : (
              <div className="p-4 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03] flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Cadastre suas matérias e metas semanais para montar ou sugerir automaticamente a grade da semana.
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab('subjects')}
                  className="h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap"
                >
                  Cadastrar matérias
                </button>
              </div>
            )}

            {/* 7-day board */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-2.5">
              {WEEK_ORDER.map((wd) => {
                const iso = currentWeekDates[wd];
                const isToday = iso === today;
                const dayShifts = shiftsOnDay(schedules, iso);
                const postShift = postShiftOnDay(schedules, iso);
                const dayExams = exams.filter((ex) => ex.date === iso && ex.status !== 'concluida');
                const dayBlocks = blocks
                  .filter((b) => b.active && b.weekday === wd)
                  .sort((a, b) => a.startTime.localeCompare(b.startTime));
                const dayMinutes = dayBlocks.reduce((acc, b) => acc + b.durationMinutes, 0);

                return (
                  <div
                    key={wd}
                    className={`rounded-xl border p-2.5 flex flex-col gap-2 min-h-[190px] ${
                      isToday
                        ? 'border-blue-400/70 dark:border-blue-400/50 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-slate-200/75 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.025]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-1 pb-1.5 border-b border-slate-200/60 dark:border-white/[0.06]">
                      <div>
                        <span className={`text-xs font-semibold ${isToday ? 'text-blue-700 dark:text-blue-300' : 'text-slate-900 dark:text-slate-100'}`}>
                          {WEEKDAY_SHORT[wd]}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatShortDate(iso).slice(0, 5)}
                        </span>
                      </div>
                      {dayMinutes > 0 && (
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatStudyMinutes(dayMinutes)}
                        </span>
                      )}
                    </div>

                    {/* Shifts / Post-shift / Exams indicators */}
                    {dayShifts.map((s, idx) => (
                      <div
                        key={s.id ?? idx}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-white truncate"
                        style={{ backgroundColor: hexOf(s.color) }}
                        title={`${s.name}${s.location ? ` (${s.location})` : ''}${s.startTime ? ` ${s.startTime}–${s.endTime ?? ''}` : ''}`}
                      >
                        {s.name}
                        {s.startTime ? ` · ${s.startTime}` : ''}
                      </div>
                    ))}
                    {postShift && dayShifts.length === 0 && (
                      <div className="rounded-lg px-2 py-1 text-[11px] font-medium bg-amber-500/12 text-amber-800 dark:text-amber-300 truncate">
                        Pós-plantão · ritmo leve
                      </div>
                    )}
                    {dayExams.map((ex) => (
                      <div
                        key={ex.id}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold bg-red-500/15 text-red-700 dark:text-red-300 truncate"
                      >
                        Prova: {ex.title}
                      </div>
                    ))}

                    {/* Study blocks */}
                    <div className="space-y-1.5 flex-1">
                      {dayBlocks.length === 0 ? (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 py-3 text-center">
                          {dayShifts.length > 0 ? 'Dia de plantão' : 'Livre'}
                        </p>
                      ) : (
                        dayBlocks.map((b) => {
                          const sub = subjectById.get(b.subjectId);
                          if (!sub) return null;
                          return (
                            <div
                              key={b.id}
                              className="group rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-slate-900/70 p-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {b.startTime} · {formatStudyMinutes(b.durationMinutes)}
                                </span>
                                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={() => launchFocusFor(sub.id, b.title)}
                                    title="Iniciar cronômetro de foco nesta matéria"
                                    aria-label={`Iniciar foco em ${sub.name}`}
                                    className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                                  >
                                    <Play className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      update((d) => ({
                                        ...d,
                                        updatedAt: Date.now(),
                                        studyBlocks: (d.studyBlocks ?? []).filter((x) => x.id !== b.id),
                                      }))
                                    }
                                    aria-label={`Remover bloco de ${sub.name}`}
                                    className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 min-w-0">
                                <span className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(sub.color)}`} aria-hidden="true" />
                                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {sub.name}
                                </span>
                              </div>
                              {b.title && (
                                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {b.title}
                                </p>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* ================= 2. SUBJECTS & WEEKLY GOALS ================= */}
        {subTab === 'subjects' && (
          <div className="space-y-5 max-w-4xl">
            <form onSubmit={handleAddSubject} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03]">
              <label className="block sm:col-span-4">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Matéria / Disciplina</span>
                <input
                  required
                  value={subDraft.name}
                  onChange={(e) => setSubDraft({ ...subDraft, name: e.target.value })}
                  placeholder="Ex.: Clínica Médica, Cirurgia, Pediatria..."
                  className={`${fieldClass} w-full text-xs`}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Meta (h/sem)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="40"
                  value={subDraft.hours}
                  onChange={(e) => setSubDraft({ ...subDraft, hours: e.target.value })}
                  className={`${fieldClass} w-full text-xs tabular-nums`}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Prioridade</span>
                <select
                  value={subDraft.priority}
                  onChange={(e) => setSubDraft({ ...subDraft, priority: e.target.value as SubjectPriority })}
                  className={`${fieldClass} w-full text-xs`}
                >
                  {(['alta', 'media', 'baixa'] as const).map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_LABEL[p]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="sm:col-span-2">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Cor</span>
                <ColorSelect label="Cor da matéria" value={subDraft.color} onChange={(c) => setSubDraft({ ...subDraft, color: c })} />
              </div>
              <div className="sm:col-span-2 flex items-end">
                <button type="submit" className="w-full h-9 rounded-lg text-xs font-semibold ld-btn-primary">
                  Adicionar
                </button>
              </div>
            </form>

            {subjects.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Nenhuma matéria cadastrada ainda. Adicione suas disciplinas acima para acompanhar metas semanais.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.07] border-y border-slate-200/70 dark:border-white/[0.07]">
                {subjects.map((sub) => {
                  const doneMin = weekBySubject.get(sub.id) ?? 0;
                  const pct = sub.weeklyGoalMinutes > 0 ? Math.min(100, Math.round((doneMin / sub.weeklyGoalMinutes) * 100)) : 0;
                  const scheduledMin = blocks
                    .filter((b) => b.active && b.subjectId === sub.id)
                    .reduce((a, b) => a + b.durationMinutes, 0);
                  const sourceEdital = sub.sourceEditalId
                    ? (data.editais ?? []).find((e) => e.id === sub.sourceEditalId)
                    : undefined;
                  return (
                    <div key={sub.id} className="py-3.5 flex flex-wrap items-center gap-4">
                      <div className="min-w-[200px] flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`w-3 h-3 rounded-xs shrink-0 ${coverClass(sub.color)}`} aria-hidden="true" />
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{sub.name}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · Prioridade {PRIORITY_LABEL[sub.priority].toLowerCase()}
                          </span>
                          {sourceEdital && (
                            <span className="text-xs text-blue-700 dark:text-blue-300">
                              · Edital: {sourceEdital.title}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex items-center gap-2.5">
                          <div className="flex-1 max-w-sm h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{ width: `${pct}%`, backgroundColor: hexOf(sub.color) }}
                            />
                          </div>
                          <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            {formatStudyMinutes(doneMin)} / {formatStudyMinutes(sub.weeklyGoalMinutes)} ({pct}%)
                            {scheduledMin > 0 ? ` · ${formatStudyMinutes(scheduledMin)} na grade` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => logSession(30, 'manual', sub.id)}
                          className="h-7 px-2.5 rounded-md border border-slate-200/80 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] tabular-nums"
                        >
                          +30min
                        </button>
                        <button
                          type="button"
                          onClick={() => logSession(60, 'manual', sub.id)}
                          className="h-7 px-2.5 rounded-md border border-slate-200/80 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] tabular-nums"
                        >
                          +1h
                        </button>
                        <button
                          type="button"
                          onClick={() => launchFocusFor(sub.id)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-semibold ld-btn-primary"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          Focar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubject(sub)}
                          aria-label={`Remover matéria ${sub.name}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= 3. SPACED REPETITION REVIEWS ================= */}
        {subTab === 'reviews' && (
          <div className="space-y-5 max-w-4xl">
            <form onSubmit={handleCreateReviews} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 p-3.5 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03]">
              <label className="block sm:col-span-5">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Assunto estudado (gera revisões +1, +7, +15 e +30d)</span>
                <input
                  required
                  value={reviewDraft.topic}
                  onChange={(e) => setReviewDraft({ ...reviewDraft, topic: e.target.value })}
                  placeholder="Ex.: Pneumonia adquirida na comunidade"
                  className={`${fieldClass} w-full text-xs`}
                />
              </label>
              <label className="block sm:col-span-3">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Matéria</span>
                <select
                  value={reviewDraft.subjectId}
                  onChange={(e) => setReviewDraft({ ...reviewDraft, subjectId: e.target.value })}
                  className={`${fieldClass} w-full text-xs`}
                >
                  <option value="">Geral</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Estudado em</span>
                <input
                  type="date"
                  value={reviewDraft.studiedOn}
                  onChange={(e) => setReviewDraft({ ...reviewDraft, studiedOn: e.target.value })}
                  className={`${fieldClass} w-full text-xs`}
                />
              </label>
              <div className="sm:col-span-2 flex items-end">
                <button type="submit" className="w-full h-9 rounded-lg text-xs font-semibold ld-btn-primary">
                  Agendar ciclo
                </button>
              </div>
            </form>

            {/* Due today & overdue */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                Para revisar hoje e atrasadas ({dueReviews.length})
              </h3>
              {dueReviews.length === 0 ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 py-2">
                  Nenhuma revisão atrasada ou pendente para hoje.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-white/[0.07] border-y border-slate-200/70 dark:border-white/[0.07]">
                  {dueReviews.map((r) => {
                    const sub = r.subjectId ? subjectById.get(r.subjectId) : undefined;
                    const isLate = r.dueDate < today;
                    return (
                      <div key={r.id} className="py-2.5 flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              studyReviews: (d.studyReviews ?? []).map((x) =>
                                x.id === r.id ? { ...x, done: true, doneOn: today } : x
                              ),
                            }))
                          }
                          aria-label={`Concluir revisão de ${r.topic}`}
                          className="text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                        >
                          <Circle className="w-4 h-4" />
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{r.topic}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {sub ? `${sub.name} · ` : ''}
                            Revisão +{r.intervalDays}d ·{' '}
                            <span className={isLate ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                              {isLate ? `Atrasada (${formatShortDate(r.dueDate).slice(0, 5)})` : 'Hoje'}
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              studyReviews: (d.studyReviews ?? []).filter((x) => x.id !== r.id),
                            }))
                          }
                          aria-label={`Remover revisão de ${r.topic}`}
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Upcoming */}
            {upcomingReviews.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  Próximas revisões ({upcomingReviews.length})
                </h3>
                <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06] border-y border-slate-200/60 dark:border-white/[0.06]">
                  {upcomingReviews.slice(0, 20).map((r) => {
                    const sub = r.subjectId ? subjectById.get(r.subjectId) : undefined;
                    return (
                      <div key={r.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 flex-1">
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate block">{r.topic}</span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {sub ? `${sub.name} · ` : ''}Ciclo +{r.intervalDays}d
                          </span>
                        </div>
                        <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {formatShortDate(r.dueDate)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Completed toggle */}
            {completedReviews.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowDoneReviews((v) => !v)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  {showDoneReviews ? 'Ocultar concluídas' : `Mostrar ${completedReviews.length} revisões concluídas`}
                </button>
                {showDoneReviews && (
                  <div className="mt-2 divide-y divide-slate-200/60 dark:divide-white/[0.06]">
                    {completedReviews.slice(0, 20).map((r) => (
                      <div key={r.id} className="py-2 flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="flex-1 truncate line-through">{r.topic} (+{r.intervalDays}d)</span>
                        <span className="tabular-nums">{formatShortDate(r.doneOn ?? r.dueDate).slice(0, 5)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================= 4. FOCUS TIMER (POMODORO / FREE) ================= */}
        {subTab === 'timer' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-5xl">
            <div className="lg:col-span-7 space-y-5 p-5 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]">
                  {(
                    [
                      ['pomodoro25', 'Pomodoro 25m'],
                      ['pomodoro50', 'Bloco 50m'],
                      ['free', 'Livre'],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setRunning(false);
                        setElapsedSec(0);
                        setTimerMode(m);
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        timerMode === m
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Registra automaticamente na meta semanal
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={timerSubjectId}
                  onChange={(e) => setTimerSubjectId(e.target.value)}
                  aria-label="Matéria da sessão de foco"
                  className={`${fieldClass} text-xs`}
                >
                  <option value="">Sem matéria específica</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <input
                  value={timerTopic}
                  onChange={(e) => setTimerTopic(e.target.value)}
                  placeholder="Assunto estudado (opcional)..."
                  className={`${fieldClass} text-xs`}
                />
              </div>

              {/* Big crisp tabular clock */}
              <div className="py-6 text-center">
                <p className="font-mono text-6xl sm:text-7xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
                  {formatClock(displaySeconds)}
                </p>
                {targetSec > 0 && (
                  <div className="mt-4 max-w-xs mx-auto h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, Math.round((elapsedSec / targetSec) * 100))}%`,
                        backgroundColor: 'var(--ld-accent-solid)',
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setRunning((r) => !r)}
                  className="inline-flex items-center gap-2 h-10 px-6 rounded-xl text-sm font-semibold ld-btn-primary"
                >
                  {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {running ? 'Pausar' : elapsedSec > 0 ? 'Retomar' : 'Iniciar foco'}
                </button>
                {elapsedSec >= 60 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRunning(false);
                      logSession(Math.round(elapsedSec / 60), timerMode === 'free' ? 'livre' : 'pomodoro', timerSubjectId || undefined, timerTopic);
                      setElapsedSec(0);
                    }}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-500/20"
                  >
                    <Check className="w-4 h-4" />
                    Finalizar e salvar ({Math.round(elapsedSec / 60)}min)
                  </button>
                )}
                {elapsedSec > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRunning(false);
                      setElapsedSec(0);
                    }}
                    className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-slate-200/80 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Zerar
                  </button>
                )}
              </div>

              {/* Manual log shortcut */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const mins = Number(manualMinutes);
                  if (!mins || mins < 1) return;
                  logSession(mins, 'manual', timerSubjectId || undefined, timerTopic);
                }}
                className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] flex flex-wrap items-center gap-2 text-xs"
              >
                <span className="text-slate-500 dark:text-slate-400">Estudou offline?</span>
                <input
                  type="number"
                  min={5}
                  max={720}
                  value={manualMinutes}
                  onChange={(e) => setManualMinutes(e.target.value)}
                  aria-label="Minutos estudados manualmente"
                  className={`${fieldClass} w-20 h-8 text-xs tabular-nums`}
                />
                <span className="text-slate-500 dark:text-slate-400">min</span>
                <button
                  type="submit"
                  className="h-8 px-3 rounded-lg border border-slate-200/80 dark:border-white/10 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                >
                  <Plus className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                  Registrar
                </button>
              </form>
            </div>

            {/* Recent sessions log */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-baseline justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sessões recentes</h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatStudyMinutes(weekMinutesTotal)} nesta semana
                </span>
              </div>
              {sessions.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                  Nenhuma sessão registrada ainda. Inicie o cronômetro ou registre manualmente.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/65 dark:divide-white/[0.06] border-y border-slate-200/65 dark:border-white/[0.06] max-h-[380px] overflow-y-auto">
                  {sessions.slice(0, 25).map((s) => {
                    const sub = s.subjectId ? subjectById.get(s.subjectId) : undefined;
                    return (
                      <div key={s.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {sub && <span className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(sub.color)}`} aria-hidden="true" />}
                            <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {sub?.name ?? 'Estudo geral'}
                              {s.topic ? ` · ${s.topic}` : ''}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatShortDate(s.date).slice(0, 5)} · {s.mode === 'pomodoro' ? 'Pomodoro' : s.mode === 'livre' ? 'Cronômetro' : 'Manual'}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                          <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                          {formatStudyMinutes(s.minutes)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            update((d) => ({
                              ...d,
                              updatedAt: Date.now(),
                              studySessions: (d.studySessions ?? []).filter((x) => x.id !== s.id),
                            }))
                          }
                          aria-label="Excluir sessão"
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
