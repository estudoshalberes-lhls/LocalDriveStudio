/**
 * Organizador on the phone: agenda of the next days, on-call days, quick add
 * and simple editing. Reads/writes the same organizador.json as the computer
 * (merging when both changed it). A password-protected organizer is opened
 * here, on the phone, which needs the https address (WebCrypto).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, Circle, Loader2, Lock, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  INBOX,
  activeBoard,
  addDays,
  allShiftDaysInRange,
  allShiftSchedules,
  applyAutomations,
  cardsByDay,
  formatLongDate,
  mergeOrganizer,
  newCard,
  parseOrganizerData,
  removeCard,
  shiftHours,
  sortedColumns,
  toIsoDate,
  upsertCard,
  type OrgCard,
  type OrgData,
} from '../utils/organizer';
import { cryptoAvailable, decryptEnvelope, encryptText, isEnvelope, type OrgLock } from '../utils/organizerCrypto';
import { remoteApi, RemoteError } from './api';

type Loaded = { data: OrgData; mtime: number; lock: OrgLock | null };

async function decode(text: string, secret: OrgLock | string | null): Promise<{ data: OrgData; lock: OrgLock | null }> {
  const raw = JSON.parse(text);
  if (!isEnvelope(raw)) return { data: parseOrganizerData(raw), lock: null };
  if (!secret) throw Object.assign(new Error('locked'), { name: 'OrganizerLockedError' });
  const { text: plain, lock } = await decryptEnvelope(raw, secret);
  return { data: parseOrganizerData(JSON.parse(plain)), lock };
}

const field = 'h-11 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-base text-slate-900 dark:text-slate-100';

export function RemoteOrganizer({ notify }: { notify: (t: string, e?: boolean) => void }) {
  const [state, setState] = useState<Loaded | null>(null);
  const [phase, setPhase] = useState<'loading' | 'locked' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const base = useRef(0);
  const lockRef = useRef<OrgLock | null>(null);

  const load = useCallback(async (secret?: string) => {
    setPhase((p) => (p === 'ready' ? p : 'loading'));
    try {
      const res = await remoteApi.organizer();
      const { data, lock } = await decode(res.text, secret ?? lockRef.current);
      lockRef.current = lock;
      base.current = data.updatedAt;
      setState({ data, mtime: res.mtime, lock });
      setPhase('ready');
      setError('');
    } catch (err) {
      const e = err as Error;
      if (e.name === 'OrganizerLockedError' || e.name === 'WrongPasswordError') {
        lockRef.current = null;
        setError(e.name === 'WrongPasswordError' ? 'Senha incorreta.' : '');
        setPhase('locked');
      } else {
        setError(e instanceof RemoteError ? e.message : 'Não foi possível abrir o organizador.');
        setPhase('error');
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === 'visible' && !saving && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load, saving]);

  const save = useCallback(
    async (fn: (d: OrgData) => OrgData) => {
      if (!state) return;
      const now = Date.now();
      let next = applyAutomations({ ...fn(state.data), updatedAt: now }, now);
      setState({ ...state, data: next });
      setSaving(true);
      try {
        const encode = async (d: OrgData) => (lockRef.current ? await encryptText(lockRef.current, JSON.stringify(d, null, 2)) : JSON.stringify(d, null, 2));
        let res = await remoteApi.saveOrganizer(await encode(next), state.mtime);
        if ('conflict' in res) {
          // Changed on the computer meanwhile: merge and try once more.
          const theirs = await decode(res.text, lockRef.current);
          next = mergeOrganizer(next, theirs.data, base.current);
          res = await remoteApi.saveOrganizer(await encode(next), res.mtime);
          if ('conflict' in res) throw new Error('O organizador está sendo alterado no computador. Tente de novo.');
        }
        base.current = next.updatedAt;
        setState({ data: next, mtime: res.mtime, lock: lockRef.current });
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Não foi possível salvar.', true);
        void load();
      } finally {
        setSaving(false);
      }
    },
    [load, notify, state]
  );

  const today = toIsoDate(new Date());
  const view = useMemo(() => {
    if (!state) return null;
    const d = state.data;
    const open = d.cards.filter((c) => !c.archived);
    const to = addDays(today, 13);
    const byDay = cardsByDay(open, today, to);
    const schedules = allShiftSchedules(d);
    const shiftMap = allShiftDaysInRange(schedules, today, to);
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
    const overdue = open.filter((c) => !c.done && c.repeat === 'none' && (c.endDate ?? c.date ?? '9999') < today);
    const undated = open.filter((c) => !c.done && !c.date);
    const month = today.slice(0, 7);
    const monthEnd = toIsoDate(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
    const monthShiftMap = allShiftDaysInRange(schedules, `${month}-01`, monthEnd);
    let shiftCount = 0;
    let shiftTotalHours = 0;
    for (const list of monthShiftMap.values()) {
      shiftCount += list.length;
      for (const s of list) shiftTotalHours += shiftHours(s);
    }
    const hasAnyShiftConfig = schedules.some((s) => s.enabled || s.extra.length > 0 || s.swaps.length > 0);
    return {
      byDay,
      shiftMap,
      days,
      overdue,
      undated,
      sum: { count: shiftCount, hours: Math.round(shiftTotalHours * 100) / 100 },
      hasAnyShiftConfig,
    };
  }, [state, today]);

  if (phase === 'loading') {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Carregando organizador" />
      </div>
    );
  }
  if (phase === 'error') {
    return (
      <div className="p-6 text-center space-y-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
        <button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium">
          <RefreshCw className="w-4 h-4" aria-hidden="true" /> Tentar de novo
        </button>
      </div>
    );
  }
  if (phase === 'locked') {
    return (
      <div className="p-6 max-w-sm mx-auto text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-slate-500" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Organizador protegido</h2>
        {!cryptoAvailable() ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Para abrir com senha, use o endereço que começa com https (no computador: Acesso pelo celular › Conexão segura).</p>
        ) : (
          <form
            className="space-y-2 text-left"
            onSubmit={(e) => {
              e.preventDefault();
              if (password) void load(password).then(() => setPassword(''));
            }}
          >
            <label htmlFor="ld-remote-org-pw" className="block text-sm font-medium">
              Senha
            </label>
            <input id="ld-remote-org-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <button type="submit" className="h-11 w-full rounded-xl bg-blue-600 text-white font-medium">
              Desbloquear
            </button>
          </form>
        )}
      </div>
    );
  }
  if (!state || !view) return null;
  const d = state.data;
  const board = activeBoard(d);
  const editCard = editing ? d.cards.find((c) => c.id === editing) ?? null : null;

  const Row = ({ card, day }: { card: OrgCard; day?: string }) => (
    <li className="flex items-center gap-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2">
      <button
        type="button"
        aria-label={card.done ? `Reabrir “${card.title}”` : `Concluir “${card.title}”`}
        onClick={() => void save((x) => upsertCard(x, { ...card, done: !card.done }))}
        className="p-2 -m-1 text-slate-500"
      >
        {card.done ? <Check className="w-5 h-5 text-green-600" /> : <Circle className="w-5 h-5" />}
      </button>
      <button type="button" onClick={() => setEditing(card.id)} className="flex-1 min-w-0 text-left py-3">
        <span className={`block truncate text-[15px] ${card.done ? 'line-through text-slate-500' : 'text-slate-900 dark:text-slate-100'}`}>{card.title}</span>
        {(card.time || (day && card.date && card.date !== day)) && (
          <span className="block text-xs text-slate-500 dark:text-slate-400">{[card.time, day && card.date !== day ? 'continuação' : ''].filter(Boolean).join(' · ')}</span>
        )}
      </button>
      {card.important && <span className="text-amber-500" aria-label="Data importante">★</span>}
    </li>
  );

  return (
    <div className="p-3 space-y-4 pb-24">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold flex-1">Organizador</h2>
        {saving && <Loader2 className="w-4 h-4 animate-spin text-blue-600" aria-label="Salvando" />}
        <button type="button" onClick={() => void load()} aria-label="Atualizar" className="p-2 rounded-lg text-slate-600 dark:text-slate-300">
          <RefreshCw className="w-5 h-5" />
        </button>
        <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 h-10 px-3 rounded-xl bg-blue-600 text-white text-sm font-medium">
          <Plus className="w-4 h-4" aria-hidden="true" /> Novo
        </button>
      </div>

      {view.hasAnyShiftConfig ? (
        <section aria-label="Plantões do mês" className="rounded-xl bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 p-3 text-sm">
          <p className="font-semibold text-violet-900 dark:text-violet-200 tabular-nums">
            {view.sum.count} {view.sum.count === 1 ? 'plantão' : 'plantões'} este mês
            {view.sum.hours ? ` · ${view.sum.hours.toLocaleString('pt-BR')} h` : ''}
          </p>
          <p className="text-violet-800 dark:text-violet-300">
            Próximos:{' '}
            {[...view.shiftMap.keys()]
              .sort()
              .slice(0, 5)
              .map((x) => new Date(x + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }))
              .join(', ') || 'nenhum nas próximas 2 semanas'}
          </p>
        </section>
      ) : null}

      {view.overdue.length > 0 && (
        <section aria-labelledby="ld-r-overdue">
          <h3 id="ld-r-overdue" className="text-sm font-semibold text-red-700 dark:text-red-400 mb-1">
            Atrasados
          </h3>
          <ul className="space-y-1.5">
            {view.overdue.map((c) => (
              <Row key={c.id} card={c} />
            ))}
          </ul>
        </section>
      )}

      {view.days.map((day) => {
        const cards = view.byDay.get(day) ?? [];
        const dayShifts = view.shiftMap.get(day) ?? [];
        if (!cards.length && !dayShifts.length && day !== today) return null;
        return (
          <section key={day} aria-label={formatLongDate(day)}>
            <h3 className="text-sm font-semibold mb-1 flex flex-wrap items-center gap-1.5">
              <span className={day === today ? 'text-blue-700 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200'}>{day === today ? 'Hoje' : day === addDays(today, 1) ? 'Amanhã' : formatLongDate(day).replace(/ de \d{4}$/, '')}</span>
              {dayShifts.map((sh) => (
                <span key={sh.id} className="text-xs font-medium rounded-full px-2 py-0.5 bg-violet-600 text-white">
                  {sh.name}
                  {sh.startTime ? ` ${sh.startTime}` : ''}
                </span>
              ))}
            </h3>
            {cards.length ? (
              <ul className="space-y-1.5">
                {cards.map((c) => (
                  <Row key={c.id} card={c} day={day} />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">Nada planejado.</p>
            )}
          </section>
        );
      })}

      {view.undated.length > 0 && (
        <section aria-labelledby="ld-r-undated">
          <h3 id="ld-r-undated" className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">
            Sem data
          </h3>
          <ul className="space-y-1.5">
            {view.undated.slice(0, 30).map((c) => (
              <Row key={c.id} card={c} />
            ))}
          </ul>
        </section>
      )}

      {(adding || editCard) && (
        <CardSheet
          key={editCard?.id ?? 'new'}
          card={editCard}
          today={today}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSave={(patch) => {
            const col = sortedColumns(board)[0];
            void save((x) => upsertCard(x, editCard ? { ...editCard, ...patch } : newCard(col ? board.id : '', col ? col.id : INBOX, patch)));
            setAdding(false);
            setEditing(null);
          }}
          onDelete={
            editCard
              ? () => {
                  void save((x) => removeCard(x, editCard.id));
                  setEditing(null);
                }
              : undefined
          }
          onToggleItem={editCard ? (id) => void save((x) => upsertCard(x, { ...editCard, checklist: editCard.checklist.map((i) => (i.id === id ? { ...i, done: !i.done } : i)) })) : undefined}
        />
      )}
    </div>
  );
}

function CardSheet({
  card,
  today,
  onClose,
  onSave,
  onDelete,
  onToggleItem,
}: {
  card: OrgCard | null;
  today: string;
  onClose: () => void;
  onSave: (patch: Partial<OrgCard>) => void;
  onDelete?: () => void;
  onToggleItem?: (id: string) => void;
}) {
  const [title, setTitle] = useState(card?.title ?? '');
  const [date, setDate] = useState(card ? card.date ?? '' : today);
  const [time, setTime] = useState(card?.time ?? '');
  const [desc, setDesc] = useState(card?.description ?? '');
  return (
    <div className="fixed inset-0 z-[80] flex items-end bg-black/40" onClick={onClose}>
      <form
        role="dialog"
        aria-label={card ? 'Editar cartão' : 'Novo cartão'}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          onSave({ title: title.trim(), description: desc, date: date || undefined, time: date && time ? time : undefined, ...(date ? {} : { repeat: 'none' as const, endDate: undefined }) });
        }}
        className="w-full max-h-[90vh] overflow-y-auto rounded-t-2xl bg-white dark:bg-slate-900 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3 text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center">
          <h2 className="flex-1 text-base font-semibold flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-blue-600" aria-hidden="true" /> {card ? 'Editar' : 'Novo cartão'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>
        <label className="block">
          <span className="block text-sm mb-1">Título</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!card} className={field} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-sm mb-1">Data</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
          </label>
          <label className="block">
            <span className="block text-sm mb-1">Horário</span>
            <input type="time" value={time} disabled={!date} onChange={(e) => setTime(e.target.value)} className={`${field} disabled:opacity-50`} />
          </label>
        </div>
        <label className="block">
          <span className="block text-sm mb-1">Descrição</span>
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} className={`${field} h-auto py-2`} />
        </label>
        {card && card.checklist.length > 0 && onToggleItem && (
          <fieldset>
            <legend className="text-sm mb-1">Checklist</legend>
            <ul className="space-y-1">
              {card.checklist.map((i) => (
                <li key={i.id}>
                  <label className="flex items-center gap-3 py-1.5">
                    <input type="checkbox" checked={i.done} onChange={() => onToggleItem(i.id)} className="w-5 h-5 accent-blue-600" />
                    <span className={i.done ? 'line-through text-slate-500' : ''}>{i.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div className="flex gap-2 pt-1">
          {onDelete && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Excluir este cartão?')) onDelete();
              }}
              aria-label="Excluir cartão"
              className="h-11 w-11 rounded-xl border border-slate-300 dark:border-slate-700 text-red-600 flex items-center justify-center"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          )}
          <button type="submit" disabled={!title.trim()} className="flex-1 h-11 rounded-xl bg-blue-600 text-white font-medium disabled:opacity-50">
            Salvar
          </button>
        </div>
      </form>
    </div>
  );
}
