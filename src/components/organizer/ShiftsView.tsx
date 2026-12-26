import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  GraduationCap,
  MapPin,
  Moon,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  MONTHS,
  REMINDER_OPTIONS,
  SHIFT_KIND_LABEL,
  WEEKDAY_SHORT,
  addDays,
  addSwap,
  allShiftSchedules,
  computeSwapBalances,
  formatLongDate,
  formatShortDate,
  fromIsoDate,
  isOvernightShift,
  isShiftDay,
  monthGrid,
  newId,
  postShiftOnDay,
  removeSwap,
  schedulesCsv,
  setShiftSchedules,
  shiftHours,
  shiftsOnDay,
  toIsoDate,
  toggleShiftDay,
  type LabelColor,
  type OrgData,
  type ShiftKind,
  type ShiftSchedule,
} from '../../utils/organizer';
import { ColorSelect, coverClass, fieldClass, hexOf, type Notify, type Update } from './shared';

interface Props {
  data: OrgData;
  today: string;
  /** Optional external month cursor (when embedded inside CalendarView). */
  cursor?: string;
  onCursorChange?: (iso: string) => void;
  /** When true, hides the outer scroll container & month header (CalendarView supplies them). */
  embedded?: boolean;
  update: Update;
  onNotify?: Notify;
}

const WEEKDAY_LETTER = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const WEEKDAY_FULL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const PRESETS: Array<{ label: string; weeks: number[][] }> = [
  { label: '12x36 (Seg/Qua/Sex/Dom · Ter/Qui/Sáb)', weeks: [[1, 3, 5, 0], [2, 4, 6]] },
  { label: 'Seg/Qua/Sex e Ter/Qui (alternando)', weeks: [[1, 3, 5], [2, 4]] },
  { label: 'Seg a Sex', weeks: [[1, 2, 3, 4, 5]] },
  { label: 'Fim de semana sim, outro não', weeks: [[0, 6], []] },
];

const SHIFT_TEMPLATES: Array<{
  label: string;
  name: string;
  kind: ShiftKind;
  startTime?: string;
  endTime?: string;
  color: LabelColor;
  postShiftRest: boolean;
}> = [
  { label: '12h Noturno (19h–07h)', name: 'Plantão Noturno', kind: 'noturno', startTime: '19:00', endTime: '07:00', color: 'violet', postShiftRest: true },
  { label: '12h Diurno (07h–19h)', name: 'Plantão Diurno', kind: 'diurno', startTime: '07:00', endTime: '19:00', color: 'blue', postShiftRest: false },
  { label: 'Plantão 24h (07h–07h)', name: 'Plantão 24h', kind: '24h', startTime: '07:00', endTime: '07:00', color: 'red', postShiftRest: true },
  { label: 'Sobreaviso (19h–07h)', name: 'Sobreaviso', kind: 'sobreaviso', startTime: '19:00', endTime: '07:00', color: 'teal', postShiftRest: false },
  { label: 'Escala personalizada', name: 'Nova Escala', kind: 'outro', color: 'amber', postShiftRest: false },
];

const KIND_OPTIONS: ShiftKind[] = ['diurno', 'noturno', '24h', 'sobreaviso', 'outro'];

/**
 * Multi-schedule Shift Management View (strictly non-financial).
 * Supports multiple hospitals/scales, automatic post-shift rest detection,
 * exam conflict warnings, per-colleague swap balances, and CSV export.
 */
export function ShiftsView({ data, today, cursor: externalCursor, onCursorChange, embedded, update, onNotify }: Props) {
  const [internalCursor, setInternalCursor] = useState(today);
  const cursor = externalCursor ?? internalCursor;
  const setCursor = (iso: string) => {
    if (onCursorChange) onCursorChange(iso);
    else setInternalCursor(iso);
  };

  const schedules = useMemo(() => allShiftSchedules(data), [data]);
  const [selectedId, setSelectedId] = useState<string>(() => schedules[0]?.id ?? 'shift-primary');
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [swap, setSwap] = useState({ gave: '', took: '', with: '', note: '' });

  const activeSchedule = useMemo(
    () => schedules.find((s) => s.id === selectedId) ?? schedules[0],
    [schedules, selectedId]
  );

  const curDate = fromIsoDate(cursor);
  const year = curDate.getFullYear();
  const month = curDate.getMonth();
  const grid = useMemo(() => monthGrid(year, month), [year, month]);
  const monthFrom = toIsoDate(new Date(year, month, 1));
  const monthTo = toIsoDate(new Date(year, month + 1, 0));

  const examsByDay = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const exam of data.exams ?? []) {
      if (exam.status === 'concluida') continue;
      const list = map.get(exam.date) ?? [];
      list.push(exam.title);
      map.set(exam.date, list);
    }
    return map;
  }, [data.exams]);

  const monthStats = useMemo(() => {
    let totalShifts = 0;
    let totalHours = 0;
    let postShiftDays = 0;
    let totalSwaps = 0;
    let activeShifts = 0;

    const daysInMonth = grid.filter((d) => fromIsoDate(d).getMonth() === month);
    for (const d of daysInMonth) {
      const hits = shiftsOnDay(schedules, d);
      if (hits.length > 0) {
        totalShifts += hits.length;
        for (const h of hits) {
          totalHours += shiftHours(h);
          if (h.id === activeSchedule.id) activeShifts += 1;
        }
      }
      if (postShiftOnDay(schedules, d) && hits.length === 0) {
        postShiftDays += 1;
      }
    }
    for (const s of schedules) {
      totalSwaps += s.swaps.filter(
        (w) =>
          (w.gave && w.gave >= monthFrom && w.gave <= monthTo) ||
          (w.took && w.took >= monthFrom && w.took <= monthTo)
      ).length;
    }

    return {
      totalShifts,
      activeShifts,
      totalHours: Math.round(totalHours * 100) / 100,
      postShiftDays,
      totalSwaps,
    };
  }, [activeSchedule.id, grid, month, monthFrom, monthTo, schedules]);

  const swapBalances = useMemo(() => computeSwapBalances(schedules), [schedules]);

  const patchSchedule = (scheduleId: string, patch: Partial<ShiftSchedule>) => {
    update((d) => {
      const list = allShiftSchedules(d).map((item) =>
        (item.id ?? 'shift-primary') === scheduleId ? { ...item, ...patch } : item
      );
      return setShiftSchedules(d, list);
    });
  };

  const replaceSchedule = (scheduleId: string, nextItem: ShiftSchedule) => {
    update((d) => {
      const list = allShiftSchedules(d).map((item) => ((item.id ?? 'shift-primary') === scheduleId ? nextItem : item));
      return setShiftSchedules(d, list);
    });
  };

  const createScheduleFromTemplate = (tpl: (typeof SHIFT_TEMPLATES)[number]) => {
    const id = `shift-${newId()}`;
    const nextItem: ShiftSchedule = {
      id,
      enabled: false,
      name: tpl.name,
      kind: tpl.kind,
      cycleStart: today,
      weeks: [[], []],
      extra: [],
      skip: [],
      color: tpl.color,
      swaps: [],
      ...(tpl.startTime ? { startTime: tpl.startTime } : {}),
      ...(tpl.endTime ? { endTime: tpl.endTime } : {}),
      postShiftRest: tpl.postShiftRest,
    };
    update((d) => setShiftSchedules(d, [...allShiftSchedules(d), nextItem]));
    setSelectedId(id);
    setShowNewMenu(false);
    onNotify?.({ type: 'success', title: `Escala “${tpl.name}” criada`, description: 'Configure o local, horários ou clique nos dias do calendário.' });
  };

  const deleteSchedule = (scheduleId: string) => {
    if (schedules.length <= 1) return;
    const removed = schedules.find((s) => (s.id ?? 'shift-primary') === scheduleId);
    const remaining = schedules.filter((s) => (s.id ?? 'shift-primary') !== scheduleId);
    update((d) => setShiftSchedules(d, remaining));
    setSelectedId(remaining[0].id ?? 'shift-primary');
    if (removed) {
      onNotify?.({ type: 'info', title: `Escala “${removed.name}” removida` });
    }
  };

  const downloadCsv = (from: string, to: string, filename: string) => {
    const csv = schedulesCsv(schedules, from, to);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    onNotify?.({ type: 'success', title: 'Planilha exportada', description: filename });
  };

  const stepMonth = (dir: -1 | 1) => {
    const d = fromIsoDate(cursor);
    d.setMonth(d.getMonth() + dir, 1);
    setCursor(toIsoDate(d));
  };

  const cycleWeekOf = (s: ShiftSchedule, iso: string) => {
    const a = fromIsoDate(addDays(iso, -fromIsoDate(iso).getDay())).getTime();
    const b = fromIsoDate(addDays(s.cycleStart, -fromIsoDate(s.cycleStart).getDay())).getTime();
    const n = Math.floor(Math.round((a - b) / 86400000) / 7);
    return ((n % s.weeks.length) + s.weeks.length) % s.weeks.length;
  };

  const s = activeSchedule;
  const sid = s.id ?? 'shift-primary';
  const activeHours = shiftHours(s);
  const effectivePostShift = s.postShiftRest !== undefined ? s.postShiftRest : isOvernightShift(s);

  const content = (
    <div className="space-y-4">
      {/* Header (only when standalone, outside CalendarView) */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-700/70">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
              Plantões e Escalas
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              aria-label="Mês anterior"
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-50 min-w-[140px] text-center">
              {MONTHS[month]} de {year}
            </span>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              aria-label="Próximo mês"
              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCursor(today)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Hoje
            </button>
          </div>
        </div>
      )}

      {/* Multi-schedule selector strip */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0" role="tablist" aria-label="Escalas de plantão">
          {schedules.map((item) => {
            const itemId = item.id ?? 'shift-primary';
            const active = itemId === sid;
            return (
              <button
                key={itemId}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedId(itemId)}
                className={`inline-flex items-center gap-2 h-8 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                    : 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700/80'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: hexOf(item.color) }}
                  aria-hidden="true"
                />
                <span className="truncate max-w-[140px]">{item.name}</span>
                {item.location && (
                  <span className={`hidden sm:inline text-[11px] truncate max-w-[100px] ${active ? 'opacity-80' : 'text-slate-500 dark:text-slate-400'}`}>
                    · {item.location}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowNewMenu((v) => !v)}
            aria-expanded={showNewMenu}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Nova escala
          </button>
          {showNewMenu && (
            <div
              role="menu"
              aria-label="Modelos de escala"
              className="ld-glass-popover ld-animate-pop absolute right-0 top-10 z-40 w-64 rounded-xl p-1.5 shadow-xl"
            >
              <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Escolher modelo
              </p>
              {SHIFT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  role="menuitem"
                  onClick={() => createScheduleFromTemplate(tpl)}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: hexOf(tpl.color) }}
                    aria-hidden="true"
                  />
                  <span className="flex-1 truncate font-medium">{tpl.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main 2-column layout: calendar + stats on left, active schedule config + swaps on right */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_350px]">
        <div className="min-w-0 space-y-3">
          {/* Monthly KPI strip (strictly non-financial) */}
          <section
            aria-label={`Resumo de ${MONTHS[month].toLowerCase()}`}
            className="grid grid-cols-2 sm:grid-cols-4 gap-2"
          >
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 px-3 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Plantões no mês</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {monthStats.totalShifts}
              </p>
              {schedules.length > 1 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {monthStats.activeShifts} em {s.name}
                </p>
              )}
            </div>
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 px-3 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Carga horária</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {monthStats.totalHours > 0 ? `${monthStats.totalHours.toLocaleString('pt-BR')} h` : '—'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {monthStats.totalHours > 0 ? 'todas as escalas' : 'defina início e fim'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 px-3 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Pós-plantão</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {monthStats.postShiftDays}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">dias de descanso</p>
            </div>
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 px-3 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Trocas no mês</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {monthStats.totalSwaps}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {swapBalances.length > 0 ? `${swapBalances.length} ${swapBalances.length === 1 ? 'colega' : 'colegas'}` : 'sem registros'}
              </p>
            </div>
          </section>

          {/* Instruction bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span>
              Clique em um dia para marcar ou desmarcar <strong className="font-semibold text-slate-900 dark:text-slate-100">{s.name}</strong>.
            </span>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1">
                <Moon className="w-3 h-3 text-indigo-500" aria-hidden="true" /> Pós-plantão
              </span>
              <span className="inline-flex items-center gap-1">
                <GraduationCap className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-hidden="true" /> Prova
              </span>
            </div>
          </div>

          {/* Interactive Monthly Grid */}
          <div>
            <div className="grid grid-cols-7 gap-1 mb-1" aria-hidden="true">
              {WEEKDAY_SHORT.map((w) => (
                <div key={w} className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {grid.map((d) => {
                const activeOn = isShiftDay(s, d);
                const allHits = shiftsOnDay(schedules, d);
                const otherHits = allHits.filter((h) => (h.id ?? 'shift-primary') !== sid);
                const postHit = postShiftOnDay(schedules, d);
                const dayExams = examsByDay.get(d) ?? [];
                const hasExamConflict = dayExams.length > 0 && (allHits.length > 0 || Boolean(postHit));
                const isExtra = s.extra.includes(d);
                const isSkip = s.skip.includes(d);
                const swapGave = s.swaps.find((w) => w.gave === d);
                const swapTook = s.swaps.find((w) => w.took === d);
                const otherMonth = fromIsoDate(d).getMonth() !== month;

                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={activeOn}
                    aria-label={`${formatLongDate(d)}: ${
                      allHits.length ? allHits.map((h) => h.name).join(', ') : postHit ? 'pós-plantão' : 'livre'
                    }${dayExams.length ? `, prova: ${dayExams.join(', ')}` : ''}${isExtra ? ' (extra)' : ''}${isSkip ? ' (folga)' : ''}`}
                    onClick={() => replaceSchedule(sid, toggleShiftDay(s, d))}
                    className={`relative min-h-[68px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-all ${
                      activeOn
                        ? `${coverClass(s.color)} text-white border-transparent shadow-sm`
                        : postHit
                          ? 'bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-200/80 dark:border-indigo-800/60 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/50'
                          : 'bg-white/75 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                    } ${otherMonth ? 'border-dashed saturate-50' : ''} ${
                      d === today ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-slate-900' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span className={`text-xs font-semibold tabular-nums ${activeOn ? 'text-white' : 'text-slate-800 dark:text-slate-100'}`}>
                        {fromIsoDate(d).getDate()}
                      </span>
                      <span className="flex items-center gap-0.5">
                        {hasExamConflict && (
                          <AlertTriangle
                            className={`w-3 h-3 ${activeOn ? 'text-amber-200' : 'text-amber-600 dark:text-amber-400'}`}
                            aria-hidden="true"
                          />
                        )}
                        {!hasExamConflict && dayExams.length > 0 && (
                          <GraduationCap className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        )}
                        {activeOn && s.weeks.length > 1 && !isExtra && (
                          <span className="text-[9px] font-semibold opacity-90 tabular-nums">
                            S{cycleWeekOf(s, d) + 1}
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="space-y-0.5 w-full min-w-0">
                      {/* Other schedules on same day */}
                      {otherHits.length > 0 && (
                        <div className="flex flex-wrap gap-0.5">
                          {otherHits.map((oh) => (
                            <span
                              key={oh.id ?? oh.name}
                              title={`${oh.name}${oh.location ? ` (${oh.location})` : ''}`}
                              className="inline-block h-1.5 flex-1 min-w-[10px] rounded-full"
                              style={{ backgroundColor: hexOf(oh.color) }}
                            />
                          ))}
                        </div>
                      )}

                      {/* Status tags */}
                      <div className="flex items-center justify-between gap-1 text-[9px] leading-tight truncate">
                        {isSkip && (
                          <span className="text-slate-500 dark:text-slate-400 font-medium">folga</span>
                        )}
                        {isExtra && !swapTook && (
                          <span className="opacity-90 font-medium">extra</span>
                        )}
                        {(swapGave || swapTook) && (
                          <span className={swapGave && !activeOn ? 'text-slate-500 dark:text-slate-400 font-medium' : 'opacity-90 font-medium'}>
                            troca
                          </span>
                        )}
                        {!activeOn && !isSkip && !swapGave && postHit && (
                          <span className="inline-flex items-center gap-0.5 text-indigo-700 dark:text-indigo-300 font-medium truncate">
                            <Moon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            <span className="hidden sm:inline truncate">pós</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Export bar + Swap balance by colleague */}
          <div className="grid gap-3 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Exportar escalas (CSV)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Inclui todas as escalas, local, tipo, horários, horas e trocas.
              </p>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => downloadCsv(monthFrom, monthTo, `plantoes-${monthFrom.slice(0, 7)}.csv`)}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Exportar {MONTHS[month].toLowerCase()}
                </button>
                <button
                  type="button"
                  onClick={() => downloadCsv(`${year}-01-01`, `${year}-12-31`, `plantoes-${year}.csv`)}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Exportar ano {year}
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <ArrowLeftRight className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                Saldo de trocas por colega
              </div>
              {swapBalances.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Registre trocas com o nome do colega para acompanhar quem deve plantão a quem.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {swapBalances.map((b) => (
                    <li
                      key={b.person}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 dark:text-slate-100 truncate">{b.person}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Passei {b.given} · Peguei {b.taken}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                          b.net > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : b.net < 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {b.net > 0 ? `Te deve ${b.net}` : b.net < 0 ? `Você deve ${Math.abs(b.net)}` : 'Quitado'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>

        {/* Right configuration panel for the selected schedule */}
        <div className="space-y-3 text-sm rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/65 p-3.5 h-fit">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/70 dark:border-slate-700/70">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: hexOf(s.color) }}
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">{s.name}</h3>
            </div>
            {schedules.length > 1 && (
              <button
                type="button"
                onClick={() => deleteSchedule(sid)}
                aria-label={`Excluir escala ${s.name}`}
                title="Excluir esta escala"
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block col-span-2">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Nome da escala</span>
              <input
                value={s.name}
                onChange={(e) => patchSchedule(sid, { name: e.target.value.slice(0, 60) })}
                onBlur={() => !s.name.trim() && patchSchedule(sid, { name: 'Plantão' })}
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block col-span-2">
              <span className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 mb-1">
                <MapPin className="w-3 h-3" aria-hidden="true" /> Local / Hospital / Setor
              </span>
              <input
                value={s.location ?? ''}
                placeholder="Ex.: Hospital Regional · UTI"
                onChange={(e) => patchSchedule(sid, { location: e.target.value.slice(0, 80) || undefined })}
                className={`${fieldClass} w-full`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Tipo</span>
              <select
                value={s.kind ?? 'outro'}
                onChange={(e) => {
                  const kind = e.target.value as ShiftKind;
                  patchSchedule(sid, {
                    kind,
                    ...(kind === 'noturno' || kind === '24h' ? { postShiftRest: true } : {}),
                  });
                }}
                className={`${fieldClass} w-full`}
              >
                {KIND_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {SHIFT_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <div className="block">
              <label htmlFor={`ld-shift-color-${sid}`} className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                Cor
              </label>
              <ColorSelect
                id={`ld-shift-color-${sid}`}
                label="Cor da escala"
                value={s.color}
                onChange={(c) => patchSchedule(sid, { color: c })}
              />
            </div>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Início</span>
              <input
                type="time"
                value={s.startTime ?? ''}
                onChange={(e) => patchSchedule(sid, { startTime: e.target.value || undefined })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Fim</span>
              <input
                type="time"
                value={s.endTime ?? ''}
                onChange={(e) => patchSchedule(sid, { endTime: e.target.value || undefined })}
                className={`${fieldClass} w-full tabular-nums`}
              />
            </label>
            <label className="block col-span-2">
              <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Lembrete</span>
              <select
                value={s.reminder ?? ''}
                onChange={(e) =>
                  patchSchedule(sid, { reminder: e.target.value === '' ? undefined : Number(e.target.value) })
                }
                className={`${fieldClass} w-full`}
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

          {activeHours > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Duração: {activeHours.toLocaleString('pt-BR')} h
              {s.startTime && s.endTime && s.endTime <= s.startTime ? ' (vira a noite)' : ''}.
            </p>
          )}

          <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
              <input
                type="checkbox"
                checked={effectivePostShift}
                onChange={(e) => patchSchedule(sid, { postShiftRest: e.target.checked })}
                className="accent-blue-600"
              />
              Marcar dia seguinte como pós-plantão (recuperação)
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
              <input
                type="checkbox"
                checked={s.enabled}
                onChange={(e) => patchSchedule(sid, { enabled: e.target.checked })}
                className="accent-blue-600"
              />
              Usar escala cíclica que se repete
            </label>
          </div>

          <fieldset disabled={!s.enabled} className="space-y-2 disabled:opacity-50">
            <legend className="text-xs font-semibold text-slate-600 dark:text-slate-300">Ciclo semanal</legend>
            <label className="block">
              <span className="sr-only">Modelo pronto</span>
              <select
                value=""
                onChange={(e) => {
                  const p = PRESETS[Number(e.target.value)];
                  if (p) patchSchedule(sid, { weeks: p.weeks.map((w) => [...w]) });
                }}
                className={`${fieldClass} w-full`}
              >
                <option value="">Aplicar modelo pronto…</option>
                {PRESETS.map((p, i) => (
                  <option key={p.label} value={i}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {s.weeks.map((week, wi) => (
              <div key={wi} className="flex items-center gap-1.5">
                <span className="w-16 text-xs text-slate-600 dark:text-slate-300 tabular-nums">Semana {wi + 1}</span>
                {WEEKDAY_LETTER.map((letter, day) => {
                  const on = week.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      aria-label={`Semana ${wi + 1}, ${WEEKDAY_FULL[day]}`}
                      onClick={() =>
                        patchSchedule(sid, {
                          weeks: s.weeks.map((w, i) =>
                            i !== wi ? w : on ? w.filter((x) => x !== day) : [...w, day].sort()
                          ),
                        })
                      }
                      className={`w-7 h-7 rounded-full text-xs font-semibold transition-colors ${
                        on
                          ? `${coverClass(s.color)} text-white`
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {letter}
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="flex gap-2">
              {s.weeks.length < 6 && (
                <button
                  type="button"
                  onClick={() => patchSchedule(sid, { weeks: [...s.weeks, []] })}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  + Semana
                </button>
              )}
              {s.weeks.length > 1 && (
                <button
                  type="button"
                  onClick={() => patchSchedule(sid, { weeks: s.weeks.slice(0, -1) })}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  − Semana
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Semana 1 inicia em</span>
                <input
                  type="date"
                  value={s.cycleStart}
                  onChange={(e) => e.target.value && patchSchedule(sid, { cycleStart: e.target.value })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Até (opcional)</span>
                <input
                  type="date"
                  value={s.until ?? ''}
                  min={s.cycleStart}
                  onChange={(e) => patchSchedule(sid, { until: e.target.value || undefined })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
            </div>
          </fieldset>

          {(s.extra.length > 0 || s.skip.length > 0) && (
            <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
              <span className="tabular-nums">
                {s.extra.length} {s.extra.length === 1 ? 'extra' : 'extras'} · {s.skip.length}{' '}
                {s.skip.length === 1 ? 'folga' : 'folgas'}
              </span>
              <button
                type="button"
                onClick={() => patchSchedule(sid, { extra: [], skip: [] })}
                className="text-blue-700 dark:text-blue-300 hover:underline font-medium"
              >
                Limpar manuais
              </button>
            </div>
          )}

          {/* Swaps */}
          <section aria-labelledby={`ld-swaps-${sid}`} className="space-y-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
            <h4 id={`ld-swaps-${sid}`} className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Trocas nesta escala
            </h4>
            <form
              className="grid grid-cols-2 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!swap.gave && !swap.took) return;
                replaceSchedule(
                  sid,
                  addSwap(s, {
                    ...(swap.gave ? { gave: swap.gave } : {}),
                    ...(swap.took ? { took: swap.took } : {}),
                    with: swap.with.trim(),
                    ...(swap.note.trim() ? { note: swap.note.trim() } : {}),
                  })
                );
                setSwap({ gave: '', took: '', with: '', note: '' });
              }}
            >
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Passei o dia</span>
                <input
                  type="date"
                  value={swap.gave}
                  onChange={(e) => setSwap({ ...swap, gave: e.target.value })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Peguei o dia</span>
                <input
                  type="date"
                  value={swap.took}
                  onChange={(e) => setSwap({ ...swap, took: e.target.value })}
                  className={`${fieldClass} w-full tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Com quem</span>
                <input
                  value={swap.with}
                  placeholder="Nome do colega"
                  onChange={(e) => setSwap({ ...swap, with: e.target.value.slice(0, 80) })}
                  className={`${fieldClass} w-full`}
                />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1">Observação</span>
                <input
                  value={swap.note}
                  onChange={(e) => setSwap({ ...swap, note: e.target.value.slice(0, 300) })}
                  className={`${fieldClass} w-full`}
                />
              </label>
              <button
                type="submit"
                disabled={!swap.gave && !swap.took}
                className="col-span-2 h-8 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50"
              >
                Registrar troca
              </button>
            </form>
            {s.swaps.length > 0 && (
              <ul className="space-y-1.5 max-h-44 overflow-y-auto">
                {[...s.swaps]
                  .sort((a, b) => (b.gave ?? b.took ?? '').localeCompare(a.gave ?? a.took ?? ''))
                  .map((w) => (
                    <li
                      key={w.id}
                      className="flex items-start gap-2 rounded-lg px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/60 text-xs"
                    >
                      <span className="flex-1 min-w-0">
                        <span className="block font-medium text-slate-900 dark:text-slate-100">
                          {w.with ? `Com ${w.with}` : 'Troca'}
                        </span>
                        <span className="block text-slate-600 dark:text-slate-300 tabular-nums">
                          {w.gave && `Passei ${formatShortDate(w.gave)}`}
                          {w.gave && w.took && ' · '}
                          {w.took && `Peguei ${formatShortDate(w.took)}`}
                        </span>
                        {w.note && <span className="block text-slate-500 dark:text-slate-400 truncate">{w.note}</span>}
                      </span>
                      <button
                        type="button"
                        aria-label={`Desfazer troca${w.with ? ` com ${w.with}` : ''}`}
                        onClick={() => replaceSchedule(sid, removeSwap(s, w.id))}
                        className="p-1 rounded text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Todas as escalas aparecem no calendário, no cronograma de estudos, nos alertas de provas e no arquivo calendario.ics.
          </p>
        </div>
      </div>
    </div>
  );

  if (embedded) return content;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
      <div className="ld-glass-main rounded-xl shadow-md p-3.5 sm:p-5 min-w-0">{content}</div>
    </div>
  );
}
