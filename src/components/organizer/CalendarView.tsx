import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Star, Trash2 } from 'lucide-react';
import {
  MONTHS,
  REMINDER_OPTIONS,
  WEEKDAY_SHORT,
  activeBoard,
  addDays,
  addSwap,
  formatShortDate,
  removeSwap,
  shiftHours,
  shiftSummary,
  shiftsCsv,
  cardsByDay,
  formatLongDate,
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
  type ShiftSchedule,
} from '../../utils/organizer';
import { ColorSelect, coverClass, DND_CARD, fieldClass, hasType, labelClass, softClass, type Update } from './shared';

type Mode = 'month' | 'week' | 'year';

interface Props {
  data: OrgData;
  visible: (c: OrgCard) => boolean;
  labels: Map<string, OrgLabel>;
  today: string;
  update: Update;
  onOpenCard: (id: string) => void;
}

export function CalendarView({ data, visible, labels, today, update, onOpenCard }: Props) {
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
      <div className="rounded-xl bg-white/95 dark:bg-slate-900/95 shadow-md p-3 sm:p-4 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div role="tablist" aria-label="Calendário" className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                ['calendar', 'Calendário'],
                ['shifts', 'Plantões'],
              ] as const
            ).map(([t, label]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-1 rounded-md text-sm font-medium ${tab === t ? 'bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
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
            <div className="ml-auto inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800" role="group" aria-label="Período">
              {(
                [
                  ['week', 'Semana'],
                  ['month', 'Mês'],
                  ['year', 'Ano'],
                ] as const
              ).map(([m, label]) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`px-2.5 py-1 rounded-md text-xs font-medium ${mode === m ? 'bg-white dark:bg-slate-700 shadow-sm text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'shifts' ? (
          <ShiftsPanel data={data} cursor={cursor} today={today} update={update} />
        ) : mode === 'year' ? (
          <YearGrid data={data} visible={visible} year={fromIsoDate(cursor).getFullYear()} today={today} onPick={(d) => { setCursor(d); setMode('month'); }} />
        ) : (
          <MonthGrid data={data} visible={visible} labels={labels} cursor={cursor} mode={mode} today={today} update={update} onOpenCard={onOpenCard} />
        )}
      </div>
    </div>
  );
}

function MonthGrid({ data, visible, labels, cursor, mode, today, update, onOpenCard }: Props & { cursor: string; mode: 'month' | 'week' }) {
  const days = mode === 'week' ? weekDays(cursor) : monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth());
  const cards = useMemo(() => data.cards.filter((c) => !c.archived && visible(c)), [data.cards, visible]);
  const byDay = useMemo(() => cardsByDay(cards, days[0], days[days.length - 1]), [cards, days]);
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
      <div className="grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-700">
        {days.map((day) => {
          const items = byDay.get(day) ?? [];
          const inMonth = mode === 'week' || fromIsoDate(day).getMonth() === fromIsoDate(cursor).getMonth();
          const shift = isShiftDay(data.shifts, day);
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
              className={`group relative bg-white dark:bg-slate-900 ${mode === 'week' ? 'min-h-[260px]' : 'min-h-[72px] sm:min-h-[104px]'} p-1 sm:p-1.5`}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setAdding(day);
                    setText('');
                  }}
                  aria-label={`${formatLongDate(day)}${shift ? `, ${data.shifts.name}` : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}. Adicionar item`}
                  aria-current={day === today ? 'date' : undefined}
                  className={`w-6 h-6 rounded-full text-xs font-medium ${day === today ? 'bg-blue-600 text-white' : inMonth ? 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800' : 'text-slate-400'}`}
                >
                  {fromIsoDate(day).getDate()}
                </button>
                {shift && <span className={`hidden sm:inline text-[10px] font-semibold px-1 rounded truncate ${softClass(data.shifts.color)}`}>{data.shifts.name}</span>}
                {shift && <span className={`sm:hidden w-2 h-2 rounded-full ${coverClass(data.shifts.color)}`} aria-hidden="true" />}
              </div>
              <ul className="mt-0.5 space-y-0.5">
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
                          c.done ? 'bg-slate-100 text-slate-600 line-through dark:bg-slate-800 dark:text-slate-300' : c.cover ? labelClass(c.cover) : label ? labelClass(label.color) : 'bg-blue-600 text-white'
                        }`}
                      >
                        {c.important && <Star className="inline w-2.5 h-2.5 mr-0.5 -mt-px fill-current" aria-hidden="true" />}
                        {c.time && <span className="font-semibold">{c.time} </span>}
                        {c.title}
                      </button>
                    </li>
                  );
                })}
                {items.length > max && <li className="text-[11px] text-slate-500 dark:text-slate-400 px-1">+{items.length - max} mais</li>}
              </ul>
              {adding === day && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addOn(day);
                  }}
                  className="absolute left-0 right-0 top-8 z-20 p-1 bg-white dark:bg-slate-900 shadow-lg rounded-md border border-slate-200 dark:border-slate-700 min-w-[180px]"
                >
                  <label htmlFor={`ld-cal-add-${day}`} className="sr-only">
                    Novo item em {formatLongDate(day)}
                  </label>
                  <input id={`ld-cal-add-${day}`} autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAdding(null)} onBlur={() => !text && setAdding(null)} placeholder="Novo cartão neste dia" className={`${fieldClass} w-full h-8 text-xs`} />
                </form>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Clique no número do dia para criar um cartão nele (ele entra na primeira lista do quadro). Arraste cartões para trocar o dia.</p>
    </>
  );
}

function YearGrid({ data, visible, year, today, onPick }: { data: OrgData; visible: (c: OrgCard) => boolean; year: number; today: string; onPick: (d: string) => void }) {
  const byDay = useMemo(() => cardsByDay(data.cards.filter((c) => !c.archived && visible(c)), `${year}-01-01`, `${year}-12-31`), [data.cards, visible, year]);
  const shifts = useMemo(() => shiftDaysInRange(data.shifts, `${year}-01-01`, `${year}-12-31`), [data.shifts, year]);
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
              const shift = shifts.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onPick(d)}
                  aria-label={`${formatLongDate(d)}${shift ? `, ${data.shifts.name}` : ''}${n ? `, ${n} itens` : ''}`}
                  className={`relative h-6 rounded text-[11px] ${d === today ? 'bg-blue-600 text-white' : shift ? softClass(data.shifts.color) : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                >
                  {fromIsoDate(d).getDate()}
                  {n > 0 && <span className="absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1 h-1 rounded-full bg-blue-500" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

const WEEKDAY_LETTER = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WEEKDAY_FULL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const PRESETS: Array<{ label: string; weeks: number[][] }> = [
  { label: 'Seg/Qua/Sex e Ter/Qui (alternando)', weeks: [[1, 3, 5], [2, 4]] },
  { label: 'Seg a Sex', weeks: [[1, 2, 3, 4, 5]] },
  { label: 'Fim de semana sim, outro não', weeks: [[0, 6], []] },
];

function ShiftsPanel({ data, cursor, today, update }: { data: OrgData; cursor: string; today: string; update: Update }) {
  const s = data.shifts;
  const set = (p: Partial<ShiftSchedule>) => update((d) => ({ ...d, updatedAt: Date.now(), shifts: { ...d.shifts, ...p } }));
  const grid = monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth());
  const month = fromIsoDate(cursor).getMonth();
  const inMonth = grid.filter((d) => fromIsoDate(d).getMonth() === month && isShiftDay(s, d)).length;
  const year = fromIsoDate(cursor).getFullYear();
  const monthFrom = toIsoDate(new Date(year, month, 1));
  const monthTo = toIsoDate(new Date(year, month + 1, 0));
  const sum = shiftSummary(s, monthFrom, monthTo);
  const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const [swap, setSwap] = useState({ gave: '', took: '', with: '', note: '' });
  const [rateText, setRateText] = useState(() => (s.rate ? s.rate.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''));
  const download = (from: string, to: string, name: string) => {
    const url = URL.createObjectURL(new Blob([shiftsCsv(s, from, to)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const cycleWeekOf = (iso: string) => {
    const a = fromIsoDate(addDays(iso, -fromIsoDate(iso).getDay())).getTime();
    const b = fromIsoDate(addDays(s.cycleStart, -fromIsoDate(s.cycleStart).getDay())).getTime();
    const n = Math.floor(Math.round((a - b) / 86400000) / 7);
    return ((n % s.weeks.length) + s.weeks.length) % s.weeks.length;
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <p className="text-sm text-slate-700 dark:text-slate-200 mb-2">
          {inMonth} {inMonth === 1 ? 'plantão' : 'plantões'} em {MONTHS[month].toLowerCase()}. Clique num dia para marcar ou desmarcar (trocas e folgas).
        </p>
        <div className="grid grid-cols-7 gap-1" aria-hidden="true">
          {WEEKDAY_SHORT.map((w) => (
            <div key={w} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {grid.map((d) => {
            const on = isShiftDay(s, d);
            const isExtra = s.extra.includes(d);
            const isSkip = s.skip.includes(d);
            const swapGave = s.swaps.find((w) => w.gave === d);
            const swapTook = s.swaps.find((w) => w.took === d);
            const other = fromIsoDate(d).getMonth() !== month;
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={`${formatLongDate(d)}: ${on ? s.name : 'sem plantão'}${isExtra ? ' (marcado à mão)' : ''}${isSkip ? ' (folga)' : ''}${swapGave ? ` (trocado com ${swapGave.with})` : ''}${swapTook ? ` (troca com ${swapTook.with})` : ''}`}
                onClick={() => update((x) => ({ ...x, updatedAt: Date.now(), shifts: toggleShiftDay(x.shifts, d) }))}
                className={`relative h-14 rounded-lg border text-sm font-medium ${on ? `${coverClass(s.color)} text-white border-transparent` : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'} ${other ? 'opacity-50' : ''} ${d === today ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-slate-900' : ''}`}
              >
                {fromIsoDate(d).getDate()}
                {isSkip && <span className="absolute bottom-0.5 left-0 right-0 text-[9px] text-slate-500 dark:text-slate-400">folga</span>}
                {isExtra && !swapTook && <span className="absolute bottom-0.5 left-0 right-0 text-[9px]">extra</span>}
                {(swapGave || swapTook) && <span className={`absolute bottom-0.5 left-0 right-0 text-[9px] ${swapGave ? 'text-slate-500 dark:text-slate-400' : ''}`}>troca</span>}
                {on && s.weeks.length > 1 && !isExtra && <span className="absolute top-0.5 right-1 text-[9px] font-semibold">S{cycleWeekOf(d) + 1}</span>}
              </button>
            );
          })}
        </div>

        <section aria-label={`Resumo de ${MONTHS[month].toLowerCase()}`} className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
          <div className="grid grid-cols-2 gap-3 text-center">
            <div>
              <p className="text-lg font-bold whitespace-nowrap">{sum.count}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">{sum.count === 1 ? 'plantão' : 'plantões'}</p>
            </div>
            <div>
              <p className="text-lg font-bold whitespace-nowrap">{sum.hours ? `${sum.hours.toLocaleString('pt-BR')} h` : '—'}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">{sum.hours ? 'horas' : 'defina início e fim'}</p>
            </div>
            <div>
              <p className="text-lg font-bold whitespace-nowrap">{s.rate ? brl(sum.total) : '—'}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">{s.rate ? 'a receber' : 'defina o valor'}</p>
            </div>
            <div>
              <p className="text-lg font-bold whitespace-nowrap">{sum.swapsGiven + sum.swapsTaken}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">{sum.swapsGiven + sum.swapsTaken === 1 ? 'troca' : 'trocas'}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => download(monthFrom, monthTo, `plantoes-${monthFrom.slice(0, 7)}.csv`)} className="h-8 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800">
              Exportar o mês (planilha)
            </button>
            <button type="button" onClick={() => download(`${year}-01-01`, `${year}-12-31`, `plantoes-${year}.csv`)} className="h-8 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800">
              Exportar o ano de {year}
            </button>
          </div>
        </section>
      </div>

      <div className="space-y-3 text-sm">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="accent-blue-600" />
          Usar escala que se repete
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome</span>
            <input value={s.name} onChange={(e) => set({ name: e.target.value.slice(0, 60) })} onBlur={() => !s.name.trim() && set({ name: 'Plantão' })} className={`${fieldClass} w-full`} />
          </label>
          <div className="block">
            <label htmlFor="ld-shift-color" className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Cor</label>
            <ColorSelect id="ld-shift-color" label="Cor do plantão" value={s.color} onChange={(c) => set({ color: c })} />
          </div>
          <label className="block">
            <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Início (opcional)</span>
            <input type="time" value={s.startTime ?? ''} onChange={(e) => set({ startTime: e.target.value || undefined })} className={`${fieldClass} w-full`} />
          </label>
          <label className="block">
            <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Fim (opcional)</span>
            <input type="time" value={s.endTime ?? ''} onChange={(e) => set({ endTime: e.target.value || undefined })} className={`${fieldClass} w-full`} />
          </label>
          <label className="block">
            <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Valor por plantão (R$)</span>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={rateText}
              onChange={(e) => {
                const t = e.target.value.replace(/[^\d.,]/g, '').slice(0, 14);
                setRateText(t);
                const n = parseMoney(t);
                set({ rate: n > 0 ? n : undefined });
              }}
              onBlur={() => setRateText(s.rate ? s.rate.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')}
              className={`${fieldClass} w-full`}
            />
          </label>
          <label className="block">
            <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Lembrete</span>
            <select value={s.reminder ?? ''} onChange={(e) => set({ reminder: e.target.value === '' ? undefined : Number(e.target.value) })} className={`${fieldClass} w-full`}>
              <option value="">Sem lembrete</option>
              {REMINDER_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {sum.hours > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">Cada plantão: {shiftHours(s).toLocaleString('pt-BR')} h{s.startTime && s.endTime && s.endTime <= s.startTime ? ' (vira a noite)' : ''}.</p>}

        <fieldset disabled={!s.enabled} className="space-y-2 disabled:opacity-50">
          <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Escala</legend>
          <label className="block">
            <span className="sr-only">Modelo pronto</span>
            <select
              value=""
              onChange={(e) => {
                const p = PRESETS[Number(e.target.value)];
                if (p) set({ weeks: p.weeks.map((w) => [...w]) });
              }}
              className={`${fieldClass} w-full`}
            >
              <option value="">Usar um modelo pronto…</option>
              {PRESETS.map((p, i) => (
                <option key={p.label} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {s.weeks.map((week, wi) => (
            <div key={wi} className="flex items-center gap-1.5">
              <span className="w-16 text-xs text-slate-600 dark:text-slate-300">Semana {wi + 1}</span>
              {WEEKDAY_LETTER.map((letter, day) => {
                const on = week.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    aria-label={`Semana ${wi + 1}, ${WEEKDAY_FULL[day]}`}
                    onClick={() => set({ weeks: s.weeks.map((w, i) => (i !== wi ? w : on ? w.filter((x) => x !== day) : [...w, day].sort())) })}
                    className={`w-7 h-7 rounded-full text-xs font-semibold ${on ? `${coverClass(s.color)} text-white` : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          ))}
          <div className="flex gap-2">
            {s.weeks.length < 6 && (
              <button type="button" onClick={() => set({ weeks: [...s.weeks, []] })} className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs">
                + Semana no ciclo
              </button>
            )}
            {s.weeks.length > 1 && (
              <button type="button" onClick={() => set({ weeks: s.weeks.slice(0, -1) })} className="h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs">
                − Semana
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">A semana 1 é a de</span>
              <input type="date" value={s.cycleStart} onChange={(e) => e.target.value && set({ cycleStart: e.target.value })} className={`${fieldClass} w-full`} />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Até (opcional)</span>
              <input type="date" value={s.until ?? ''} min={s.cycleStart} onChange={(e) => set({ until: e.target.value || undefined })} className={`${fieldClass} w-full`} />
            </label>
          </div>
        </fieldset>

        {(s.extra.length > 0 || s.skip.length > 0) && (
          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
            <p>
              {s.extra.length} {s.extra.length === 1 ? 'dia marcado' : 'dias marcados'} à mão · {s.skip.length} {s.skip.length === 1 ? 'folga' : 'folgas'}
            </p>
            <button type="button" onClick={() => set({ extra: [], skip: [] })} className="text-blue-700 dark:text-blue-300 underline">
              Limpar marcações manuais
            </button>
          </div>
        )}
        <section aria-labelledby="ld-swaps" className="space-y-2">
          <h3 id="ld-swaps" className="text-xs font-semibold text-slate-600 dark:text-slate-300">Trocas de plantão</h3>
          <form
            className="grid grid-cols-2 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!swap.gave && !swap.took) return;
              update((d) => ({ ...d, updatedAt: Date.now(), shifts: addSwap(d.shifts, { ...(swap.gave ? { gave: swap.gave } : {}), ...(swap.took ? { took: swap.took } : {}), with: swap.with.trim(), ...(swap.note.trim() ? { note: swap.note.trim() } : {}) }) }));
              setSwap({ gave: '', took: '', with: '', note: '' });
            }}
          >
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Passei o dia</span>
              <input type="date" value={swap.gave} onChange={(e) => setSwap({ ...swap, gave: e.target.value })} className={`${fieldClass} w-full`} />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Peguei o dia</span>
              <input type="date" value={swap.took} onChange={(e) => setSwap({ ...swap, took: e.target.value })} className={`${fieldClass} w-full`} />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Com quem</span>
              <input value={swap.with} onChange={(e) => setSwap({ ...swap, with: e.target.value.slice(0, 80) })} className={`${fieldClass} w-full`} />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Observação</span>
              <input value={swap.note} onChange={(e) => setSwap({ ...swap, note: e.target.value.slice(0, 300) })} className={`${fieldClass} w-full`} />
            </label>
            <button type="submit" disabled={!swap.gave && !swap.took} className="col-span-2 h-8 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50">
              Registrar troca
            </button>
          </form>
          {s.swaps.length > 0 && (
            <ul className="space-y-1 max-h-48 overflow-y-auto">
              {[...s.swaps].sort((a, b) => (b.gave ?? b.took ?? '').localeCompare(a.gave ?? a.took ?? '')).map((w) => (
                <li key={w.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 bg-slate-50 dark:bg-slate-800/60 text-xs">
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium">{w.with ? `Com ${w.with}` : 'Troca'}</span>
                    <span className="block text-slate-600 dark:text-slate-300">
                      {w.gave && `Passei ${formatShortDate(w.gave)}`}
                      {w.gave && w.took && ' · '}
                      {w.took && `Peguei ${formatShortDate(w.took)}`}
                    </span>
                    {w.note && <span className="block text-slate-500 dark:text-slate-400 truncate">{w.note}</span>}
                  </span>
                  <button type="button" aria-label={`Desfazer troca${w.with ? ` com ${w.with}` : ''}`} onClick={() => update((d) => ({ ...d, updatedAt: Date.now(), shifts: removeSwap(d.shifts, w.id) }))} className="p-1 rounded text-slate-500 hover:text-red-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="text-xs text-slate-500 dark:text-slate-400">Os plantões aparecem no planejador, no calendário e no arquivo calendario.ics.</p>
      </div>
    </div>
  );
}

/** "1.250,50", "1250,5", "1250.50" → 1250.5 */
export function parseMoney(t: string): number {
  const clean = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
