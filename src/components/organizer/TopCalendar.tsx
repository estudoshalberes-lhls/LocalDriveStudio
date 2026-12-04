/**
 * The calendar that sits on top of the Organizador (as in the first version),
 * wired to the boards: whatever is added on a day becomes a card in the chosen
 * list of the current board, cards dragged onto a day get that date, and
 * on-call days (plantões) show on the grid.
 */
import { useMemo, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Plus, Star } from 'lucide-react';
import {
  INBOX,
  MONTHS,
  REPEAT_LABEL,
  WEEKDAY_SHORT,
  activeBoard,
  addDays,
  cardsByDay,
  formatLongDate,
  formatShortDate,
  fromIsoDate,
  isShiftDay,
  monthGrid,
  newCard,
  shiftDaysInRange,
  sortedColumns,
  toIsoDate,
  toggleShiftDay,
  upsertCard,
  weekDays,
  type OrgCard,
  type OrgData,
  type OrgLabel,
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
  const byDay = useMemo(() => cardsByDay(cards, rangeFrom < selected ? rangeFrom : selected, rangeTo > selected ? rangeTo : selected), [cards, rangeFrom, rangeTo, selected]);
  const shifts = useMemo(() => shiftDaysInRange(data.shifts, rangeFrom, rangeTo), [data.shifts, rangeFrom, rangeTo]);
  const upcoming = useMemo(() => {
    const map = cardsByDay(cards.filter((c) => c.important), today, addDays(today, 30));
    return [...map.entries()].flatMap(([day, list]) => list.map((card) => ({ day, card }))).slice(0, 8);
  }, [cards, today]);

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

  /** Adds a card on a day, in a list of the current board (the Trello side). */
  const addOn = (day: string, title: string, time: string, columnId: string, open = false) => {
    const col = columns.find((c) => c.id === columnId) ?? columns[0];
    const card = newCard(col ? board.id : '', col ? col.id : INBOX, { title, date: day, ...(time ? { time } : {}) });
    update((d) => upsertCard(d, card));
    if (open) onOpenCard(card.id);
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

  const listName = (c: OrgCard) => (c.columnId === INBOX ? 'Caixa de entrada' : data.boards.find((b) => b.id === c.boardId)?.columns.find((col) => col.id === c.columnId)?.title ?? '');

  return (
    <section aria-labelledby="ld-org-cal-title" className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm min-w-0">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
        <CalendarDays className="w-4 h-4 text-blue-600" aria-hidden="true" />
        <h2 id="ld-org-cal-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
          {open ? title : 'Calendário'}
        </h2>
        {open && (
          <>
            <button type="button" onClick={() => move(-1)} aria-label="Anterior" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => move(1)} aria-label="Próximo" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setCursor(today);
                setSelected(today);
              }}
              className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Hoje
            </button>
            <div className="ml-auto inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800" role="group" aria-label="Visualização do calendário">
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
                  className={`px-2.5 py-1 rounded-md text-xs font-medium ${view === v ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
        <button type="button" onClick={toggleOpen} aria-expanded={open} className={`${open ? '' : 'ml-auto'} inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`}>
          {open ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
          {open ? 'Ocultar calendário' : 'Mostrar calendário'}
        </button>
      </div>

      {open && (
        <div className="grid gap-4 px-3 pb-3 sm:px-4 sm:pb-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            {view === 'year' ? (
              <YearView year={cur.getFullYear()} byDay={byDay} shifts={shifts} today={today} selected={selected} onPick={(d) => { setSelected(d); setCursor(d); setView('month'); }} />
            ) : (
              <>
                <div className="grid grid-cols-7 gap-px" aria-hidden="true">
                  {WEEKDAY_SHORT.map((w) => (
                    <div key={w} className="px-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center sm:text-left">
                      {w}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800">
                  {days.map((day) => {
                    const items = byDay.get(day) ?? [];
                    const inMonth = view === 'week' || fromIsoDate(day).getMonth() === cur.getMonth();
                    const shift = shifts.has(day);
                    const max = view === 'week' ? 12 : 3;
                    return (
                      <div
                        key={day}
                        data-day={day}
                        onDragOver={(e) => hasType(e, DND_CARD) && e.preventDefault()}
                        onDrop={(e) => dropOn(e, day)}
                        className={`relative bg-white dark:bg-slate-900 ${view === 'week' ? 'min-h-[200px]' : 'min-h-[64px] sm:min-h-[96px]'} ${day === selected ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(day)}
                          onDoubleClick={() => {
                            setSelected(day);
                            addOn(day, 'Novo cartão', '', columns[0]?.id ?? '', true);
                          }}
                          aria-label={`${formatLongDate(day)}${shift ? `, ${data.shifts.name}` : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                          aria-pressed={day === selected}
                          aria-current={day === today ? 'date' : undefined}
                          className="absolute inset-0 w-full h-full"
                        />
                        <div className="relative pointer-events-none p-1 sm:p-1.5">
                          <div className="flex items-center gap-1">
                            <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-medium ${day === today ? 'bg-blue-600 text-white' : inMonth ? 'text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}>
                              {fromIsoDate(day).getDate()}
                            </span>
                            {shift && (
                              <span className={`hidden sm:inline truncate rounded px-1 text-[10px] font-semibold ${softClass(data.shifts.color)}`}>
                                {data.shifts.name}
                                {data.shifts.startTime ? ` ${data.shifts.startTime}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-0.5 sm:hidden" aria-hidden="true">
                            {shift && <span className="w-1.5 h-1.5 rounded-full bg-violet-500" />}
                            {items.slice(0, 4).map((c) => (
                              <span key={c.id} className={`w-1.5 h-1.5 rounded-full ${c.important ? 'bg-amber-500' : 'bg-blue-500'}`} />
                            ))}
                          </div>
                          <ul className="hidden sm:block mt-0.5 space-y-0.5">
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
                                    {c.time && <span className="font-semibold">{c.time} </span>}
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
                  Clique num dia para ver e adicionar itens (viram cartões no quadro); clique duas vezes para criar e abrir um cartão. Arraste cartões do quadro para um dia para dar uma data.
                </p>
              </>
            )}
          </div>

          <DayPanel
            day={selected}
            items={byDay.get(selected) ?? []}
            isShift={isShiftDay(data.shifts, selected)}
            data={data}
            labels={labels}
            listName={listName}
            upcoming={upcoming}
            onOpen={onOpenCard}
            onToggleDone={(c) => update((d) => upsertCard(d, { ...c, done: !c.done }))}
            onToggleShift={() => update((d) => ({ ...d, updatedAt: Date.now(), shifts: toggleShiftDay(d.shifts, selected) }))}
            onAdd={(title, time, columnId) => addOn(selected, title, time, columnId)}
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

function YearView({ year, byDay, shifts, today, selected, onPick }: { year: number; byDay: Map<string, OrgCard[]>; shifts: Set<string>; today: string; selected: string; onPick: (day: string) => void }) {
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
              const shift = shifts.has(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={day === selected}
                  aria-current={day === today ? 'date' : undefined}
                  onClick={() => onPick(day)}
                  aria-label={`${formatLongDate(day)}${shift ? ', plantão' : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                  className={`relative h-6 rounded text-[11px] ${day === today ? 'bg-blue-600 text-white' : shift ? 'bg-violet-100 text-violet-900 dark:bg-violet-500/25 dark:text-violet-100' : day === selected ? 'ring-1 ring-blue-500' : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'}`}
                >
                  {fromIsoDate(day).getDate()}
                  {items.length > 0 && <span className={`absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1 h-1 rounded-full ${important ? 'bg-amber-500' : day === today ? 'bg-white' : 'bg-blue-500'}`} aria-hidden="true" />}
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
  isShift,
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
  isShift: boolean;
  data: OrgData;
  labels: Map<string, OrgLabel>;
  listName: (c: OrgCard) => string;
  upcoming: Array<{ day: string; card: OrgCard }>;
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
  const s = data.shifts;
  return (
    <aside className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-4 flex flex-col gap-3 min-w-0" aria-labelledby="ld-org-day-title">
      <h3 id="ld-org-day-title" className="text-sm font-semibold text-slate-900 dark:text-slate-50 first-letter:uppercase">
        {formatLongDate(day)}
      </h3>
      <div className="flex items-center gap-2 text-xs">
        {isShift ? (
          <span className={`rounded px-1.5 py-0.5 font-semibold ${softClass(s.color)}`}>
            {s.name}
            {s.startTime ? ` ${s.startTime}${s.endTime ? `–${s.endTime}` : ''}` : ''}
          </span>
        ) : (
          <span className="text-slate-600 dark:text-slate-300">Sem plantão</span>
        )}
        <button type="button" onClick={onToggleShift} className="ml-auto text-blue-700 dark:text-blue-300 hover:underline">
          {isShift ? 'Desmarcar plantão' : 'Marcar plantão'}
        </button>
      </div>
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
          <button type="submit" disabled={!text.trim()} aria-label="Adicionar" className="h-9 w-9 shrink-0 rounded-lg bg-blue-600 text-white flex items-center justify-center disabled:opacity-40">
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <div className="flex gap-2">
          <label className="flex-1 min-w-0">
            <span className="block text-[11px] text-slate-600 dark:text-slate-300 mb-0.5">Horário (opcional)</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${fieldClass} w-full`} />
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
        <ul className="space-y-1.5">
          {items.map((c) => (
            <li key={c.id} className="flex items-start gap-2">
              <input type="checkbox" checked={c.done} onChange={() => onToggleDone(c)} aria-label={`Marcar “${c.title}” como ${c.done ? 'não feito' : 'feito'}`} className="mt-1 accent-blue-600" />
              <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 text-left rounded-md px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                <span className={`block text-sm ${c.done ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                  {c.important && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-amber-500 fill-amber-500" aria-label="Data importante" />}
                  {c.time && <span className="font-semibold">{c.time} </span>}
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
            </li>
          ))}
        </ul>
      )}
      {upcoming.length > 0 && (
        <div className="mt-auto pt-3 border-t border-slate-200 dark:border-slate-800">
          <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Datas importantes (próximos 30 dias)</h4>
          <ul className="space-y-1">
            {upcoming.map(({ day: d, card }) => (
              <li key={card.id + d}>
                <button type="button" onClick={() => onPickDay(d)} className="w-full flex items-center gap-2 text-left text-sm rounded px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" aria-hidden="true" />
                  <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">{formatShortDate(d).slice(0, 5)}</span>
                  <span className="truncate text-slate-800 dark:text-slate-100">{card.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
