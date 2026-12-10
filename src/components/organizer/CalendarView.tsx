import { useMemo, useState } from 'react';
import {
  Award,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  GraduationCap,
  Moon,
  Receipt,
  RotateCcw,
  Star,
} from 'lucide-react';
import {
  EDITAL_DATE_KIND_LABEL,
  MONTHS,
  WEEKDAY_SHORT,
  activeBoard,
  allShiftDaysInRange,
  allShiftSchedules,
  cardsByDay,
  editalEffectiveDates,
  formatLongDate,
  fromIsoDate,
  isEditalConcluded,
  monthGrid,
  newCard,
  postShiftOnDay,
  shiftsOnDay,
  sortedColumns,
  toIsoDate,
  upsertCard,
  weekDays,
  type EditalDateKind,
  type OrgCard,
  type OrgData,
  type OrgLabel,
} from '../../utils/organizer';
import { ShiftsView } from './ShiftsView';
import { coverClass, DND_CARD, fieldClass, hasType, labelClass, softClass, type Notify, type Update } from './shared';

type Mode = 'month' | 'week' | 'year';

interface Props {
  data: OrgData;
  visible: (c: OrgCard) => boolean;
  labels: Map<string, OrgLabel>;
  today: string;
  update: Update;
  onOpenCard: (id: string) => void;
  onNotify?: Notify;
}

export function CalendarView({ data, visible, labels, today, update, onOpenCard, onNotify }: Props) {
  const [tab, setTab] = useState<'calendar' | 'shifts'>('calendar');
  const [mode, setMode] = useState<Mode>('month');
  const [cursor, setCursor] = useState(today);

  const step = (dir: -1 | 1) => {
    const d = fromIsoDate(cursor);
    if (mode === 'month' || tab === 'shifts') d.setMonth(d.getMonth() + dir, 1);
    else if (mode === 'week') d.setDate(d.getDate() + 7 * dir);
    else d.setFullYear(d.getFullYear() + dir, 0, 1);
    setCursor(toIsoDate(d));
  };
  const title = (() => {
    const d = fromIsoDate(cursor);
    if (mode === 'year' && tab === 'calendar') return String(d.getFullYear());
    if (mode === 'week' && tab === 'calendar') {
      const w = weekDays(cursor);
      const a = fromIsoDate(w[0]);
      const b = fromIsoDate(w[6]);
      return `${a.getDate()}/${a.getMonth() + 1} a ${b.getDate()}/${b.getMonth() + 1} de ${b.getFullYear()}`;
    }
    return `${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;
  })();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
      <div className="ld-glass-main rounded-xl shadow-md p-3 sm:p-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div role="tablist" aria-label="Calendário" className="inline-flex p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/80">
            {(
              [
                ['calendar', 'Calendário'],
                ['shifts', 'Plantões'],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                  tab === t
                    ? 'bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => step(-1)} aria-label="Anterior" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => step(1)} aria-label="Próximo" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <ChevronRight className="w-4 h-4" />
          </button>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
          <button type="button" onClick={() => setCursor(today)} className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800">
            Hoje
          </button>
          {tab === 'calendar' && (
            <div className="ml-auto inline-flex p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/80" role="group" aria-label="Período">
              {(
                [
                  ['week', 'Semana'],
                  ['month', 'Mês'],
                  ['year', 'Ano'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    mode === m
                      ? 'bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'shifts' ? (
          <ShiftsView
            data={data}
            today={today}
            cursor={cursor}
            onCursorChange={setCursor}
            embedded
            update={update}
            onNotify={onNotify}
          />
        ) : mode === 'year' ? (
          <YearGrid
            data={data}
            visible={visible}
            year={fromIsoDate(cursor).getFullYear()}
            today={today}
            onPick={(d) => {
              setCursor(d);
              setMode('month');
            }}
          />
        ) : (
          <MonthGrid
            data={data}
            visible={visible}
            labels={labels}
            cursor={cursor}
            mode={mode}
            today={today}
            update={update}
            onOpenCard={onOpenCard}
          />
        )}
      </div>
    </div>
  );
}

function MonthGrid({
  data,
  visible,
  labels,
  cursor,
  mode,
  today,
  update,
  onOpenCard,
}: Props & { cursor: string; mode: 'month' | 'week' }) {
  const days =
    mode === 'week'
      ? weekDays(cursor)
      : monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth());
  const cards = useMemo(() => data.cards.filter((c) => !c.archived && visible(c)), [data.cards, visible]);
  const byDay = useMemo(() => cardsByDay(cards, days[0], days[days.length - 1]), [cards, days]);
  const schedules = useMemo(() => allShiftSchedules(data), [data]);

  const examsByDay = useMemo(() => {
    const m = new Map<string, NonNullable<OrgData['exams']>>();
    for (const exam of data.exams ?? []) {
      if (exam.status === 'concluida') continue;
      const list = m.get(exam.date) ?? [];
      list.push(exam);
      m.set(exam.date, list);
    }
    return m;
  }, [data.exams]);

  const editalEventsByDay = useMemo(() => {
    const m = new Map<
      string,
      Array<{
        id: string;
        editalTitle: string;
        label: string;
        date: string;
        time?: string;
        location?: string;
        kind: EditalDateKind;
        boletoPaid?: boolean;
      }>
    >();
    for (const ed of data.editais ?? []) {
      if (isEditalConcluded(ed.status)) continue;
      for (const { item } of editalEffectiveDates(ed)) {
        const list = m.get(item.date) ?? [];
        list.push({
          id: `edital:${ed.id}:${item.id}`,
          editalTitle: ed.title,
          label: item.label,
          date: item.date,
          ...(item.time ? { time: item.time } : {}),
          ...(item.location ? { location: item.location } : {}),
          kind: item.kind,
          ...(item.kind === 'pagamento' ? { boletoPaid: ed.boletoStatus === 'pago' } : {}),
        });
        m.set(item.date, list);
      }
    }
    return m;
  }, [data.editais]);

  const reviewsByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of data.studyReviews ?? []) {
      if (r.done) continue;
      m.set(r.dueDate, (m.get(r.dueDate) ?? 0) + 1);
    }
    return m;
  }, [data.studyReviews]);

  const [adding, setAdding] = useState<string | null>(null);
  const [text, setText] = useState('');
  const max = mode === 'week' ? 12 : 3;

  const addOn = (day: string) => {
    if (!text.trim()) return;
    const board = activeBoard(data);
    update((d) => upsertCard(d, newCard(board.id, sortedColumns(board)[0].id, { title: text.trim(), date: day })));
    setText('');
    setAdding(null);
  };

  return (
    <>
      <div className="grid grid-cols-7 gap-px" aria-hidden="true">
        {WEEKDAY_SHORT.map((w) => (
          <div key={w} className="px-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-slate-200/80 dark:bg-slate-700/80">
        {days.map((day) => {
          const items = byDay.get(day) ?? [];
          const inMonth = mode === 'week' || fromIsoDate(day).getMonth() === fromIsoDate(cursor).getMonth();
          const dayShifts = shiftsOnDay(schedules, day);
          const dayPost = dayShifts.length === 0 ? postShiftOnDay(schedules, day) : null;
          const dayExams = examsByDay.get(day) ?? [];
          const dayEditalEvents = editalEventsByDay.get(day) ?? [];
          const reviewCount = reviewsByDay.get(day) ?? 0;

          return (
            <div
              key={day}
              data-day={day}
              onDragOver={(e) => hasType(e, DND_CARD) && e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(DND_CARD);
                if (!id) return;
                e.preventDefault();
                update((d) => {
                  const card = d.cards.find((c) => c.id === id);
                  return card ? upsertCard(d, { ...card, date: day, endDate: undefined }) : d;
                });
              }}
              className={`group relative bg-white/95 dark:bg-slate-900/95 ${
                mode === 'week' ? 'min-h-[260px]' : 'min-h-[76px] sm:min-h-[112px]'
              } p-1 sm:p-1.5`}
            >
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setAdding(day);
                    setText('');
                  }}
                  aria-label={`${formatLongDate(day)}${
                    dayShifts.length ? `, ${dayShifts.map((s) => s.name).join(', ')}` : ''
                  }${dayPost ? ', pós-plantão' : ''}${
                    dayExams.length ? `, ${dayExams.length} prova(s)` : ''
                  }${
                    dayEditalEvents.length ? `, ${dayEditalEvents.length} marco(s) de edital` : ''
                  }${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}. Adicionar item`}
                  aria-current={day === today ? 'date' : undefined}
                  className={`w-6 h-6 rounded-full text-xs font-medium tabular-nums shrink-0 ${
                    day === today
                      ? 'bg-blue-600 text-white'
                      : inMonth
                        ? 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                        : 'text-slate-400'
                  }`}
                >
                  {fromIsoDate(day).getDate()}
                </button>
                {dayShifts.slice(0, 2).map((sh) => (
                  <span
                    key={sh.id}
                    className={`hidden sm:inline text-[10px] font-semibold px-1 rounded truncate max-w-[90px] ${softClass(sh.color)}`}
                  >
                    {sh.name}
                  </span>
                ))}
                {dayShifts.length > 0 && (
                  <span
                    className={`sm:hidden w-2 h-2 rounded-full ${coverClass(dayShifts[0].color)}`}
                    aria-hidden="true"
                  />
                )}
                {dayPost && (
                  <span
                    title={`Pós-plantão (${dayPost.name})`}
                    className="hidden sm:inline-flex items-center gap-0.5 text-[10px] font-medium px-1 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200"
                  >
                    <Moon className="w-2.5 h-2.5" aria-hidden="true" /> Pós
                  </span>
                )}
                {reviewCount > 0 && (
                  <span
                    title={`${reviewCount} revisão(ões) espaçada(s)`}
                    className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-medium text-teal-700 dark:text-teal-300 tabular-nums"
                  >
                    <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                    {reviewCount}
                  </span>
                )}
              </div>

              <ul className="mt-0.5 space-y-0.5">
                {dayExams.map((ex) => (
                  <li key={ex.id}>
                    <div
                      title={`Prova: ${ex.title}${ex.time ? ` às ${ex.time}` : ''}`}
                      className="w-full truncate rounded px-1 py-0.5 text-[11px] font-semibold leading-tight bg-amber-100 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100 flex items-center gap-1"
                    >
                      <GraduationCap className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {ex.time ? `${ex.time} ` : ''}
                        {ex.title}
                      </span>
                    </div>
                  </li>
                ))}
                {dayEditalEvents.map((ev) => {
                  const styleByKind: Record<EditalDateKind, string> = {
                    prova: 'bg-amber-100 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100',
                    pagamento: ev.boletoPaid
                      ? 'bg-emerald-100 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100'
                      : 'bg-rose-100 text-rose-950 dark:bg-rose-500/25 dark:text-rose-100',
                    inscricao: 'bg-sky-100 text-sky-950 dark:bg-sky-500/25 dark:text-sky-100',
                    gabarito: 'bg-indigo-100 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100',
                    resultado: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100',
                    etapa: 'bg-violet-100 text-violet-950 dark:bg-violet-500/25 dark:text-violet-100',
                  };
                  const prefixByKind: Record<EditalDateKind, string> = {
                    prova: ev.time ? `${ev.time} ` : '',
                    pagamento: ev.boletoPaid ? 'Boleto pago ✓ · ' : 'Boleto · ',
                    inscricao: 'Abertura · ',
                    gabarito: 'Gabarito · ',
                    resultado: 'Resultado · ',
                    etapa: `${ev.label} · `,
                  };
                  const Icon =
                    ev.kind === 'prova'
                      ? GraduationCap
                      : ev.kind === 'pagamento'
                        ? Receipt
                        : ev.kind === 'gabarito'
                          ? FileCheck2
                          : ev.kind === 'resultado'
                            ? Award
                            : CalendarDays;
                  return (
                    <li key={ev.id}>
                      <div
                        title={`${EDITAL_DATE_KIND_LABEL[ev.kind]}${ev.kind === 'pagamento' ? ` (${ev.boletoPaid ? 'Pago' : 'Pendente'})` : ''}: ${ev.label} — ${ev.editalTitle}${ev.time ? ` às ${ev.time}` : ''}${ev.location ? ` · ${ev.location}` : ''}`}
                        className={`w-full truncate rounded px-1 py-0.5 text-[11px] font-semibold leading-tight flex items-center gap-1 ${styleByKind[ev.kind]}`}
                      >
                        <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {prefixByKind[ev.kind]}
                          {ev.kind === 'prova' ? `${ev.editalTitle} · ${ev.label}` : ev.editalTitle}
                        </span>
                      </div>
                    </li>
                  );
                })}
                {items.slice(0, max).map((c) => {
                  const label = labels.get(c.labelIds[0] ?? '');
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData(DND_CARD, c.id)}
                        onClick={() => onOpenCard(c.id)}
                        className={`w-full text-left truncate rounded px-1 py-0.5 text-[11px] leading-tight ${
                          c.done
                            ? 'bg-slate-100 text-slate-600 line-through dark:bg-slate-800 dark:text-slate-300'
                            : c.cover
                              ? labelClass(c.cover)
                              : label
                                ? labelClass(label.color)
                                : 'bg-blue-600 text-white'
                        }`}
                      >
                        {c.important && <Star className="inline w-2.5 h-2.5 mr-0.5 -mt-px fill-current" aria-hidden="true" />}
                        {c.time && <span className="font-semibold tabular-nums">{c.time} </span>}
                        {c.title}
                      </button>
                    </li>
                  );
                })}
                {items.length > max && (
                  <li className="text-[11px] text-slate-500 dark:text-slate-400 px-1">+{items.length - max} mais</li>
                )}
              </ul>
              {adding === day && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addOn(day);
                  }}
                  className="ld-glass-popover absolute left-0 right-0 top-8 z-20 p-1.5 shadow-lg rounded-lg min-w-[180px]"
                >
                  <label htmlFor={`ld-cal-add-${day}`} className="sr-only">
                    Novo item em {formatLongDate(day)}
                  </label>
                  <input
                    id={`ld-cal-add-${day}`}
                    autoFocus
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setAdding(null)}
                    onBlur={() => !text && setAdding(null)}
                    placeholder="Novo cartão neste dia"
                    className={`${fieldClass} w-full h-8 text-xs`}
                  />
                </form>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
        Clique no número do dia para criar um cartão nele. Arraste cartões para trocar o dia. Provas, aberturas, boletos, gabaritos, resultados, revisões e todas as escalas de plantão aparecem automaticamente.
      </p>
    </>
  );
}

function YearGrid({
  data,
  visible,
  year,
  today,
  onPick,
}: {
  data: OrgData;
  visible: (c: OrgCard) => boolean;
  year: number;
  today: string;
  onPick: (d: string) => void;
}) {
  const byDay = useMemo(
    () => cardsByDay(data.cards.filter((c) => !c.archived && visible(c)), `${year}-01-01`, `${year}-12-31`),
    [data.cards, visible, year]
  );
  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const shiftMap = useMemo(
    () => allShiftDaysInRange(schedules, `${year}-01-01`, `${year}-12-31`),
    [schedules, year]
  );
  const { examDays, editalMilestoneDays } = useMemo(() => {
    const exams = new Set<string>();
    const milestones = new Set<string>();
    for (const ex of data.exams ?? []) {
      if (ex.status !== 'concluida' && ex.date.startsWith(`${year}-`)) exams.add(ex.date);
    }
    for (const ed of data.editais ?? []) {
      if (isEditalConcluded(ed.status)) continue;
      for (const { item } of editalEffectiveDates(ed)) {
        if (!item.date.startsWith(`${year}-`)) continue;
        if (item.kind === 'prova') exams.add(item.date);
        else milestones.add(item.date);
      }
    }
    return { examDays: exams, editalMilestoneDays: milestones };
  }, [data.editais, data.exams, year]);

  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {MONTHS.map((name, m) => (
        <div key={name}>
          <h3 className="text-xs font-semibold mb-1">{name}</h3>
          <div className="grid grid-cols-7 gap-0.5 text-center" role="group" aria-label={`${name} de ${year}`}>
            {WEEKDAY_SHORT.map((w) => (
              <span key={w} className="text-[9px] text-slate-500 dark:text-slate-400" aria-hidden="true">
                {w[0]}
              </span>
            ))}
            {monthGrid(year, m).map((d) => {
              if (fromIsoDate(d).getMonth() !== m) return <span key={d} aria-hidden="true" />;
              const n = byDay.get(d)?.length ?? 0;
              const hits = shiftMap.get(d);
              const hasExam = examDays.has(d);
              const hasMilestone = editalMilestoneDays.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onPick(d)}
                  aria-label={`${formatLongDate(d)}${hits?.length ? `, ${hits.map((h) => h.name).join(', ')}` : ''}${hasExam ? ', prova' : hasMilestone ? ', marco de concurso' : ''}${n ? `, ${n} itens` : ''}`}
                  className={`relative h-6 rounded text-[11px] tabular-nums ${
                    d === today
                      ? 'bg-blue-600 text-white'
                      : hasExam
                        ? 'bg-amber-200 text-amber-950 dark:bg-amber-500/35 dark:text-amber-100 font-semibold'
                        : hasMilestone
                          ? 'bg-sky-100 text-sky-900 dark:bg-sky-500/30 dark:text-sky-100 font-semibold'
                          : hits?.length
                            ? softClass(hits[0].color)
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {fromIsoDate(d).getDate()}
                  {n > 0 && (
                    <span
                      className={`absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1 h-1 rounded-full ${
                        d === today ? 'bg-white' : 'bg-blue-500'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
