/**
 * The calendar that sits on top of the Organizador, wired to the boards,
 * multi-location shift schedules (with post-shift rest detection), exams,
 * and spaced repetition reviews.
 */
import { useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GraduationCap, Moon, Plus, RotateCcw, Star } from 'lucide-react';
import {
  INBOX,
  MONTHS,
  REPEAT_LABEL,
  WEEKDAY_SHORT,
  activeBoard,
  addDays,
  allShiftDaysInRange,
  allShiftSchedules,
  cardsByDay,
  editalEffectiveDates,
  formatLongDate,
  formatShortDate,
  fromIsoDate,
  monthGrid,
  newCard,
  postShiftOnDay,
  setShiftSchedules,
  shiftsOnDay,
  sortedColumns,
  toIsoDate,
  toggleShiftDay,
  upsertCard,
  weekDays,
  type OrgCard,
  type OrgData,
  type OrgExam,
  type OrgLabel,
  type ShiftSchedule,
  type SpacedReview,
} from '../../utils/organizer';
import { DND_CARD, fieldClass, hasType, labelClass, softClass, type Update } from './shared';

type View = 'week' | 'month' | 'year';
const OPEN_KEY = 'ld-org-top-calendar';

interface Props {
  data: OrgData;
  visible: (c: OrgCard) => boolean;
  labels: Map<string, OrgLabel>;
  today: string;
  update: Update;
  onOpenCard: (id: string) => void;
}

export function TopCalendar({ data, visible, labels, today, update, onOpenCard }: Props) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [view, setView] = useState<View>('month');
  const [cursor, setCursor] = useState(today);
  const [selected, setSelected] = useState(today);

  const toggleOpen = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(OPEN_KEY, o ? '0' : '1');
      } catch {
        // ignore
      }
      return !o;
    });
  };

  const cur = fromIsoDate(cursor);
  const days = view === 'week' ? weekDays(cursor) : monthGrid(cur.getFullYear(), cur.getMonth());
  const rangeFrom = view === 'year' ? `${cur.getFullYear()}-01-01` : days[0];
  const rangeTo = view === 'year' ? `${cur.getFullYear()}-12-31` : days[days.length - 1];
  const cards = useMemo(() => data.cards.filter((c) => !c.archived && visible(c)), [data.cards, visible]);
  const byDay = useMemo(
    () => cardsByDay(cards, rangeFrom < selected ? rangeFrom : selected, rangeTo > selected ? rangeTo : selected),
    [cards, rangeFrom, rangeTo, selected]
  );
  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const shiftMap = useMemo(() => allShiftDaysInRange(schedules, rangeFrom, rangeTo), [schedules, rangeFrom, rangeTo]);

  const examsByDay = useMemo(() => {
    const m = new Map<string, OrgExam[]>();
    for (const ex of data.exams ?? []) {
      if (ex.status === 'concluida') continue;
      const list = m.get(ex.date) ?? [];
      list.push(ex);
      m.set(ex.date, list);
    }
    for (const ed of data.editais ?? []) {
      if (ed.status === 'encerrado') continue;
      for (const { item } of editalEffectiveDates(ed)) {
        if (item.kind !== 'prova') continue;
        const list = m.get(item.date) ?? [];
        list.push({
          id: `edital:${ed.id}:${item.id}`,
          title: `${ed.title} · ${item.label}`,
          date: item.date,
          ...(item.time ? { time: item.time } : {}),
          ...(item.location ? { location: item.location } : {}),
          status: 'agendada',
          topics: [],
          createdAt: ed.createdAt,
          updatedAt: ed.updatedAt,
        });
        m.set(item.date, list);
      }
    }
    return m;
  }, [data.editais, data.exams]);

  const reviewsByDay = useMemo(() => {
    const m = new Map<string, SpacedReview[]>();
    for (const r of data.studyReviews ?? []) {
      if (r.done) continue;
      const list = m.get(r.dueDate) ?? [];
      list.push(r);
      m.set(r.dueDate, list);
    }
    return m;
  }, [data.studyReviews]);

  const upcoming = useMemo(() => {
    const map = cardsByDay(cards.filter((c) => c.important), today, addDays(today, 30));
    const cardEntries = [...map.entries()].flatMap(([day, list]) =>
      list.map((card) => ({ kind: 'card' as const, day, id: card.id, title: card.title }))
    );
    const limit = addDays(today, 30);
    const examEntries = (data.exams ?? [])
      .filter((e) => e.status !== 'concluida' && e.date >= today && e.date <= limit)
      .map((e) => ({ kind: 'exam' as const, day: e.date, id: e.id, title: e.title }));
    const editalEntries = (data.editais ?? [])
      .filter((ed) => ed.status !== 'encerrado')
      .flatMap((ed) =>
        editalEffectiveDates(ed)
          .filter(({ item }) => item.kind === 'prova' && item.date >= today && item.date <= limit)
          .map(({ item }) => ({
            kind: 'exam' as const,
            day: item.date,
            id: `edital:${ed.id}:${item.id}`,
            title: `${ed.title} · ${item.label}`,
          }))
      );
    return [...examEntries, ...editalEntries, ...cardEntries].sort((a, b) => a.day.localeCompare(b.day)).slice(0, 8);
  }, [cards, data.editais, data.exams, today]);

  const move = (dir: -1 | 1) => {
    const d = fromIsoDate(cursor);
    if (view === 'month') d.setMonth(d.getMonth() + dir, 1);
    else if (view === 'week') d.setDate(d.getDate() + 7 * dir);
    else d.setFullYear(d.getFullYear() + dir, 0, 1);
    setCursor(toIsoDate(d));
  };
  const title =
    view === 'year'
      ? String(cur.getFullYear())
      : view === 'week'
        ? `${formatShortDate(days[0]).slice(0, 5)} a ${formatShortDate(days[6])}`
        : `${MONTHS[cur.getMonth()]} de ${cur.getFullYear()}`;

  const board = activeBoard(data);
  const columns = sortedColumns(board);

  /** Adds a card on a day, in a list of the current board. */
  const addOn = (day: string, titleText: string, time: string, columnId: string, openDialog = false) => {
    const col = columns.find((c) => c.id === columnId) ?? columns[0];
    const card = newCard(col ? board.id : '', col ? col.id : INBOX, { title: titleText, date: day, ...(time ? { time } : {}) });
    update((d) => upsertCard(d, card));
    if (openDialog) onOpenCard(card.id);
  };

  const dropOn = (e: React.DragEvent, day: string) => {
    const id = e.dataTransfer.getData(DND_CARD);
    if (!id) return;
    e.preventDefault();
    update((d) => {
      const card = d.cards.find((c) => c.id === id);
      if (!card) return d;
      const span = card.date && card.endDate ? Math.round((fromIsoDate(card.endDate).getTime() - fromIsoDate(card.date).getTime()) / 86400000) : 0;
      let next = card;
      if (card.columnId === INBOX) {
        const b = activeBoard(d);
        next = { ...card, boardId: b.id, columnId: sortedColumns(b)[0].id };
      }
      return upsertCard(d, { ...next, date: day, endDate: span ? addDays(day, span) : undefined });
    });
    setSelected(day);
  };

  const listName = (c: OrgCard) =>
    c.columnId === INBOX
      ? 'Caixa de entrada'
      : data.boards.find((b) => b.id === c.boardId)?.columns.find((col) => col.id === c.columnId)?.title ?? '';

  const selectedShifts = useMemo(() => shiftsOnDay(schedules, selected), [schedules, selected]);
  const selectedPostShift = useMemo(
    () => (selectedShifts.length === 0 ? postShiftOnDay(schedules, selected) : null),
    [schedules, selected, selectedShifts.length]
  );

  return (
    <section aria-labelledby="ld-org-cal-title" className="ld-glass-main rounded-xl shadow-sm min-w-0">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
        <CalendarDays className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        <h2 id="ld-org-cal-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
          {open ? title : 'Calendário'}
        </h2>
        {open && (
          <>
            <button type="button" onClick={() => move(-1)} aria-label="Anterior" className="p-1.5 rounded-lg hover:bg-slate-100/80 dark:hover:bg-slate-800/80">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => move(1)} aria-label="Próximo" className="p-1.5 rounded-lg hover:bg-slate-100/80 dark:hover:bg-slate-800/80">
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCursor(today);
                setSelected(today);
              }}
              className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100/80 dark:hover:bg-slate-800/80"
            >
              Hoje
            </button>
            <div className="ml-auto inline-flex p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/80" role="group" aria-label="Visualização do calendário">
              {(
                [
                  ['week', 'Semana'],
                  ['month', 'Mês'],
                  ['year', 'Ano'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${view === v ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          className={`${open ? '' : 'ml-auto'} inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80`}
        >
          {open ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
          {open ? 'Ocultar calendário' : 'Mostrar calendário'}
        </button>
      </div>

      {open && (
        <div className="grid gap-4 px-3 pb-3 sm:px-4 sm:pb-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            {view === 'year' ? (
              <YearView
                year={cur.getFullYear()}
                byDay={byDay}
                shiftMap={shiftMap}
                examsByDay={examsByDay}
                today={today}
                selected={selected}
                onPick={(d) => {
                  setSelected(d);
                  setCursor(d);
                  setView('month');
                }}
              />
            ) : (
              <>
                <div className="grid grid-cols-7 gap-px" aria-hidden="true">
                  {WEEKDAY_SHORT.map((w) => (
                    <div key={w} className="px-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center sm:text-left">
                      {w}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-slate-200/80 dark:bg-slate-800/80">
                  {days.map((day) => {
                    const items = byDay.get(day) ?? [];
                    const inMonth = view === 'week' || fromIsoDate(day).getMonth() === cur.getMonth();
                    const dayShifts = shiftMap.get(day) ?? [];
                    const dayPost = dayShifts.length === 0 ? postShiftOnDay(schedules, day) : null;
                    const dayExams = examsByDay.get(day) ?? [];
                    const dayReviews = reviewsByDay.get(day) ?? [];
                    const max = view === 'week' ? 12 : 3;
                    return (
                      <div
                        key={day}
                        data-day={day}
                        onDragOver={(e) => hasType(e, DND_CARD) && e.preventDefault()}
                        onDrop={(e) => dropOn(e, day)}
                        className={`relative bg-white/95 dark:bg-slate-900/95 ${view === 'week' ? 'min-h-[200px]' : 'min-h-[64px] sm:min-h-[96px]'} ${day === selected ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(day)}
                          onDoubleClick={() => {
                            setSelected(day);
                            addOn(day, 'Novo cartão', '', columns[0]?.id ?? '', true);
                          }}
                          aria-label={`${formatLongDate(day)}${dayShifts.length ? `, ${dayShifts.map((s) => s.name).join(', ')}` : ''}${dayPost ? ', pós-plantão' : ''}${dayExams.length ? `, ${dayExams.length} prova(s)` : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                          aria-pressed={day === selected}
                          aria-current={day === today ? 'date' : undefined}
                          className="absolute inset-0 w-full h-full"
                        />
                        <div className="relative pointer-events-none p-1 sm:p-1.5">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-medium tabular-nums ${day === today ? 'bg-blue-600 text-white' : inMonth ? 'text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}>
                              {fromIsoDate(day).getDate()}
                            </span>
                            {dayShifts.slice(0, 1).map((sh) => (
                              <span key={sh.id} className={`hidden sm:inline truncate max-w-[92px] rounded px-1 text-[10px] font-semibold ${softClass(sh.color)}`}>
                                {sh.name}
                                {dayShifts.length > 1 ? ` +${dayShifts.length - 1}` : sh.startTime ? ` ${sh.startTime}` : ''}
                              </span>
                            ))}
                            {dayPost && (
                              <span className="hidden sm:inline-flex items-center gap-0.5 rounded px-1 text-[10px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">
                                <Moon className="w-2.5 h-2.5" aria-hidden="true" /> Pós
                              </span>
                            )}
                            {dayReviews.length > 0 && (
                              <span className="hidden sm:inline-flex items-center gap-0.5 ml-auto text-[10px] font-medium text-teal-700 dark:text-teal-300 tabular-nums">
                                <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                                {dayReviews.length}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-0.5 sm:hidden" aria-hidden="true">
                            {dayShifts.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-violet-500" />}
                            {dayExams.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
                            {items.slice(0, 4).map((c) => (
                              <span key={c.id} className={`w-1.5 h-1.5 rounded-full ${c.important ? 'bg-amber-500' : 'bg-blue-500'}`} />
                            ))}
                          </div>
                          <ul className="hidden sm:block mt-0.5 space-y-0.5">
                            {dayExams.map((ex) => (
                              <li key={ex.id}>
                                <div className="w-full truncate rounded px-1 py-0.5 text-[11px] font-semibold leading-tight bg-amber-100 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100 flex items-center gap-1">
                                  <GraduationCap className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{ex.title}</span>
                                </div>
                              </li>
                            ))}
                            {items.slice(0, max).map((c) => {
                              const label = labels.get(c.labelIds[0] ?? '');
                              const done = c.done && (c.repeat === 'none' || day <= today);
                              return (
                                <li key={c.id}>
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(e) => {
                                      e.dataTransfer.setData(DND_CARD, c.id);
                                      e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelected(day);
                                      onOpenCard(c.id);
                                    }}
                                    className={`pointer-events-auto w-full text-left truncate rounded px-1 py-0.5 text-[11px] leading-tight ${
                                      done
                                        ? 'bg-slate-100 text-slate-600 line-through dark:bg-slate-800 dark:text-slate-300'
                                        : c.important
                                          ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100'
                                          : label
                                            ? labelClass(label.color)
                                            : 'bg-blue-50 text-blue-900 dark:bg-blue-500/15 dark:text-blue-100'
                                    }`}
                                  >
                                    {c.important && <Star className="inline w-2.5 h-2.5 mr-0.5 -mt-px fill-current" aria-hidden="true" />}
                                    {c.time && <span className="font-semibold tabular-nums">{c.time} </span>}
                                    {c.title}
                                  </button>
                                </li>
                              );
                            })}
                            {items.length > max && <li className="text-[11px] text-slate-600 dark:text-slate-300 px-1">+{items.length - max} mais</li>}
                          </ul>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-300">
                  Clique num dia para ver e adicionar itens; clique duas vezes para criar e abrir um cartão. Arraste cartões do quadro para um dia para dar uma data.
                </p>
              </>
            )}
          </div>

          <DayPanel
            day={selected}
            items={byDay.get(selected) ?? []}
            dayShifts={selectedShifts}
            dayPostShift={selectedPostShift}
            dayExams={examsByDay.get(selected) ?? []}
            dayReviews={reviewsByDay.get(selected) ?? []}
            data={data}
            labels={labels}
            listName={listName}
            upcoming={upcoming}
            onOpen={onOpenCard}
            onToggleDone={(c) => update((d) => upsertCard(d, { ...c, done: !c.done }))}
            onToggleShift={() =>
              update((d) => {
                const list = allShiftSchedules(d);
                const first = toggleShiftDay(list[0], selected);
                return setShiftSchedules(d, [first, ...list.slice(1)]);
              })
            }
            onAdd={(titleText, time, columnId) => addOn(selected, titleText, time, columnId)}
            onPickDay={(d) => {
              setSelected(d);
              setCursor(d);
            }}
          />
        </div>
      )}
    </section>
  );
}

function YearView({
  year,
  byDay,
  shiftMap,
  examsByDay,
  today,
  selected,
  onPick,
}: {
  year: number;
  byDay: Map<string, OrgCard[]>;
  shiftMap: Map<string, ShiftSchedule[]>;
  examsByDay: Map<string, OrgExam[]>;
  today: string;
  selected: string;
  onPick: (day: string) => void;
}) {
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {MONTHS.map((name, m) => (
        <div key={name}>
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">{name}</h3>
          <div className="grid grid-cols-7 gap-0.5 text-center" role="group" aria-label={`${name} de ${year}`}>
            {WEEKDAY_SHORT.map((w) => (
              <span key={w} className="text-[9px] text-slate-600 dark:text-slate-300" aria-hidden="true">
                {w[0]}
              </span>
            ))}
            {monthGrid(year, m).map((day) => {
              if (fromIsoDate(day).getMonth() !== m) return <span key={day} aria-hidden="true" />;
              const items = byDay.get(day) ?? [];
              const important = items.some((c) => c.important);
              const hits = shiftMap.get(day);
              const hasExam = (examsByDay.get(day)?.length ?? 0) > 0;
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={day === selected}
                  aria-current={day === today ? 'date' : undefined}
                  onClick={() => onPick(day)}
                  aria-label={`${formatLongDate(day)}${hits?.length ? ', plantão' : ''}${hasExam ? ', prova' : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                  className={`relative h-6 rounded text-[11px] tabular-nums ${
                    day === today
                      ? 'bg-blue-600 text-white'
                      : hasExam
                        ? 'bg-amber-200 text-amber-950 dark:bg-amber-500/35 dark:text-amber-100 font-semibold'
                        : hits?.length
                          ? softClass(hits[0].color)
                          : day === selected
                            ? 'ring-1 ring-blue-500'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {fromIsoDate(day).getDate()}
                  {items.length > 0 && (
                    <span
                      className={`absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1 h-1 rounded-full ${
                        important ? 'bg-amber-500' : day === today ? 'bg-white' : 'bg-blue-500'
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

function DayPanel({
  day,
  items,
  dayShifts,
  dayPostShift,
  dayExams,
  dayReviews,
  data,
  labels,
  listName,
  upcoming,
  onOpen,
  onToggleDone,
  onToggleShift,
  onAdd,
  onPickDay,
}: {
  day: string;
  items: OrgCard[];
  dayShifts: ShiftSchedule[];
  dayPostShift: ShiftSchedule | null;
  dayExams: OrgExam[];
  dayReviews: SpacedReview[];
  data: OrgData;
  labels: Map<string, OrgLabel>;
  listName: (c: OrgCard) => string;
  upcoming: Array<{ kind: 'card' | 'exam'; day: string; id: string; title: string }>;
  onOpen: (id: string) => void;
  onToggleDone: (c: OrgCard) => void;
  onToggleShift: () => void;
  onAdd: (title: string, time: string, columnId: string) => void;
  onPickDay: (day: string) => void;
}) {
  const board = activeBoard(data);
  const columns = sortedColumns(board);
  const [text, setText] = useState('');
  const [time, setTime] = useState('');
  const [col, setCol] = useState('');
  const columnId = columns.some((c) => c.id === col) ? col : columns[0]?.id ?? '';
  const primaryId = allShiftSchedules(data)[0]?.id;
  const primaryActive = dayShifts.some((s) => s.id === primaryId);

  return (
    <aside className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/45 p-4 flex flex-col gap-3 min-w-0" aria-labelledby="ld-org-day-title">
      <h3 id="ld-org-day-title" className="text-sm font-semibold text-slate-900 dark:text-slate-50 first-letter:uppercase">
        {formatLongDate(day)}
      </h3>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {dayShifts.length > 0 ? (
          dayShifts.map((sh) => (
            <span key={sh.id} className={`rounded px-1.5 py-0.5 font-semibold ${softClass(sh.color)}`}>
              {sh.name}
              {sh.startTime ? ` ${sh.startTime}${sh.endTime ? `–${sh.endTime}` : ''}` : ''}
            </span>
          ))
        ) : dayPostShift ? (
          <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium bg-indigo-50 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200">
            <Moon className="w-3 h-3" aria-hidden="true" /> Pós-plantão ({dayPostShift.name})
          </span>
        ) : (
          <span className="text-slate-600 dark:text-slate-300">Sem plantão</span>
        )}
        <button type="button" onClick={onToggleShift} className="ml-auto text-blue-700 dark:text-blue-300 hover:underline whitespace-nowrap">
          {primaryActive ? 'Desmarcar plantão' : 'Marcar plantão'}
        </button>
      </div>

      {(dayExams.length > 0 || dayReviews.length > 0) && (
        <div className="space-y-1.5">
          {dayExams.map((ex) => (
            <div key={ex.id} className="flex items-center gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 px-2.5 py-1.5 text-xs">
              <GraduationCap className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-amber-950 dark:text-amber-100 truncate">{ex.title}</p>
                {(ex.time || ex.location) && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-200/80 truncate tabular-nums">
                    {[ex.time, ex.location].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>
          ))}
          {dayReviews.length > 0 && (
            <div className="flex items-center gap-2 rounded-lg bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 px-2.5 py-1.5 text-xs text-teal-900 dark:text-teal-100">
              <RotateCcw className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {dayReviews.length} {dayReviews.length === 1 ? 'revisão espaçada agendada' : 'revisões espaçadas agendadas'}
              </span>
            </div>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onAdd(text.trim(), time, columnId);
          setText('');
          setTime('');
        }}
        className="space-y-2"
      >
        <div className="flex gap-2">
          <label htmlFor="ld-org-day-add" className="sr-only">
            Adicionar item neste dia
          </label>
          <input id="ld-org-day-add" value={text} onChange={(e) => setText(e.target.value)} placeholder="Adicionar neste dia…" className={`${fieldClass} min-w-0 flex-1`} />
          <button type="submit" disabled={!text.trim()} aria-label="Adicionar" className="h-9 w-9 shrink-0 rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center disabled:opacity-40">
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <div className="flex gap-2">
          <label className="flex-1 min-w-0">
            <span className="block text-[11px] text-slate-600 dark:text-slate-300 mb-0.5">Horário (opcional)</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${fieldClass} w-full tabular-nums`} />
          </label>
          <label className="flex-1 min-w-0">
            <span className="block text-[11px] text-slate-600 dark:text-slate-300 mb-0.5">Lista no quadro “{board.name}”</span>
            <select value={columnId} onChange={(e) => setCol(e.target.value)} className={`${fieldClass} w-full`}>
              {columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      </form>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">Nada marcado para este dia.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="space-y-1">
              <div className="flex items-start gap-2">
                <input type="checkbox" checked={c.done} onChange={() => onToggleDone(c)} aria-label={`Marcar “${c.title}” como ${c.done ? 'não feito' : 'feito'}`} className="mt-1 accent-blue-600" />
                <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 text-left rounded-md px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <span className={`block text-sm break-words ${c.done ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {c.important && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-amber-500 fill-amber-500" aria-label="Data importante" />}
                    {c.time && <span className="font-semibold tabular-nums">{c.time} </span>}
                    {c.title}
                  </span>
                  <span className="flex flex-wrap items-center gap-1 mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <span>{listName(c)}</span>
                    {c.repeat !== 'none' && <span>· {REPEAT_LABEL[c.repeat]}</span>}
                    {c.labelIds.map((id) => {
                      const l = labels.get(id);
                      return l ? (
                        <span key={id} className={`px-1.5 rounded ${labelClass(l.color)}`}>
                          {l.name}
                        </span>
                      ) : null;
                    })}
                  </span>
                </button>
              </div>
              {c.checklist.length > 0 && (
                <ul className="ml-6 space-y-0.5">
                  {c.checklist.map((item) => (
                    <li key={item.id} className="flex items-start gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={item.done}
                        aria-label={item.text}
                        onChange={() =>
                          onToggleDone({
                            ...c,
                            done: !c.done,
                            checklist: c.checklist.map((it) => (it.id === item.id ? { ...it, done: !it.done } : it)),
                          })
                        }
                        className="mt-0.5 w-3.5 h-3.5 shrink-0 rounded accent-blue-600 cursor-pointer"
                      />
                      <span className={`leading-snug break-words ${item.done ? 'line-through text-slate-400 dark:text-slate-500' : 'text-slate-700 dark:text-slate-200'}`}>
                        {item.text}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {upcoming.length > 0 && (
        <div className="mt-auto pt-3 border-t border-slate-200 dark:border-slate-800">
          <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Provas e datas importantes (30 dias)</h4>
          <ul className="space-y-1">
            {upcoming.map((entry) => (
              <li key={entry.kind + entry.id + entry.day}>
                <button type="button" onClick={() => onPickDay(entry.day)} className="w-full flex items-center gap-2 text-left text-sm rounded px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                  {entry.kind === 'exam' ? (
                    <GraduationCap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" aria-hidden="true" />
                  )}
                  <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">{formatShortDate(entry.day).slice(0, 5)}</span>
                  <span className="truncate text-slate-800 dark:text-slate-100">{entry.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
