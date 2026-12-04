import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Plus,
  Repeat,
  Search,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';
import {
  folderPermission,
  loadOrganizerFolder,
  organizerFolderSupported,
  organizerLastModified,
  pickOrganizerFolder,
  readOrganizer,
  saveOrganizerFolder,
  writeOrganizer,
} from '../services/organizerStore';
import {
  LABEL_COLORS,
  MONTHS,
  REPEAT_LABEL,
  WEEKDAY_SHORT,
  addDays,
  cardsByDay,
  cardsInColumn,
  formatLongDate,
  formatShortDate,
  fromIsoDate,
  monthGrid,
  moveCard,
  newCard,
  newId,
  removeCard,
  sortedColumns,
  toIsoDate,
  upsertCard,
  weekDays,
  type LabelColor,
  type OrgCard,
  type OrgData,
  type RepeatRule,
} from '../utils/organizer';

type Notify = (t: { type: 'success' | 'error' | 'warning' | 'info'; title: string; description?: string }) => void;
type CalView = 'month' | 'week' | 'year';

const LABEL_CLASS: Record<LabelColor, string> = {
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200',
  green: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200',
  violet: 'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-500/20 dark:text-pink-200',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-200',
  slate: 'bg-slate-200 text-slate-800 dark:bg-slate-600/40 dark:text-slate-200',
};
const LABEL_DOT: Record<LabelColor, string> = {
  blue: 'bg-blue-500',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  violet: 'bg-violet-500',
  pink: 'bg-pink-500',
  teal: 'bg-teal-500',
  slate: 'bg-slate-400',
};
const COLOR_NAME: Record<LabelColor, string> = {
  blue: 'Azul',
  green: 'Verde',
  amber: 'Amarelo',
  red: 'Vermelho',
  violet: 'Roxo',
  pink: 'Rosa',
  teal: 'Verde-água',
  slate: 'Cinza',
};

const DRAG_TYPE = 'application/x-localdrive-org-card';

export function OrganizerView({ onNotify }: { onNotify: Notify }) {
  const supported = organizerFolderSupported();
  const [folder, setFolder] = useState<ExtendedFileSystemDirectoryHandle | null>(null);
  const [phase, setPhase] = useState<'loading' | 'no-folder' | 'needs-permission' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [data, setData] = useState<OrgData | null>(null);
  const [saveState, setSaveState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; at?: number; msg?: string }>({ kind: 'idle' });
  const dirty = useRef(false);
  const lastWrite = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const dataRef = useRef<OrgData | null>(null);
  dataRef.current = data;

  // ---- calendar state
  const today = toIsoDate(new Date());
  const [calView, setCalView] = useState<CalView>('month');
  const [cursor, setCursor] = useState(today);
  const [selectedDay, setSelectedDay] = useState<string>(today);
  const [onlySelectedDay, setOnlySelectedDay] = useState(false);
  const [query, setQuery] = useState('');
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; isNew: boolean } | null>(null);

  // ---------------------------------------------------------------- folder
  const openFolder = useCallback(async (handle: ExtendedFileSystemDirectoryHandle) => {
    setPhase('loading');
    try {
      const res = await readOrganizer(handle);
      setFolder(handle);
      setData(res.data);
      lastWrite.current = res.lastModified;
      dirty.current = false;
      setSaveState({ kind: 'saved', at: Date.now() });
      setPhase('ready');
      if (res.created) onNotify({ type: 'success', title: 'Organizador criado', description: `Salvo em "${handle.name}".` });
      if (res.restoredFromBackup) {
        onNotify({ type: 'warning', title: 'Arquivo do organizador estava danificado', description: `Restaurado da cópia ${res.restoredFromBackup}. A versão danificada foi guardada na pasta.` });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ler a pasta.');
      setPhase('error');
    }
  }, [onNotify]);

  useEffect(() => {
    if (!supported) {
      setPhase('no-folder');
      return;
    }
    void (async () => {
      const saved = await loadOrganizerFolder();
      if (!saved) {
        setPhase('no-folder');
        return;
      }
      setFolder(saved);
      const perm = await folderPermission(saved);
      if (perm === 'granted') await openFolder(saved);
      else setPhase('needs-permission');
    })();
  }, [openFolder, supported]);

  const chooseFolder = async () => {
    try {
      const handle = await pickOrganizerFolder();
      if ((await folderPermission(handle, true)) !== 'granted') {
        onNotify({ type: 'error', title: 'Sem permissão para gravar nessa pasta' });
        return;
      }
      await flushSave();
      await saveOrganizerFolder(handle);
      await openFolder(handle);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      onNotify({ type: 'error', title: 'Não foi possível usar essa pasta', description: err instanceof Error ? err.message : undefined });
    }
  };

  const grantAccess = async () => {
    if (!folder) return;
    if ((await folderPermission(folder, true)) === 'granted') await openFolder(folder);
  };

  // ---------------------------------------------------------------- saving
  const doSave = useCallback(async () => {
    const dir = folder;
    const current = dataRef.current;
    if (!dir || !current || !dirty.current) return;
    dirty.current = false;
    setSaveState({ kind: 'saving' });
    try {
      lastWrite.current = await writeOrganizer(dir, current);
      setSaveState({ kind: 'saved', at: Date.now() });
    } catch (err) {
      dirty.current = true;
      setSaveState({ kind: 'error', msg: err instanceof Error ? err.message : 'Erro ao salvar' });
    }
  }, [folder]);

  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    await doSave();
  }, [doSave]);

  const update = useCallback(
    (fn: (d: OrgData) => OrgData) => {
      setData((d) => {
        if (!d) return d;
        const next = fn(d);
        dataRef.current = next;
        return next;
      });
      dirty.current = true;
      setSaveState({ kind: 'saving' });
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        void doSave();
      }, 600);
    },
    [doSave]
  );

  // Save before leaving the tab / closing the app.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushSave();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void flushSave();
    };
  }, [flushSave]);

  // Changes made elsewhere (another PC with the same folder, cloud sync): reload on focus.
  useEffect(() => {
    if (phase !== 'ready' || !folder) return;
    const onFocus = async () => {
      if (dirty.current) return;
      const mod = await organizerLastModified(folder);
      if (mod && mod > lastWrite.current + 1000) {
        try {
          const res = await readOrganizer(folder);
          setData(res.data);
          lastWrite.current = res.lastModified;
          onNotify({ type: 'info', title: 'Organizador atualizado', description: 'Carregadas as mudanças feitas fora deste programa.' });
        } catch {
          // keep current
        }
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [folder, onNotify, phase]);

  // ---------------------------------------------------------------- derived
  const visibleCards = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.cards.filter(
      (c) =>
        (!labelFilter || c.labelIds.includes(labelFilter)) &&
        (!q || c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))
    );
  }, [data, labelFilter, query]);

  const range = useMemo(() => {
    const d = fromIsoDate(cursor);
    if (calView === 'month') {
      const g = monthGrid(d.getFullYear(), d.getMonth());
      return { from: g[0], to: g[41] };
    }
    if (calView === 'week') {
      const w = weekDays(cursor);
      return { from: w[0], to: w[6] };
    }
    return { from: `${d.getFullYear()}-01-01`, to: `${d.getFullYear()}-12-31` };
  }, [calView, cursor]);

  const byDay = useMemo(() => cardsByDay(visibleCards, range.from, range.to), [range, visibleCards]);
  const selectedItems = useMemo(() => cardsByDay(visibleCards, selectedDay, selectedDay).get(selectedDay) ?? [], [selectedDay, visibleCards]);
  const doneColumns = useMemo(() => new Set((data?.columns ?? []).filter((c) => c.isDone).map((c) => c.id)), [data]);
  const labelsById = useMemo(() => new Map((data?.labels ?? []).map((l) => [l.id, l])), [data]);
  const upcoming = useMemo(() => {
    const end = addDays(today, 30);
    const map = cardsByDay((data?.cards ?? []).filter((c) => c.important), today, end);
    return [...map.entries()].flatMap(([day, cards]) => cards.map((c) => ({ day, card: c }))).slice(0, 6);
  }, [data, today]);

  const moveCursor = (dir: -1 | 1) => {
    const d = fromIsoDate(cursor);
    if (calView === 'month') d.setMonth(d.getMonth() + dir, 1);
    else if (calView === 'week') d.setDate(d.getDate() + 7 * dir);
    else d.setFullYear(d.getFullYear() + dir, 0, 1);
    setCursor(toIsoDate(d));
  };

  const calTitle = (() => {
    const d = fromIsoDate(cursor);
    if (calView === 'month') return `${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;
    if (calView === 'year') return String(d.getFullYear());
    const w = weekDays(cursor);
    const a = fromIsoDate(w[0]);
    const b = fromIsoDate(w[6]);
    return a.getMonth() === b.getMonth()
      ? `${a.getDate()} a ${b.getDate()} de ${MONTHS[a.getMonth()].toLowerCase()} de ${a.getFullYear()}`
      : `${a.getDate()} de ${MONTHS[a.getMonth()].toLowerCase()} a ${b.getDate()} de ${MONTHS[b.getMonth()].toLowerCase()}`;
  })();

  // ---------------------------------------------------------------- actions
  const addCardOn = (day: string | undefined, title: string, columnId?: string) => {
    if (!data || !title.trim()) return;
    const col = columnId ?? sortedColumns(data)[0].id;
    update((d) => upsertCard(d, newCard(col, { title: title.trim(), ...(day ? { date: day } : {}) })));
  };

  const dropOnDay = (e: React.DragEvent, day: string) => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (!id) return;
    e.preventDefault();
    update((d) => {
      const card = d.cards.find((c) => c.id === id);
      if (!card) return d;
      const span = card.date && card.endDate ? Math.round((fromIsoDate(card.endDate).getTime() - fromIsoDate(card.date).getTime()) / 86400000) : 0;
      return upsertCard(d, { ...card, date: day, ...(span ? { endDate: addDays(day, span) } : { endDate: undefined }) });
    });
    setSelectedDay(day);
  };

  const toggleDone = (card: OrgCard) => {
    if (!data) return;
    const doneCol = sortedColumns(data).find((c) => c.isDone);
    if (!doneCol) return;
    const target = doneColumns.has(card.columnId) ? sortedColumns(data).find((c) => !c.isDone)?.id ?? card.columnId : doneCol.id;
    update((d) => moveCard(d, card.id, target, cardsInColumn(d, target).length));
  };

  // ---------------------------------------------------------------- screens
  if (!supported) {
    return (
      <Centered>
        <CalendarDays className="w-10 h-10 text-slate-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Organizador indisponível neste navegador</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md">
          O organizador grava direto numa pasta do seu HD. Use o aplicativo instalado, o Chrome ou o Edge no computador.
        </p>
      </Centered>
    );
  }
  if (phase === 'loading') {
    return (
      <Centered>
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Carregando organizador" />
      </Centered>
    );
  }
  if (phase === 'no-folder' || phase === 'error' || phase === 'needs-permission') {
    return (
      <Centered>
        <CalendarDays className="w-10 h-10 text-blue-600" aria-hidden="true" />
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-50">Organizador</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md">
          Calendário e quadro de tarefas salvos numa pasta só para isso. Escolha a pasta uma vez; da próxima vez o organizador abre direto dela.
        </p>
        {phase === 'error' && <p role="alert" className="text-sm text-red-600 dark:text-red-400 max-w-md">{error}</p>}
        {phase === 'needs-permission' && folder ? (
          <>
            <button type="button" onClick={() => void grantAccess()} className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
              Permitir acesso a “{folder.name}”
            </button>
            <button type="button" onClick={() => void chooseFolder()} className="text-sm text-blue-700 dark:text-blue-300 underline">
              Usar outra pasta
            </button>
          </>
        ) : (
          <button type="button" onClick={() => void chooseFolder()} className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
            <FolderOpen className="w-4 h-4" aria-hidden="true" /> Escolher pasta do organizador
          </button>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
          Dentro dela ficam organizador.json, calendario.ics (para importar no Google Agenda ou Outlook) e uma pasta backups com uma cópia por dia.
        </p>
      </Centered>
    );
  }
  if (!data || !folder) return null;

  const columns = sortedColumns(data);
  const editingCard = editing ? data.cards.find((c) => c.id === editing.id) ?? null : null;

  return (
    <div className="flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden bg-slate-50 dark:bg-slate-950">
      <div className="max-w-[1500px] mx-auto px-4 sm:px-6 py-4 space-y-4 min-w-0">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-50 mr-2">Organizador</h1>
          <button
            type="button"
            onClick={() => void chooseFolder()}
            title="Trocar a pasta do organizador"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" /> {folder.name}
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400" role="status" aria-live="polite">
            {saveState.kind === 'saving'
              ? 'Salvando…'
              : saveState.kind === 'error'
                ? `Não salvou: ${saveState.msg}`
                : saveState.at
                  ? `Salvo às ${new Date(saveState.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                  : ''}
          </span>
          {saveState.kind === 'error' && (
            <button type="button" onClick={() => void flushSave()} className="text-xs text-blue-700 dark:text-blue-300 underline">
              Tentar de novo
            </button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">Buscar no organizador</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar cartões"
                className="h-8 w-44 sm:w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-2 text-sm"
              />
            </label>
            <label className="sr-only" htmlFor="ld-org-label-filter">Filtrar por etiqueta</label>
            <select
              id="ld-org-label-filter"
              value={labelFilter ?? ''}
              onChange={(e) => setLabelFilter(e.target.value || null)}
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-sm"
            >
              <option value="">Todas as etiquetas</option>
              {data.labels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Calendar + day panel */}
        <section aria-labelledby="ld-org-cal-title" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <button type="button" onClick={() => moveCursor(-1)} aria-label="Anterior" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => moveCursor(1)} aria-label="Próximo" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <ChevronRight className="w-4 h-4" />
              </button>
              <h2 id="ld-org-cal-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
                {calTitle}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setCursor(today);
                  setSelectedDay(today);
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
                    aria-pressed={calView === v}
                    onClick={() => setCalView(v)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium ${calView === v ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {calView === 'year' ? (
              <YearView
                year={fromIsoDate(cursor).getFullYear()}
                byDay={byDay}
                today={today}
                selectedDay={selectedDay}
                onPick={(day) => {
                  setSelectedDay(day);
                  setCursor(day);
                  setCalView('month');
                }}
              />
            ) : (
              <div className="min-w-0">
                <div className="grid grid-cols-7 gap-px" aria-hidden="true">
                  {WEEKDAY_SHORT.map((w) => (
                    <div key={w} className="px-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-center sm:text-left">
                      {w}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-px rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800">
                  {(calView === 'month' ? monthGrid(fromIsoDate(cursor).getFullYear(), fromIsoDate(cursor).getMonth()) : weekDays(cursor)).map((day) => {
                    const items = byDay.get(day) ?? [];
                    const inMonth = calView === 'week' || fromIsoDate(day).getMonth() === fromIsoDate(cursor).getMonth();
                    const isToday = day === today;
                    const isSel = day === selectedDay;
                    const max = calView === 'week' ? 12 : 3;
                    return (
                      <div
                        key={day}
                        data-day={day}
                        onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
                        onDrop={(e) => dropOnDay(e, day)}
                        className={`relative bg-white dark:bg-slate-900 ${calView === 'week' ? 'min-h-[220px]' : 'min-h-[64px] sm:min-h-[96px]'} ${isSel ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedDay(day)}
                          onDoubleClick={() => {
                            setSelectedDay(day);
                            const c = newCard(columns[0].id, { title: '', date: day });
                            update((d) => upsertCard(d, { ...c, title: 'Novo cartão' }));
                            setEditing({ id: c.id, isNew: true });
                          }}
                          aria-label={`${formatLongDate(day)}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                          aria-pressed={isSel}
                          aria-current={isToday ? 'date' : undefined}
                          className="absolute inset-0 w-full h-full"
                        />
                        <div className="relative pointer-events-none p-1 sm:p-1.5">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-medium ${
                              isToday ? 'bg-blue-600 text-white' : inMonth ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {calView === 'week' ? `${fromIsoDate(day).getDate()}` : fromIsoDate(day).getDate()}
                          </span>
                          {/* Phone: dots. Larger screens: titles. */}
                          <div className="mt-0.5 flex flex-wrap gap-0.5 sm:hidden" aria-hidden="true">
                            {items.slice(0, 4).map((c) => (
                              <span key={c.id} className={`w-1.5 h-1.5 rounded-full ${c.important ? 'bg-amber-500' : labelsById.get(c.labelIds[0] ?? '') ? LABEL_DOT[labelsById.get(c.labelIds[0])!.color] : 'bg-blue-500'}`} />
                            ))}
                          </div>
                          <ul className="hidden sm:block mt-0.5 space-y-0.5">
                            {items.slice(0, max).map((c) => {
                              const label = labelsById.get(c.labelIds[0] ?? '');
                              // A repeating item marked done is done up to today, not in the future.
                              const done = doneColumns.has(c.columnId) && (c.repeat === 'none' || day <= today);
                              return (
                                <li key={c.id}>
                                  <button
                                    type="button"
                                    draggable
                                    onDragStart={(e) => {
                                      e.dataTransfer.setData(DRAG_TYPE, c.id);
                                      e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedDay(day);
                                      setEditing({ id: c.id, isNew: false });
                                    }}
                                    className={`pointer-events-auto w-full text-left truncate rounded px-1 py-0.5 text-[11px] leading-tight ${
                                      done
                                        ? 'bg-slate-100 text-slate-600 line-through dark:bg-slate-800 dark:text-slate-300'
                                        : c.important
                                          ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100'
                                          : label
                                            ? LABEL_CLASS[label.color]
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
                            {items.length > max && <li className="text-[11px] text-slate-500 dark:text-slate-400 px-1">+{items.length - max} mais</li>}
                          </ul>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Clique num dia para ver e adicionar itens; clique duas vezes para criar um cartão nele. Arraste cartões do quadro para um dia para dar uma data.
                </p>
              </div>
            )}
          </div>

          <DayPanel
            day={selectedDay}
            items={selectedItems}
            labelsById={labelsById}
            doneColumns={doneColumns}
            upcoming={upcoming}
            onOpen={(id) => setEditing({ id, isNew: false })}
            onToggleDone={toggleDone}
            onAdd={(title) => addCardOn(selectedDay, title)}
            onPickDay={(day) => {
              setSelectedDay(day);
              setCursor(day);
            }}
          />
        </section>

        {/* Board */}
        {/* contain-paint: keeps the wide board from widening the whole page on phones */}
        <section aria-labelledby="ld-org-board-title" className="min-w-0 [contain:paint]">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h2 id="ld-org-board-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Quadro
            </h2>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={onlySelectedDay} onChange={(e) => setOnlySelectedDay(e.target.checked)} className="accent-blue-600" />
              Só os cartões de {formatShortDate(selectedDay)}
            </label>
          </div>
          <Board
            data={data}
            visibleCards={onlySelectedDay ? selectedItems : visibleCards}
            labelsById={labelsById}
            doneColumns={doneColumns}
            today={today}
            update={update}
            onOpen={(id) => setEditing({ id, isNew: false })}
          />
        </section>
      </div>

      {editingCard && (
        <CardEditor
          key={editingCard.id}
          card={editingCard}
          data={data}
          isNew={Boolean(editing?.isNew)}
          update={update}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center gap-3 p-6 text-slate-900 dark:text-slate-100">{children}</div>;
}

// ============================================================================
function YearView({
  year,
  byDay,
  today,
  selectedDay,
  onPick,
}: {
  year: number;
  byDay: Map<string, OrgCard[]>;
  today: string;
  selectedDay: string;
  onPick: (day: string) => void;
}) {
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {MONTHS.map((name, m) => {
        const grid = monthGrid(year, m);
        return (
          <div key={name}>
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">{name}</h3>
            <div className="grid grid-cols-7 gap-0.5 text-center" role="group" aria-label={`${name} de ${year}`}>
              {WEEKDAY_SHORT.map((w) => (
                <span key={w} className="text-[9px] text-slate-500 dark:text-slate-400" aria-hidden="true">
                  {w[0]}
                </span>
              ))}
              {grid.map((day) => {
                const inMonth = fromIsoDate(day).getMonth() === m;
                if (!inMonth) return <span key={day} aria-hidden="true" />;
                const items = byDay.get(day) ?? [];
                const important = items.some((c) => c.important);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={day === selectedDay}
                    aria-current={day === today ? 'date' : undefined}
                    onClick={() => onPick(day)}
                    aria-label={`${formatLongDate(day)}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'itens'}` : ''}`}
                    className={`relative h-6 rounded text-[11px] ${day === today ? 'bg-blue-600 text-white' : day === selectedDay ? 'ring-1 ring-blue-500' : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'}`}
                  >
                    {fromIsoDate(day).getDate()}
                    {items.length > 0 && <span className={`absolute left-1/2 -translate-x-1/2 bottom-0.5 w-1 h-1 rounded-full ${important ? 'bg-amber-500' : day === today ? 'bg-white' : 'bg-blue-500'}`} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
function DayPanel({
  day,
  items,
  labelsById,
  doneColumns,
  upcoming,
  onOpen,
  onToggleDone,
  onAdd,
  onPickDay,
}: {
  day: string;
  items: OrgCard[];
  labelsById: Map<string, { name: string; color: LabelColor }>;
  doneColumns: Set<string>;
  upcoming: Array<{ day: string; card: OrgCard }>;
  onOpen: (id: string) => void;
  onToggleDone: (c: OrgCard) => void;
  onAdd: (title: string) => void;
  onPickDay: (day: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <aside className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3 min-w-0" aria-labelledby="ld-org-day-title">
      <h2 id="ld-org-day-title" className="text-sm font-semibold text-slate-900 dark:text-slate-50 first-letter:uppercase">
        {formatLongDate(day)}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAdd(text);
          setText('');
        }}
        className="flex gap-2"
      >
        <label htmlFor="ld-org-day-add" className="sr-only">
          Adicionar item neste dia
        </label>
        <input
          id="ld-org-day-add"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Adicionar neste dia…"
          className="min-w-0 flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-sm"
        />
        <button type="submit" disabled={!text.trim()} aria-label="Adicionar" className="h-9 w-9 shrink-0 rounded-lg bg-blue-600 text-white flex items-center justify-center disabled:opacity-40">
          <Plus className="w-4 h-4" />
        </button>
      </form>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Nada marcado para este dia.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((c) => {
            const done = doneColumns.has(c.columnId);
            return (
              <li key={c.id} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={done}
                  onChange={() => onToggleDone(c)}
                  aria-label={`Marcar “${c.title}” como ${done ? 'não feito' : 'feito'}`}
                  className="mt-1 accent-blue-600"
                />
                <button type="button" onClick={() => onOpen(c.id)} className="min-w-0 flex-1 text-left rounded-md px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <span className={`block text-sm ${done ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                    {c.important && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-amber-500 fill-amber-500" aria-label="Data importante" />}
                    {c.time && <span className="font-semibold">{c.time} </span>}
                    {c.title}
                  </span>
                  <span className="flex flex-wrap gap-1 mt-0.5">
                    {c.repeat !== 'none' && <span className="text-[11px] text-slate-500 dark:text-slate-400">{REPEAT_LABEL[c.repeat]}</span>}
                    {c.labelIds.map((id) => {
                      const l = labelsById.get(id);
                      return l ? <span key={id} className={`text-[10px] px-1.5 rounded ${LABEL_CLASS[l.color]}`}>{l.name}</span> : null;
                    })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {upcoming.length > 0 && (
        <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Datas importantes (próximos 30 dias)</h3>
          <ul className="space-y-1">
            {upcoming.map(({ day: d, card }) => (
              <li key={card.id + d}>
                <button type="button" onClick={() => onPickDay(d)} className="w-full flex items-center gap-2 text-left text-sm rounded px-1 -mx-1 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500 shrink-0" aria-hidden="true" />
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{formatShortDate(d).slice(0, 5)}</span>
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

// ============================================================================
function Board({
  data,
  visibleCards,
  labelsById,
  doneColumns,
  today,
  update,
  onOpen,
}: {
  data: OrgData;
  visibleCards: OrgCard[];
  labelsById: Map<string, { name: string; color: LabelColor }>;
  doneColumns: Set<string>;
  today: string;
  update: (fn: (d: OrgData) => OrgData) => void;
  onOpen: (id: string) => void;
}) {
  const visible = new Set(visibleCards.map((c) => c.id));
  const [dropAt, setDropAt] = useState<{ col: string; index: number } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [newCol, setNewCol] = useState('');

  const onDrop = (e: React.DragEvent, col: string, index: number) => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    setDropAt(null);
    if (!id) return;
    e.preventDefault();
    update((d) => moveCard(d, id, col, index));
  };

  return (
    <div className="flex gap-3 overflow-x-auto pb-3 snap-x max-w-full">
      {sortedColumns(data).map((col) => {
        const cards = cardsInColumn(data, col.id).filter((c) => visible.has(c.id));
        return (
          <section
            key={col.id}
            aria-label={`Coluna ${col.title}, ${cards.length} ${cards.length === 1 ? 'cartão' : 'cartões'}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
              e.preventDefault();
              if (!dropAt || dropAt.col !== col.id) setDropAt({ col: col.id, index: cards.length });
            }}
            onDragLeave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropAt(null);
            }}
            onDrop={(e) => onDrop(e, col.id, dropAt?.col === col.id ? dropAt.index : cards.length)}
            className={`snap-start shrink-0 w-[272px] rounded-xl border bg-slate-100/80 dark:bg-slate-900 p-2 flex flex-col max-h-[70vh] ${dropAt?.col === col.id ? 'border-blue-400' : 'border-slate-200 dark:border-slate-800'}`}
          >
            <div className="flex items-center gap-1.5 px-1 pb-2">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">{col.title}</h3>
              {col.isDone && <Check className="w-3.5 h-3.5 text-emerald-600" aria-label="Coluna de concluídos" />}
              <span className="text-xs text-slate-500 dark:text-slate-400">{cards.length}</span>
              <div className="ml-auto relative">
                <button type="button" onClick={() => setMenuFor(menuFor === col.id ? null : col.id)} aria-label={`Opções da coluna ${col.title}`} aria-expanded={menuFor === col.id} className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800">
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {menuFor === col.id && (
                  <div className="absolute right-0 top-7 z-20 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1 text-sm" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      onClick={() => {
                        setMenuFor(null);
                        const name = window.prompt('Nome da coluna', col.title);
                        if (name?.trim()) update((d) => ({ ...d, updatedAt: Date.now(), columns: d.columns.map((c) => (c.id === col.id ? { ...c, title: name.trim() } : c)) }));
                      }}
                    >
                      Renomear
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      onClick={() => {
                        setMenuFor(null);
                        update((d) => ({ ...d, updatedAt: Date.now(), columns: d.columns.map((c) => (c.id === col.id ? { ...c, isDone: !c.isDone } : c)) }));
                      }}
                    >
                      {col.isDone ? 'Não é coluna de concluídos' : 'Marcar como coluna de concluídos'}
                    </button>
                    {(['left', 'right'] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        role="menuitem"
                        className="w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                        onClick={() => {
                          setMenuFor(null);
                          update((d) => {
                            const cols = sortedColumns(d);
                            const i = cols.findIndex((c) => c.id === col.id);
                            const j = dir === 'left' ? i - 1 : i + 1;
                            if (j < 0 || j >= cols.length) return d;
                            [cols[i], cols[j]] = [cols[j], cols[i]];
                            return { ...d, updatedAt: Date.now(), columns: cols.map((c, k) => ({ ...c, order: k })) };
                          });
                        }}
                      >
                        Mover para a {dir === 'left' ? 'esquerda' : 'direita'}
                      </button>
                    ))}
                    {data.columns.length > 1 && (
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full text-left px-3 py-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        onClick={() => {
                          setMenuFor(null);
                          const count = cardsInColumn(data, col.id).length;
                          if (count && !window.confirm(`Excluir a coluna “${col.title}”? Os ${count} cartões vão para a primeira coluna.`)) return;
                          update((d) => {
                            const rest = sortedColumns(d).filter((c) => c.id !== col.id);
                            const to = rest[0].id;
                            let next: OrgData = { ...d, columns: rest.map((c, k) => ({ ...c, order: k })) };
                            for (const card of cardsInColumn(d, col.id)) next = moveCard(next, card.id, to, cardsInColumn(next, to).length);
                            return next;
                          });
                        }}
                      >
                        Excluir coluna
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <ul className="flex-1 min-h-[24px] overflow-y-auto space-y-2 px-0.5">
              {cards.map((c, i) => (
                <li
                  key={c.id}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const index = e.clientY < r.top + r.height / 2 ? i : i + 1;
                    if (dropAt?.col !== col.id || dropAt.index !== index) setDropAt({ col: col.id, index });
                  }}
                >
                  {dropAt?.col === col.id && dropAt.index === i && <div className="h-1 rounded bg-blue-500 mb-2" aria-hidden="true" />}
                  <CardTile card={c} labelsById={labelsById} done={doneColumns.has(c.columnId)} today={today} onOpen={() => onOpen(c.id)} />
                </li>
              ))}
              {dropAt?.col === col.id && dropAt.index === cards.length && cards.length > 0 && <li className="h-1 rounded bg-blue-500" aria-hidden="true" />}
            </ul>
            <AddCard onAdd={(title) => update((d) => upsertCard(d, newCard(col.id, { title })))} />
          </section>
        );
      })}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!newCol.trim()) return;
          update((d) => ({ ...d, updatedAt: Date.now(), columns: [...d.columns, { id: newId(), title: newCol.trim(), order: d.columns.length }] }));
          setNewCol('');
        }}
        className="snap-start shrink-0 w-[272px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-2 h-fit flex gap-2"
      >
        <label htmlFor="ld-org-new-col" className="sr-only">
          Nome da nova coluna
        </label>
        <input id="ld-org-new-col" value={newCol} onChange={(e) => setNewCol(e.target.value)} placeholder="Nova coluna" className="min-w-0 flex-1 h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-sm" />
        <button type="submit" disabled={!newCol.trim()} aria-label="Criar coluna" className="h-8 w-8 rounded-md bg-blue-600 text-white flex items-center justify-center disabled:opacity-40">
          <Plus className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}

function CardTile({ card, labelsById, done, today, onOpen }: { card: OrgCard; labelsById: Map<string, { name: string; color: LabelColor }>; done: boolean; today: string; onOpen: () => void }) {
  const checked = card.checklist.filter((i) => i.done).length;
  const overdue = !done && card.date && card.repeat === 'none' && (card.endDate ?? card.date) < today;
  const isToday = card.date === today;
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, card.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={onOpen}
      className="w-full text-left rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-2.5 shadow-sm hover:border-blue-400 focus-visible:outline-2 focus-visible:outline-blue-500 cursor-grab active:cursor-grabbing"
    >
      {card.labelIds.length > 0 && (
        <span className="flex flex-wrap gap-1 mb-1.5">
          {card.labelIds.map((id) => {
            const l = labelsById.get(id);
            return l ? (
              <span key={id} className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${LABEL_CLASS[l.color]}`}>
                {l.name}
              </span>
            ) : null;
          })}
        </span>
      )}
      <span className={`block text-sm ${done ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
        {card.important && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-amber-500 fill-amber-500" aria-label="Data importante" />}
        {card.title}
      </span>
      {(card.date || card.description || card.checklist.length > 0) && (
        <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {card.date && (
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                done ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200' : overdue ? 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200' : isToday ? 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100' : ''
              }`}
            >
              <Clock className="w-3 h-3" aria-hidden="true" />
              {formatShortDate(card.date).slice(0, 5)}
              {card.time ? ` ${card.time}` : ''}
              {overdue ? ' · atrasado' : ''}
            </span>
          )}
          {card.repeat !== 'none' && <Repeat className="w-3 h-3" aria-label={REPEAT_LABEL[card.repeat]} />}
          {card.description && <AlignLeft className="w-3 h-3" aria-label="Tem descrição" />}
          {card.checklist.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <CheckSquare className="w-3 h-3" aria-hidden="true" />
              {checked}/{card.checklist.length}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function AddCard({ onAdd }: { onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
        <Plus className="w-4 h-4" aria-hidden="true" /> Adicionar cartão
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onAdd(text.trim());
        setText('');
      }}
      className="mt-2 space-y-1.5"
    >
      <label className="sr-only" htmlFor="ld-org-add-card">
        Título do cartão
      </label>
      <textarea
        id="ld-org-add-card"
        autoFocus
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }
          if (e.key === 'Escape') setOpen(false);
        }}
        placeholder="O que precisa ser feito?"
        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2 text-sm"
      />
      <div className="flex gap-2">
        <button type="submit" className="h-8 px-3 rounded-md bg-blue-600 text-white text-sm font-medium">
          Adicionar
        </button>
        <button type="button" onClick={() => setOpen(false)} aria-label="Cancelar" className="h-8 w-8 rounded-md hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center">
          <X className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}

// ============================================================================
function CardEditor({
  card,
  data,
  isNew,
  update,
  onClose,
}: {
  card: OrgCard;
  data: OrgData;
  isNew: boolean;
  update: (fn: (d: OrgData) => OrgData) => void;
  onClose: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [item, setItem] = useState('');
  const [newLabel, setNewLabel] = useState<{ name: string; color: LabelColor }>({ name: '', color: 'violet' });
  const titleRef = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<OrgCard>) => update((d) => upsertCard(d, { ...card, ...p }));

  useEffect(() => {
    if (isNew) titleRef.current?.select();
    else titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isNew, onClose]);

  const field = 'h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-sm text-slate-900 dark:text-slate-100';
  const lbl = 'block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1';

  return (
    <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-0 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby="ld-org-card-title" className="relative w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4">
        <div className="flex items-start gap-2">
          <label htmlFor="ld-org-card-title" className="sr-only">
            Título
          </label>
          <input
            id="ld-org-card-title"
            ref={titleRef}
            value={card.title}
            onChange={(e) => patch({ title: e.target.value })}
            className="min-w-0 flex-1 text-lg font-semibold bg-transparent rounded-md px-1 py-0.5 text-slate-900 dark:text-slate-50 focus:outline-2 focus:outline-blue-500"
          />
          <button
            type="button"
            onClick={() => patch({ important: !card.important })}
            aria-pressed={card.important}
            title="Data importante"
            className={`shrink-0 p-2 rounded-lg ${card.important ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'}`}
          >
            <Star className={`w-5 h-5 ${card.important ? 'fill-amber-500' : ''}`} aria-label="Data importante" />
          </button>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="ld-org-col" className={lbl}>Coluna</label>
            <select
              id="ld-org-col"
              value={card.columnId}
              onChange={(e) => update((d) => moveCard(d, card.id, e.target.value, cardsInColumn(d, e.target.value).length))}
              className={`${field} w-full`}
            >
              {sortedColumns(data).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ld-org-repeat" className={lbl}>Repetir</label>
            <select id="ld-org-repeat" value={card.repeat} disabled={!card.date} onChange={(e) => patch({ repeat: e.target.value as RepeatRule })} className={`${field} w-full disabled:opacity-50`}>
              {(Object.keys(REPEAT_LABEL) as RepeatRule[]).map((r) => (
                <option key={r} value={r}>
                  {REPEAT_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ld-org-date" className={lbl}>Data</label>
            <div className="flex gap-2">
              <input
                id="ld-org-date"
                type="date"
                value={card.date ?? ''}
                onChange={(e) => {
                  const v = e.target.value || undefined;
                  patch(v ? { date: v, ...(card.endDate && card.endDate < v ? { endDate: undefined } : {}) } : { date: undefined, time: undefined, endDate: undefined, repeat: 'none' });
                }}
                className={`${field} min-w-0 flex-1`}
              />
              <label htmlFor="ld-org-time" className="sr-only">Horário</label>
              <input id="ld-org-time" type="time" value={card.time ?? ''} disabled={!card.date} onChange={(e) => patch({ time: e.target.value || undefined })} className={`${field} w-28 disabled:opacity-50`} />
            </div>
          </div>
          <div>
            <label htmlFor="ld-org-end" className={lbl}>Até (opcional, para vários dias)</label>
            <input id="ld-org-end" type="date" min={card.date} value={card.endDate ?? ''} disabled={!card.date} onChange={(e) => patch({ endDate: e.target.value && e.target.value > (card.date ?? '') ? e.target.value : undefined })} className={`${field} w-full disabled:opacity-50`} />
          </div>
        </div>

        <fieldset>
          <legend className={lbl}>
            <Tag className="inline w-3.5 h-3.5 mr-1 -mt-0.5" aria-hidden="true" />
            Etiquetas
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {data.labels.map((l) => {
              const on = card.labelIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => patch({ labelIds: on ? card.labelIds.filter((x) => x !== l.id) : [...card.labelIds, l.id] })}
                  className={`text-xs font-medium px-2 py-1 rounded-md ${LABEL_CLASS[l.color]} ${on ? 'ring-2 ring-offset-1 ring-blue-500 dark:ring-offset-slate-900' : 'opacity-70 hover:opacity-100'}`}
                >
                  {on && <Check className="inline w-3 h-3 mr-0.5" aria-hidden="true" />}
                  {l.name}
                </button>
              );
            })}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newLabel.name.trim()) return;
              const id = newId();
              update((d) => upsertCard({ ...d, labels: [...d.labels, { id, name: newLabel.name.trim(), color: newLabel.color }] }, { ...card, labelIds: [...card.labelIds, id] }));
              setNewLabel({ name: '', color: newLabel.color });
            }}
            className="mt-2 flex flex-wrap gap-2"
          >
            <label htmlFor="ld-org-new-label" className="sr-only">Nova etiqueta</label>
            <input id="ld-org-new-label" value={newLabel.name} onChange={(e) => setNewLabel({ ...newLabel, name: e.target.value })} placeholder="Nova etiqueta" className={`${field} w-40`} />
            <label htmlFor="ld-org-new-label-color" className="sr-only">Cor da etiqueta</label>
            <select id="ld-org-new-label-color" value={newLabel.color} onChange={(e) => setNewLabel({ ...newLabel, color: e.target.value as LabelColor })} className={field}>
              {LABEL_COLORS.map((c) => (
                <option key={c} value={c}>
                  {COLOR_NAME[c]}
                </option>
              ))}
            </select>
            <button type="submit" disabled={!newLabel.name.trim()} className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm disabled:opacity-40">
              Criar
            </button>
          </form>
        </fieldset>

        <div>
          <label htmlFor="ld-org-desc" className={lbl}>Descrição</label>
          <textarea
            id="ld-org-desc"
            rows={4}
            value={card.description}
            onChange={(e) => patch({ description: e.target.value })}
            placeholder="Detalhes, links, endereço…"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-sm text-slate-900 dark:text-slate-100"
          />
        </div>

        <div>
          <p className={lbl}>
            <CheckSquare className="inline w-3.5 h-3.5 mr-1 -mt-0.5" aria-hidden="true" />
            Checklist {card.checklist.length > 0 && `(${card.checklist.filter((i) => i.done).length}/${card.checklist.length})`}
          </p>
          <ul className="space-y-1">
            {card.checklist.map((it) => (
              <li key={it.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={it.done}
                  aria-label={it.text}
                  onChange={() => patch({ checklist: card.checklist.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)) })}
                  className="accent-blue-600"
                />
                <span className={`flex-1 text-sm ${it.done ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-100'}`}>{it.text}</span>
                <button type="button" onClick={() => patch({ checklist: card.checklist.filter((x) => x.id !== it.id) })} aria-label={`Remover ${it.text}`} className="p-1 text-slate-400 hover:text-red-600">
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!item.trim()) return;
              patch({ checklist: [...card.checklist, { id: newId(), text: item.trim(), done: false }] });
              setItem('');
            }}
            className="mt-1.5 flex gap-2"
          >
            <label htmlFor="ld-org-check" className="sr-only">Novo item da checklist</label>
            <input id="ld-org-check" value={item} onChange={(e) => setItem(e.target.value)} placeholder="Adicionar item" className={`${field} min-w-0 flex-1`} />
            <button type="submit" disabled={!item.trim()} className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm disabled:opacity-40">
              Adicionar
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {confirmDelete ? (
            <>
              <span className="text-sm text-slate-700 dark:text-slate-200">Excluir este cartão?</span>
              <button
                type="button"
                onClick={() => {
                  update((d) => removeCard(d, card.id));
                  onClose();
                }}
                className="h-9 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium"
              >
                Excluir
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="h-9 px-3 rounded-lg text-sm">
                Cancelar
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40">
              <Trash2 className="w-4 h-4" aria-hidden="true" /> Excluir
            </button>
          )}
          <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">As alterações são salvas automaticamente.</span>
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
