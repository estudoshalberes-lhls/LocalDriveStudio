import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Clock,
  GraduationCap,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  EXAM_STATUS_LABEL,
  MASTERY_LABEL,
  MASTERY_ORDER,
  REMINDER_OPTIONS,
  addDays,
  allShiftSchedules,
  countdownLabel,
  createSpacedReviews,
  daysUntil,
  examProgress,
  examShiftConflict,
  formatLongDate,
  formatShortDate,
  newId,
  type ExamStatus,
  type ExamTopic,
  type OrgData,
  type OrgExam,
  type StudySubject,
  type TopicMastery,
} from '../../utils/organizer';
import { coverClass, fieldClass, hexOf, type Notify, type Update } from './shared';

interface Props {
  data: OrgData;
  today: string;
  update: Update;
  onNotify: Notify;
}

type ExamFilter = 'all' | 'upcoming' | 'em_revisao' | 'concluida';

const MASTERY_BTN: Record<TopicMastery, string> = {
  nao_visto: 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06]',
  estudado: 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
  revisado: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  dominado: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
};

export function ExamsView({ data, today, update, onNotify }: Props) {
  const exams = data.exams ?? [];
  const subjects = data.subjects ?? [];
  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const [filter, setFilter] = useState<ExamFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const upcoming = exams
      .filter((e) => e.status !== 'concluida' && e.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date));
    return upcoming[0]?.id ?? exams[0]?.id ?? null;
  });
  const [creating, setCreating] = useState(false);

  // Create form state
  const [draft, setDraft] = useState({
    title: '',
    subjectId: '',
    newSubjectName: '',
    date: addDays(today, 14),
    time: '08:00',
    location: '',
    weight: '',
    reminder: '1440',
  });

  // Syllabus topic add state
  const [topicInput, setTopicInput] = useState('');
  const [bulkTopicsOpen, setBulkTopicsOpen] = useState(false);
  const [bulkTopicsText, setBulkTopicsText] = useState('');

  const filteredExams = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...exams]
      .filter((e) => {
        if (filter === 'upcoming') return e.status !== 'concluida' && e.date >= today;
        if (filter === 'em_revisao') return e.status === 'em_revisao';
        if (filter === 'concluida') return e.status === 'concluida';
        return true;
      })
      .filter((e) => {
        if (!q) return true;
        const sub = e.subjectId ? subjectById.get(e.subjectId)?.name ?? '' : '';
        const hay = `${e.title} ${sub} ${e.location ?? ''} ${e.topics.map((t) => t.title).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        // Upcoming exams first (closest first), completed exams last (most recent first)
        const aDone = a.status === 'concluida' ? 1 : 0;
        const bDone = b.status === 'concluida' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (aDone === 0) return a.date.localeCompare(b.date) || (a.time ?? '99:99').localeCompare(b.time ?? '99:99');
        return b.date.localeCompare(a.date);
      });
  }, [exams, filter, query, subjectById, today]);

  const activeExam = useMemo(
    () => exams.find((e) => e.id === selectedId) ?? filteredExams[0] ?? null,
    [exams, filteredExams, selectedId]
  );

  const patchExam = (id: string, fn: (e: OrgExam) => OrgExam) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      exams: (d.exams ?? []).map((e) => (e.id === id ? { ...fn(e), updatedAt: now } : e)),
    }));
  };

  const handleCreateExam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim() || !draft.date) return;
    const now = Date.now();
    let chosenSubjectId = draft.subjectId || undefined;
    let newSub: StudySubject | null = null;
    if (draft.subjectId === '__new__' && draft.newSubjectName.trim()) {
      newSub = {
        id: newId(),
        name: draft.newSubjectName.trim().slice(0, 100),
        color: 'blue',
        weeklyGoalMinutes: 240,
        priority: 'alta',
        createdAt: now,
      };
      chosenSubjectId = newSub.id;
    } else if (draft.subjectId === '__new__') {
      chosenSubjectId = undefined;
    }

    const weightNum = Number(draft.weight.replace(',', '.'));
    const exam: OrgExam = {
      id: newId(),
      title: draft.title.trim().slice(0, 200),
      ...(chosenSubjectId ? { subjectId: chosenSubjectId } : {}),
      date: draft.date,
      ...(draft.time ? { time: draft.time } : {}),
      ...(draft.location.trim() ? { location: draft.location.trim().slice(0, 120) } : {}),
      ...(Number.isFinite(weightNum) && weightNum > 0 ? { weight: weightNum } : {}),
      status: 'agendada',
      ...(draft.reminder !== '' ? { reminder: Number(draft.reminder) } : {}),
      topics: [],
      createdAt: now,
      updatedAt: now,
    };

    update((d) => ({
      ...d,
      updatedAt: now,
      subjects: newSub ? [...(d.subjects ?? []), newSub] : d.subjects,
      exams: [...(d.exams ?? []), exam],
    }));

    const conflict = examShiftConflict(exam, schedules);
    if (conflict) {
      onNotify({
        type: 'warning',
        title: `Prova agendada com alerta de ${conflict.kind === 'mesmo_dia' ? 'plantão' : 'pós-plantão'}`,
        description:
          conflict.kind === 'mesmo_dia'
            ? `"${exam.title}" cai no mesmo dia de ${conflict.shiftName}.`
            : `"${exam.title}" cai logo após o plantão noturno/24h de ${conflict.shiftName}.`,
      });
    } else {
      onNotify({ type: 'success', title: 'Prova cadastrada', description: `${exam.title} · ${formatShortDate(exam.date)}` });
    }

    setSelectedId(exam.id);
    setCreating(false);
    setDraft({
      title: '',
      subjectId: '',
      newSubjectName: '',
      date: addDays(today, 14),
      time: '08:00',
      location: '',
      weight: '',
      reminder: '1440',
    });
  };

  const handleDeleteExam = (exam: OrgExam) => {
    const now = Date.now();
    update((d) => ({
      ...d,
      updatedAt: now,
      exams: (d.exams ?? []).filter((x) => x.id !== exam.id),
      studyReviews: (d.studyReviews ?? []).filter((r) => r.examId !== exam.id),
    }));
    if (selectedId === exam.id) setSelectedId(null);
    onNotify({ type: 'info', title: 'Prova removida', description: exam.title });
  };

  const handleAddTopic = (examId: string) => {
    const t = topicInput.trim();
    if (!t) return;
    patchExam(examId, (ex) => ({
      ...ex,
      topics: [...ex.topics, { id: newId(), title: t.slice(0, 200), mastery: 'nao_visto' }],
    }));
    setTopicInput('');
  };

  const handleBulkAddTopics = (examId: string) => {
    const lines = bulkTopicsText
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    patchExam(examId, (ex) => ({
      ...ex,
      topics: [
        ...ex.topics,
        ...lines.slice(0, 80).map((title): ExamTopic => ({ id: newId(), title: title.slice(0, 200), mastery: 'nao_visto' })),
      ],
    }));
    setBulkTopicsText('');
    setBulkTopicsOpen(false);
    onNotify({ type: 'success', title: `${lines.length} tópicos adicionados ao edital` });
  };

  const handleScheduleTopicReviews = (exam: OrgExam, topic: ExamTopic) => {
    const existing = (data.studyReviews ?? []).some(
      (r) => r.examId === exam.id && r.topic.toLowerCase() === topic.title.toLowerCase() && !r.done
    );
    if (existing) {
      onNotify({ type: 'info', title: 'Revisões já agendadas', description: `O tópico "${topic.title}" já tem revisões pendentes.` });
      return;
    }
    const reviews = createSpacedReviews(topic.title, today, newId, {
      subjectId: exam.subjectId,
      examId: exam.id,
    });
    update((d) => ({
      ...d,
      updatedAt: Date.now(),
      studyReviews: [...(d.studyReviews ?? []), ...reviews],
    }));
    if (topic.mastery === 'nao_visto') {
      patchExam(exam.id, (ex) => ({
        ...ex,
        topics: ex.topics.map((x) => (x.id === topic.id ? { ...x, mastery: 'estudado' } : x)),
      }));
    }
    onNotify({
      type: 'success',
      title: 'Revisões espaçadas criadas',
      description: `"${topic.title}" agendado para +1, +7, +15 e +30 dias.`,
    });
  };

  const activeProgress = activeExam ? examProgress(activeExam) : null;
  const activeConflict = activeExam ? examShiftConflict(activeExam, schedules) : null;
  const activeSubject = activeExam?.subjectId ? subjectById.get(activeExam.subjectId) : undefined;

  return (
    <div className="flex-1 min-h-0 flex flex-col ld-glass-main ld-animate-view overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 border-b border-slate-200/75 dark:border-white/[0.08]">
        <div role="tablist" aria-label="Filtrar provas" className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.06]">
          {(
            [
              ['all', 'Todas'],
              ['upcoming', 'Próximas'],
              ['em_revisao', 'Em revisão'],
              ['concluida', 'Concluídas'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                filter === id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="relative flex-1 min-w-[180px] max-w-xs">
          <span className="sr-only">Buscar prova ou tópico</span>
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar prova, matéria ou tópico..."
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border ld-search-glass text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
        </label>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Nova prova
        </button>
      </div>

      {/* Inline creation drawer */}
      {creating && (
        <form
          onSubmit={handleCreateExam}
          className="px-4 py-3.5 border-b border-slate-200/75 dark:border-white/[0.08] bg-white/55 dark:bg-white/[0.03] ld-animate-slide-down space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cadastrar nova prova ou avaliação</h3>
            <button type="button" onClick={() => setCreating(false)} className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
              Cancelar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="block sm:col-span-2">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome da prova *</span>
              <input
                required
                autoFocus
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="Ex.: P1 Clínica Médica — Cardiologia"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Matéria</span>
              <select
                value={draft.subjectId}
                onChange={(e) => setDraft({ ...draft, subjectId: e.target.value })}
                className={`${fieldClass} w-full`}
              >
                <option value="">Sem matéria vinculada</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value="__new__">+ Criar nova matéria…</option>
              </select>
            </label>
            {draft.subjectId === '__new__' ? (
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome da nova matéria</span>
                <input
                  value={draft.newSubjectName}
                  onChange={(e) => setDraft({ ...draft, newSubjectName: e.target.value })}
                  placeholder="Ex.: Clínica Médica"
                  className={`${fieldClass} w-full`}
                />
              </label>
            ) : (
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Local / Sala</span>
                <input
                  value={draft.location}
                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  placeholder="Ex.: Anfiteatro B · Bloco 2"
                  className={`${fieldClass} w-full`}
                />
              </label>
            )}
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Data *</span>
              <input
                required
                type="date"
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Horário</span>
              <input
                type="time"
                value={draft.time}
                onChange={(e) => setDraft({ ...draft, time: e.target.value })}
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Peso na média</span>
              <input
                type="text"
                inputMode="decimal"
                value={draft.weight}
                onChange={(e) => setDraft({ ...draft, weight: e.target.value.replace(/[^\d.,]/g, '') })}
                placeholder="Ex.: 2 ou 0,4"
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Lembrete</span>
              <select
                value={draft.reminder}
                onChange={(e) => setDraft({ ...draft, reminder: e.target.value })}
                className={`${fieldClass} w-full`}
              >
                <option value="">Sem lembrete</option>
                {REMINDER_OPTIONS.map((o) => (
                  <option key={o.value} value={String(o.value)}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {draft.date && examShiftConflict({ date: draft.date }, schedules) && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Atenção: esta data coincide com{' '}
              {examShiftConflict({ date: draft.date }, schedules)?.kind === 'mesmo_dia'
                ? `um plantão (${examShiftConflict({ date: draft.date }, schedules)?.shiftName}).`
                : `um pós-plantão (${examShiftConflict({ date: draft.date }, schedules)?.shiftName}).`}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="submit" className="h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary">
              Salvar prova
            </button>
          </div>
        </form>
      )}

      {/* Body: Master list + Detail syllabus editor */}
      {exams.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
          <GraduationCap className="w-10 h-10 text-slate-400 dark:text-slate-500 mb-3" aria-hidden="true" />
          <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Central de Provas e Editais
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md">
            Cadastre datas de provas, acompanhe a contagem regressiva, controle cada tópico do conteúdo programático e receba alertas automáticos de conflito com seus plantões.
          </p>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="mt-5 inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-semibold ld-btn-primary"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Cadastrar primeira prova
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/75 dark:divide-white/[0.08] overflow-hidden">
          {/* Left: Exams List */}
          <div className="lg:col-span-5 xl:col-span-4 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/[0.06]">
            {filteredExams.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma prova encontrada com este filtro.
              </p>
            ) : (
              filteredExams.map((exam) => {
                const sub = exam.subjectId ? subjectById.get(exam.subjectId) : undefined;
                const prog = examProgress(exam);
                const conflict = examShiftConflict(exam, schedules);
                const diff = daysUntil(exam.date, today);
                const isSelected = activeExam?.id === exam.id;
                const urgent = exam.status !== 'concluida' && diff >= 0 && diff <= 3;

                return (
                  <button
                    key={exam.id}
                    type="button"
                    onClick={() => setSelectedId(exam.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      isSelected ? 'ld-row-selected' : 'ld-row-hover'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {exam.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {sub && (
                            <>
                              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                                <span
                                  className={`w-2 h-2 rounded-xs shrink-0 ${coverClass(sub.color)}`}
                                  aria-hidden="true"
                                />
                                {sub.name}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>{formatShortDate(exam.date)}</span>
                          {exam.time && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{exam.time}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            exam.status === 'concluida'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : urgent
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {exam.status === 'concluida'
                            ? exam.grade !== undefined
                              ? `Nota ${exam.grade}${exam.maxGrade ? `/${exam.maxGrade}` : ''}`
                              : 'Concluída'
                            : countdownLabel(exam.date, today)}
                        </span>
                      </div>
                    </div>

                    {/* Progress hairline */}
                    {prog.total > 0 && (
                      <div className="mt-2.5 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${prog.pct}%`,
                              backgroundColor: sub ? hexOf(sub.color) : 'var(--ld-accent-solid)',
                            }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {prog.pct}% · {prog.mastered}/{prog.total}
                        </span>
                      </div>
                    )}

                    {conflict && exam.status !== 'concluida' && (
                      <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                        {conflict.kind === 'mesmo_dia'
                          ? `Mesmo dia de ${conflict.shiftName}`
                          : `Dia de pós-plantão (${conflict.shiftName})`}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Active Exam Details & Syllabus */}
          <div className="lg:col-span-7 xl:col-span-8 overflow-y-auto p-5 space-y-6">
            {activeExam && activeProgress ? (
              <>
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/[0.08]">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      {activeSubject && (
                        <>
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                            <span className={`w-2.5 h-2.5 rounded-xs ${coverClass(activeSubject.color)}`} aria-hidden="true" />
                            {activeSubject.name}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span>{EXAM_STATUS_LABEL[activeExam.status]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-blue-700 dark:text-blue-300 tabular-nums">
                        {countdownLabel(activeExam.date, today)}
                      </span>
                    </div>
                    <input
                      value={activeExam.title}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, title: e.target.value.slice(0, 200) }))}
                      aria-label="Título da prova"
                      className="w-full font-display text-xl font-semibold text-slate-900 dark:text-slate-50 bg-transparent border-none p-0 focus:outline-none focus:ring-0"
                    />
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        {formatLongDate(activeExam.date)}
                      </span>
                      {activeExam.time && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                          {activeExam.time}
                        </span>
                      )}
                      {activeExam.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                          {activeExam.location}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteExam(activeExam)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    title="Excluir prova"
                    aria-label={`Excluir prova ${activeExam.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Shift Conflict Alert */}
                {activeConflict && activeExam.status !== 'concluida' && (
                  <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border border-amber-300/70 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">
                        {activeConflict.kind === 'mesmo_dia'
                          ? `Conflito direto com plantão: ${activeConflict.shiftName}`
                          : `Atenção: dia de pós-plantão (${activeConflict.shiftName})`}
                      </p>
                      <p className="mt-0.5 text-amber-800/90 dark:text-amber-200/80">
                        {activeConflict.kind === 'mesmo_dia'
                          ? 'Considere registrar uma troca na aba Plantões para liberar este dia.'
                          : 'Você sai de um plantão noturno/24h nesta manhã. Antecipe sua revisão final em 2 dias.'}
                      </p>
                    </div>
                  </div>
                )}

                {/* Editable Exam Metadata Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Matéria</span>
                    <select
                      value={activeExam.subjectId ?? ''}
                      onChange={(e) =>
                        patchExam(activeExam.id, (ex) => ({
                          ...ex,
                          subjectId: e.target.value || undefined,
                        }))
                      }
                      className={`${fieldClass} w-full text-xs`}
                    >
                      <option value="">Sem matéria</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Status</span>
                    <select
                      value={activeExam.status}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, status: e.target.value as ExamStatus }))}
                      className={`${fieldClass} w-full text-xs`}
                    >
                      {(['agendada', 'em_revisao', 'concluida'] as const).map((st) => (
                        <option key={st} value={st}>
                          {EXAM_STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Data</span>
                    <input
                      type="date"
                      value={activeExam.date}
                      onChange={(e) => e.target.value && patchExam(activeExam.id, (ex) => ({ ...ex, date: e.target.value }))}
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Horário</span>
                    <input
                      type="time"
                      value={activeExam.time ?? ''}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, time: e.target.value || undefined }))}
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Local / Sala</span>
                    <input
                      value={activeExam.location ?? ''}
                      onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, location: e.target.value.slice(0, 120) || undefined }))}
                      placeholder="Ex.: Sala 304 · Prédio Principal"
                      className={`${fieldClass} w-full text-xs`}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Peso · Nota</span>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={activeExam.weight ?? ''}
                        onChange={(e) =>
                          patchExam(activeExam.id, (ex) => ({
                            ...ex,
                            weight: e.target.value ? Number(e.target.value) : undefined,
                          }))
                        }
                        placeholder="Peso"
                        aria-label="Peso da prova"
                        className={`${fieldClass} w-1/2 text-xs tabular-nums`}
                      />
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={activeExam.grade ?? ''}
                        onChange={(e) =>
                          patchExam(activeExam.id, (ex) => ({
                            ...ex,
                            grade: e.target.value !== '' ? Number(e.target.value) : undefined,
                          }))
                        }
                        placeholder="Nota"
                        aria-label="Nota obtida"
                        className={`${fieldClass} w-1/2 text-xs tabular-nums`}
                      />
                    </div>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Lembrete</span>
                    <select
                      value={activeExam.reminder ?? ''}
                      onChange={(e) =>
                        patchExam(activeExam.id, (ex) => ({
                          ...ex,
                          reminder: e.target.value === '' ? undefined : Number(e.target.value),
                        }))
                      }
                      className={`${fieldClass} w-full text-xs`}
                    >
                      <option value="">Sem lembrete</option>
                      {REMINDER_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Syllabus / Edital Section */}
                <section aria-labelledby="ld-exam-syllabus" className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h3 id="ld-exam-syllabus" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Conteúdo programático (Edital)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {activeProgress.total === 0
                          ? 'Adicione os tópicos que caem na prova para acompanhar seu preparo.'
                          : `${activeProgress.pct}% preparado · ${activeProgress.mastered} de ${activeProgress.total} dominados${
                              activeProgress.accuracyPct !== null
                                ? ` · ${activeProgress.accuracyPct}% de acerto (${activeProgress.questionsCorrect}/${activeProgress.questionsDone} questões)`
                                : ''
                            }`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBulkTopicsOpen((v) => !v)}
                      className="text-xs font-medium text-blue-700 dark:text-blue-300 hover:underline"
                    >
                      {bulkTopicsOpen ? 'Fechar lista em lote' : 'Colar vários tópicos'}
                    </button>
                  </div>

                  {activeProgress.total > 0 && (
                    <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${activeProgress.pct}%`,
                          backgroundColor: activeSubject ? hexOf(activeSubject.color) : 'var(--ld-accent-solid)',
                        }}
                      />
                    </div>
                  )}

                  {bulkTopicsOpen && (
                    <div className="space-y-2 p-3 rounded-xl border border-slate-200/75 dark:border-white/[0.08] bg-white/50 dark:bg-white/[0.03]">
                      <textarea
                        rows={4}
                        value={bulkTopicsText}
                        onChange={(e) => setBulkTopicsText(e.target.value)}
                        placeholder={'Cole um tópico por linha:\nInsuficiência cardíaca\nSíndrome coronariana aguda\nArritmias ventriculares'}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setBulkTopicsOpen(false)}
                          className="h-8 px-3 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBulkAddTopics(activeExam.id)}
                          className="h-8 px-3 rounded-lg text-xs font-semibold ld-btn-primary"
                        >
                          Adicionar lista
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Quick single topic add */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleAddTopic(activeExam.id);
                    }}
                    className="flex gap-2"
                  >
                    <input
                      value={topicInput}
                      onChange={(e) => setTopicInput(e.target.value)}
                      placeholder="Adicionar tópico do edital (pressione Enter)..."
                      className={`${fieldClass} flex-1 text-xs`}
                    />
                    <button
                      type="submit"
                      disabled={!topicInput.trim()}
                      className="h-9 px-3 rounded-lg text-xs font-semibold ld-btn-primary disabled:opacity-50 shrink-0"
                    >
                      Adicionar
                    </button>
                  </form>

                  {/* Topics Table */}
                  {activeExam.topics.length > 0 && (
                    <div className="divide-y divide-slate-200/65 dark:divide-white/[0.06] border-y border-slate-200/65 dark:border-white/[0.06]">
                      {activeExam.topics.map((topic) => {
                        const acc =
                          topic.questionsDone && topic.questionsDone > 0
                            ? Math.round(((topic.questionsCorrect ?? 0) / topic.questionsDone) * 100)
                            : null;
                        return (
                          <div key={topic.id} className="py-2.5 flex flex-wrap items-center gap-2.5 text-xs">
                            <span className="flex-1 min-w-[160px] font-medium text-slate-900 dark:text-slate-100">
                              {topic.title}
                            </span>

                            {/* Mastery segmented control */}
                            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05]">
                              {MASTERY_ORDER.map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    patchExam(activeExam.id, (ex) => ({
                                      ...ex,
                                      topics: ex.topics.map((x) => (x.id === topic.id ? { ...x, mastery: m } : x)),
                                    }))
                                  }
                                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                                    topic.mastery === m
                                      ? `${MASTERY_BTN[m]} font-semibold`
                                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                                  }`}
                                >
                                  {MASTERY_LABEL[m]}
                                </button>
                              ))}
                            </div>

                            {/* Questions accuracy mini-inputs */}
                            <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums" title="Acertos / Questões feitas">
                              <input
                                type="number"
                                min={0}
                                value={topic.questionsCorrect ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? undefined : Math.max(0, Math.floor(Number(e.target.value)));
                                  patchExam(activeExam.id, (ex) => ({
                                    ...ex,
                                    topics: ex.topics.map((x) =>
                                      x.id === topic.id
                                        ? {
                                            ...x,
                                            questionsCorrect: val,
                                            questionsDone: val !== undefined ? Math.max(val, x.questionsDone ?? val) : x.questionsDone,
                                          }
                                        : x
                                    ),
                                  }));
                                }}
                                placeholder="Ac."
                                aria-label={`Acertos em ${topic.title}`}
                                className="w-11 h-7 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 text-center text-[11px] text-slate-800 dark:text-slate-200"
                              />
                              <span>/</span>
                              <input
                                type="number"
                                min={0}
                                value={topic.questionsDone ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? undefined : Math.max(0, Math.floor(Number(e.target.value)));
                                  patchExam(activeExam.id, (ex) => ({
                                    ...ex,
                                    topics: ex.topics.map((x) =>
                                      x.id === topic.id
                                        ? {
                                            ...x,
                                            questionsDone: val,
                                            questionsCorrect: val !== undefined ? Math.min(val, x.questionsCorrect ?? 0) : undefined,
                                          }
                                        : x
                                    ),
                                  }));
                                }}
                                placeholder="Q."
                                aria-label={`Questões feitas em ${topic.title}`}
                                className="w-11 h-7 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 text-center text-[11px] text-slate-800 dark:text-slate-200"
                              />
                              {acc !== null && (
                                <span
                                  className={`w-9 text-right font-mono font-semibold ${
                                    acc >= 80
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : acc >= 60
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {acc}%
                                </span>
                              )}
                            </div>

                            {/* Spaced repetition trigger */}
                            <button
                              type="button"
                              onClick={() => handleScheduleTopicReviews(activeExam, topic)}
                              title="Agendar revisões espaçadas (+1, +7, +15 e +30 dias)"
                              className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200/80 dark:border-white/10 text-[11px] text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-500/10 transition-colors whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Revisões
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                patchExam(activeExam.id, (ex) => ({
                                  ...ex,
                                  topics: ex.topics.filter((x) => x.id !== topic.id),
                                }))
                              }
                              aria-label={`Remover tópico ${topic.title}`}
                              className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Notes */}
                <section className="space-y-1.5 pt-2 border-t border-slate-200/70 dark:border-white/[0.08]">
                  <label htmlFor="ld-exam-notes" className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Anotações, bibliografia e estratégia da prova
                  </label>
                  <textarea
                    id="ld-exam-notes"
                    rows={3}
                    value={activeExam.notes ?? ''}
                    onChange={(e) => patchExam(activeExam.id, (ex) => ({ ...ex, notes: e.target.value.slice(0, 4000) || undefined }))}
                    placeholder="Ex.: Focar em diretrizes SBC 2025, revisar caderno de erros e questões dos últimos 3 anos..."
                    className="w-full rounded-xl border border-slate-200/80 dark:border-white/[0.1] bg-white/60 dark:bg-white/[0.03] p-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </section>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400 py-16">
                <Check className="w-8 h-8 mb-2 opacity-40" aria-hidden="true" />
                <p className="text-sm">Selecione uma prova ao lado para gerenciar o edital e o preparo.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
