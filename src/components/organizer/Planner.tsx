import { useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Circle, ListFilter, MoreHorizontal, Plus } from 'lucide-react';
import {
  MONTHS,
  WEEKDAY_SHORT,
  activeBoard,
  addDays,
  cardsByDay,
  fromIsoDate,
  isShiftDay,
  monthGrid,
  newCard,
  sortedColumns,
  upsertCard,
  weekDays,
  type OrgCard,
  type OrgData,
} from '../../utils/organizer';
import { COVER_CLASS, DND_CARD, MenuItem, Popover, SOFT_CLASS, fieldClass, hasType, type Update } from './shared';

export type PlannerView = 'agenda' | 'day' | 'week' | 'month';

interface Props {
  data: OrgData;
  visible: (c: OrgCard) => boolean;
  today: string;
  update: Update;
  onOpenCard: (id: string) => void;
}

const WEEKDAY_ABBR = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

function dayTitle(day: string, today: string): { strong: string; rest: string } {
  const d = fromIsoDate(day);
  const rest = `${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()}`;
  if (day === today) return { strong: 'Hoje', rest: `${WEEKDAY_ABBR[d.getDay()]} ${rest}` };
  if (day === addDays(today, 1)) return { strong: 'Amanhã', rest: `${WEEKDAY_ABBR[d.getDay()]} ${rest}` };
  if (day === addDays(today, -1)) return { strong: 'Ontem', rest: `${WEEKDAY_ABBR[d.getDay()]} ${rest}` };
  return { strong: WEEKDAY_ABBR[d.getDay()], rest: `${rest}${d.getFullYear() !== fromIsoDate(today).getFullYear() ? ` de ${d.getFullYear()}` : ''}` };
}

export function Planner({ data, visible, today, update, onOpenCard }: Props) {
  const [view, setView] = useState<PlannerView>('agenda');
  const [cursor, setCursor] = useState(today);
  const [span, setSpan] = useState(21);
  const [popover, setPopover] = useState<'date' | 'view' | 'more' | null>(null);
  const [pickerMonth, setPickerMonth] = useState(today.slice(0, 7));
  const [showShifts, setShowShifts] = useState(true);
  const [showDone, setShowDone] = useState(true);

  const days = useMemo(() => {
    if (view === 'day') return [cursor];
    if (view === 'week') return weekDays(cursor);
    if (view === 'month') return [];
    return Array.from({ length: span }, (_, i) => addDays(cursor, i));
  }, [cursor, span, view]);

  const range = useMemo(() => {
    if (view === 'month') {
      const g = monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth());
      return { from: g[0], to: g[41] };
    }
    return { from: days[0], to: days[days.length - 1] };
  }, [cursor, days, view]);

  const cards = useMemo(() => data.cards.filter((c) => !c.archived && visible(c) && (showDone || !c.done)), [data.cards, showDone, visible]);
  const byDay = useMemo(() => cardsByDay(cards, range.from, range.to), [cards, range]);
  const listName = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of data.boards) for (const c of b.columns) m.set(`${b.id}/${c.id}`, `${b.name} · ${c.title}`);
    return m;
  }, [data.boards]);

  const step = (dir: -1 | 1) => {
    if (view === 'month') {
      const d = fromIsoDate(cursor);
      d.setMonth(d.getMonth() + dir, 1);
      setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
    } else setCursor(addDays(cursor, (view === 'agenda' ? 7 : view === 'week' ? 7 : 1) * dir));
  };

  // Adding on a day creates the card on the board, already on that day.
  const addOn = (day: string, title: string) => {
    const board = activeBoard(data);
    const col = sortedColumns(board)[0];
    update((d) => upsertCard(d, newCard(board.id, col.id, { title, date: day })));
  };
  const dropOn = (e: React.DragEvent, day: string) => {
    const id = e.dataTransfer.getData(DND_CARD);
    if (!id) return;
    e.preventDefault();
    update((d) => {
      const card = d.cards.find((c) => c.id === id);
      if (!card) return d;
      const span2 = card.date && card.endDate ? Math.round((fromIsoDate(card.endDate).getTime() - fromIsoDate(card.date).getTime()) / 86400000) : 0;
      // Cards from the inbox go to the board when they get a day.
      let next = card;
      if (card.columnId === 'inbox') {
        const board = activeBoard(d);
        next = { ...card, boardId: board.id, columnId: sortedColumns(board)[0].id };
      }
      return upsertCard(d, { ...next, date: day, endDate: span2 ? addDays(day, span2) : undefined });
    });
  };

  const monthLabel = `${MONTHS[fromIsoDate(cursor).getMonth()].slice(0, 3).toLowerCase()}.`;

  return (
    <div className="h-full flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm min-w-0">
      <div className="relative flex items-center gap-1 p-2 border-b border-slate-200 dark:border-slate-800">
        <button type="button" onClick={() => setPopover(popover === 'date' ? null : 'date')} aria-expanded={popover === 'date'} className="inline-flex items-center gap-1 h-8 px-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium" aria-label="Selecionar data">
          <CalendarDays className="w-4 h-4" aria-hidden="true" /> {monthLabel} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => step(-1)} aria-label="Anterior" className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button type="button" onClick={() => setCursor(today)} className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
          Hoje
        </button>
        <button type="button" onClick={() => step(1)} aria-label="Próximo" className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800">
          <ChevronRight className="w-4 h-4" />
        </button>
        <span className="flex-1" />
        <button type="button" onClick={() => setPopover(popover === 'view' ? null : 'view')} aria-label="Alterar visualização" aria-expanded={popover === 'view'} className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center gap-0.5 hover:bg-slate-100 dark:hover:bg-slate-800">
          <ListFilter className="w-4 h-4" aria-hidden="true" />
          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setPopover(popover === 'more' ? null : 'more')} aria-label="Mais opções do planejador" aria-expanded={popover === 'more'} className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800">
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {popover === 'date' && (
          <Popover title="Selecionar data" onClose={() => setPopover(null)} className="left-2 top-11">
            <MiniMonth
              month={pickerMonth}
              onMonth={setPickerMonth}
              today={today}
              selected={cursor}
              marks={(d) => isShiftDay(data.shifts, d)}
              onPick={(d) => {
                setCursor(d);
                setPopover(null);
              }}
            />
          </Popover>
        )}
        {popover === 'view' && (
          <Popover title="Alterar visualização" onClose={() => setPopover(null)} className="right-2 top-11">
            {(
              [
                ['day', 'Dia'],
                ['week', 'Semana'],
                ['month', 'Mês'],
                ['agenda', 'Agenda'],
              ] as const
            ).map(([v, label]) => (
              <MenuItem key={v} onClick={() => { setView(v); setPopover(null); }}>
                <span className="flex-1">{label}</span>
                {view === v && <span aria-label="selecionado">✓</span>}
              </MenuItem>
            ))}
          </Popover>
        )}
        {popover === 'more' && (
          <Popover title="Planejador" onClose={() => setPopover(null)} className="right-2 top-11">
            <label className="flex items-center gap-2 px-2 py-2 text-sm">
              <input type="checkbox" checked={showShifts} onChange={(e) => setShowShifts(e.target.checked)} className="accent-blue-600" /> Mostrar plantões
            </label>
            <label className="flex items-center gap-2 px-2 py-2 text-sm">
              <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="accent-blue-600" /> Mostrar cartões concluídos
            </label>
          </Popover>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {view === 'month' ? (
          <div className="p-3">
            <p className="text-sm font-semibold mb-2">
              {MONTHS[fromIsoDate(cursor).getMonth()]} de {fromIsoDate(cursor).getFullYear()}
            </p>
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAY_SHORT.map((w) => (
                <span key={w} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400" aria-hidden="true">
                  {w}
                </span>
              ))}
              {monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth()).map((d) => {
                const items = byDay.get(d) ?? [];
                const shift = showShifts && isShiftDay(data.shifts, d);
                const inMonth = fromIsoDate(d).getMonth() === fromIsoDate(cursor).getMonth();
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setCursor(d);
                      setView('day');
                    }}
                    onDragOver={(e) => hasType(e, DND_CARD) && e.preventDefault()}
                    onDrop={(e) => dropOn(e, d)}
                    aria-label={`${d.split('-').reverse().join('/')}${shift ? `, ${data.shifts.name}` : ''}${items.length ? `, ${items.length} itens` : ''}`}
                    className={`relative h-12 rounded-md text-xs border ${d === today ? 'border-blue-500 font-bold' : 'border-transparent'} ${shift ? SOFT_CLASS[data.shifts.color] : inMonth ? 'hover:bg-slate-100 dark:hover:bg-slate-800' : 'text-slate-400'}`}
                  >
                    {fromIsoDate(d).getDate()}
                    {items.length > 0 && <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[10px] font-semibold text-blue-700 dark:text-blue-300">{items.length}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            {days.map((day) => {
              const t = dayTitle(day, today);
              const items = byDay.get(day) ?? [];
              const shift = showShifts && isShiftDay(data.shifts, day);
              return (
                <DaySection
                  key={day}
                  day={day}
                  title={t}
                  items={items}
                  isToday={day === today}
                  shift={shift ? data.shifts : null}
                  listName={listName}
                  onOpen={onOpenCard}
                  onToggle={(c) => update((d) => upsertCard(d, { ...c, done: !c.done }))}
                  onAdd={(title) => addOn(day, title)}
                  onDrop={(e) => dropOn(e, day)}
                />
              );
            })}
            {view === 'agenda' && (
              <button type="button" onClick={() => setSpan(span + 14)} className="w-full py-3 text-sm text-blue-700 dark:text-blue-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                Mostrar mais dias
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DaySection({
  day,
  title,
  items,
  isToday,
  shift,
  listName,
  onOpen,
  onToggle,
  onAdd,
  onDrop,
}: {
  day: string;
  title: { strong: string; rest: string };
  items: OrgCard[];
  isToday: boolean;
  shift: OrgData['shifts'] | null;
  listName: Map<string, string>;
  onOpen: (id: string) => void;
  onToggle: (c: OrgCard) => void;
  onAdd: (title: string) => void;
  onDrop: (e: React.DragEvent) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [over, setOver] = useState(false);
  const id = `ld-plan-${day}`;
  return (
    <section
      aria-labelledby={id}
      data-day={day}
      onDragOver={(e) => {
        if (!hasType(e, DND_CARD)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        onDrop(e);
      }}
      className={`group px-3 py-3 border-b border-slate-100 dark:border-slate-800 ${over ? 'bg-blue-50 dark:bg-blue-950/40' : ''}`}
    >
      <div className="flex items-center gap-2">
        <h3 id={id} className="text-sm">
          <span className={`font-semibold ${isToday ? 'text-blue-700 dark:text-blue-300' : 'text-slate-900 dark:text-slate-100'}`}>{title.strong}</span>{' '}
          <span className="text-slate-600 dark:text-slate-300">{title.rest}</span>
        </h3>
        {shift && (
          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${SOFT_CLASS[shift.color]}`}>
            {shift.name}
            {shift.startTime ? ` ${shift.startTime}${shift.endTime ? `–${shift.endTime}` : ''}` : ''}
          </span>
        )}
        <button
          type="button"
          onClick={() => setAdding(true)}
          aria-label={`Adicionar em ${title.strong} ${title.rest}`}
          className="ml-auto p-1 rounded text-slate-500 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
      {items.length === 0 && !adding && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{isToday ? 'Nada planejado para hoje' : 'Nada planejado'}</p>}
      {items.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {items.map((c) => (
            <li
              key={c.id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DND_CARD, c.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              className="flex items-start gap-1.5 rounded-lg px-1.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {c.cover && <span className={`mt-1 w-1 self-stretch rounded ${COVER_CLASS[c.cover]}`} aria-hidden="true" />}
              <button type="button" onClick={() => onToggle(c)} aria-pressed={c.done} aria-label={c.done ? `Marcar “${c.title}” como não concluído` : `Marcar “${c.title}” como concluído`} className={`mt-0.5 shrink-0 ${c.done ? 'text-emerald-600' : 'text-slate-400 hover:text-slate-600'}`}>
                {c.done ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
              </button>
              <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 text-left">
                <span className={`block text-sm ${c.done ? 'line-through text-slate-500' : 'text-slate-900 dark:text-slate-100'}`}>
                  {c.time && <span className="font-semibold">{c.time} </span>}
                  {c.title}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">{listName.get(`${c.boardId}/${c.columnId}`) ?? 'Caixa de entrada'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onAdd(text.trim());
            setText('');
          }}
          className="mt-2 flex gap-2"
        >
          <label htmlFor={`${id}-add`} className="sr-only">
            Novo item em {title.strong} {title.rest}
          </label>
          <input id={`${id}-add`} autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAdding(false)} onBlur={() => !text && setAdding(false)} placeholder="O que vai fazer?" className={`${fieldClass} min-w-0 flex-1`} />
          <button type="submit" className="h-9 px-3 rounded-lg bg-blue-600 text-white text-sm font-medium">
            Adicionar
          </button>
        </form>
      )}
    </section>
  );
}

export function MiniMonth({
  month,
  onMonth,
  today,
  selected,
  marks,
  onPick,
}: {
  month: string;
  onMonth: (m: string) => void;
  today: string;
  selected: string;
  marks?: (d: string) => boolean;
  onPick: (d: string) => void;
}) {
  const [y, m] = month.split('-').map(Number);
  const shift = (dir: number) => {
    const d = new Date(y, m - 1 + dir, 1);
    onMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => shift(-1)} aria-label="Mês anterior" className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-sm font-semibold">
          {MONTHS[m - 1].toLowerCase()} de {y}
        </span>
        <button type="button" onClick={() => shift(1)} aria-label="Próximo mês" className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {WEEKDAY_ABBR.map((w) => (
          <span key={w} className="text-slate-500 dark:text-slate-400" aria-hidden="true">
            {w}
          </span>
        ))}
        {monthGrid(y, m - 1).map((d) => {
          const inMonth = fromIsoDate(d).getMonth() === m - 1;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-label={d.split('-').reverse().join('/')}
              aria-pressed={d === selected}
              className={`h-8 rounded-md ${d === selected ? 'bg-blue-600 text-white' : d === today ? 'ring-1 ring-blue-500' : marks?.(d) ? 'bg-violet-100 dark:bg-violet-500/25' : ''} ${inMonth ? '' : 'text-slate-400'} hover:bg-slate-100 dark:hover:bg-slate-800`}
            >
              {fromIsoDate(d).getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
