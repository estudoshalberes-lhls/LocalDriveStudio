import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, Columns3, FolderOpen, Inbox, KanbanSquare, ListFilter, Loader2, Lock, MoreHorizontal, Repeat2, Settings2, Table2 } from 'lucide-react';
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
import { EMPTY_FILTER, activeBoard, applyAutomations, filterActive, mergeOrganizer, matchesFilter, toIsoDate, type CardFilter, type OrgCard, type OrgData } from '../utils/organizer';
import { deriveLock, type OrgLock } from '../utils/organizerCrypto';
import { OPEN_CARD_EVENT, takePendingCard, writeOrganizerCache } from '../services/organizerBackground';
import { SettingsPanel } from './organizer/SettingsPanel';
import { TopCalendar } from './organizer/TopCalendar';
import { shareOrganizerWithPhone } from '../services/desktopBridge';
import { BoardView } from './organizer/BoardView';
import { CalendarView } from './organizer/CalendarView';
import { CardDialog } from './organizer/CardDialog';
import { BoardMenu, BoardSwitcher, FilterPanel, InboxPanel, TableView } from './organizer/Panels';
import { Planner } from './organizer/Planner';
import { FolderContext, MenuItem, Popover, boardBgClass, boardIsLight, useFolderImage, type Notify } from './organizer/shared';

type BoardTab = 'board' | 'table' | 'calendar';
type Panels = { inbox: boolean; planner: boolean; board: boolean };
const PANELS_KEY = 'ld-org-panels';

function loadPanels(): Panels {
  try {
    const p = JSON.parse(localStorage.getItem(PANELS_KEY) || 'null');
    if (p && typeof p === 'object') return { inbox: Boolean(p.inbox), planner: p.planner !== false, board: p.board !== false };
  } catch {
    // default
  }
  return { inbox: false, planner: true, board: true };
}

export function OrganizerView({ onNotify }: { onNotify: Notify }) {
  const supported = organizerFolderSupported();
  const [folder, setFolder] = useState<ExtendedFileSystemDirectoryHandle | null>(null);
  const [phase, setPhase] = useState<'loading' | 'no-folder' | 'needs-permission' | 'locked' | 'ready' | 'error'>('loading');
  const [lock, setLock] = useState<OrgLock | null>(null);
  const lockRef = useRef<OrgLock | null>(null);
  lockRef.current = lock;
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<OrgData | null>(null);
  const [saveState, setSaveState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; at?: number; msg?: string }>({ kind: 'idle' });
  const dirty = useRef(false);
  const lastWrite = useRef(0);
  /** updatedAt of the version last read from / written to the folder (base for merges). */
  const syncBase = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const dataRef = useRef<OrgData | null>(null);
  dataRef.current = data;

  const today = toIsoDate(new Date());
  const [panels, setPanels] = useState<Panels>(loadPanels);
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches);
  const [tab, setTab] = useState<BoardTab>('board');
  const [popover, setPopover] = useState<'views' | 'filter' | 'menu' | 'boards' | 'settings' | null>(null);
  const [filter, setFilter] = useState<CardFilter>(EMPTY_FILTER);
  const [openCard, setOpenCard] = useState<string | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const togglePanel = (key: keyof Panels) => {
    setPanels((p) => {
      // Phones and small windows: one panel at a time.
      const next = wide ? { ...p, [key]: !p[key] } : { inbox: false, planner: false, board: false, [key]: true };
      if (!next.inbox && !next.planner && !next.board) next.board = true;
      try {
        localStorage.setItem(PANELS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  const shown: Panels = wide ? panels : panels.board ? { inbox: false, planner: false, board: true } : panels.planner ? { inbox: false, planner: true, board: false } : panels;

  // ---------------------------------------------------------------- folder
  const openFolder = useCallback(
    async (handle: ExtendedFileSystemDirectoryHandle, secret?: OrgLock | string | null) => {
      setPhase('loading');
      try {
        const res = await readOrganizer(handle, secret);
        setFolder(handle);
        setLock(res.lock);
        setData(applyAutomations(res.data));
        syncBase.current = res.data.updatedAt;
        lastWrite.current = res.lastModified;
        dirty.current = false;
        setSaveState({ kind: 'saved', at: Date.now() });
        setPhase('ready');
        if (res.created) onNotify({ type: 'success', title: 'Organizador criado', description: `Salvo em "${handle.name}".` });
        if (res.restoredFromBackup) {
          onNotify({ type: 'warning', title: 'Arquivo do organizador estava danificado', description: `Restaurado da cópia ${res.restoredFromBackup}. A versão danificada foi guardada na pasta.` });
        }
      } catch (err) {
        if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) {
          setFolder(handle);
          setError(err.name === 'WrongPasswordError' ? 'Senha incorreta.' : '');
          setPhase('locked');
          return;
        }
        setError(err instanceof Error ? err.message : 'Não foi possível ler a pasta.');
        setPhase('error');
      }
    },
    [onNotify]
  );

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
      if ((await folderPermission(saved)) === 'granted') await openFolder(saved);
      else setPhase('needs-permission');
    })();
  }, [openFolder, supported]);

  const doSave = useCallback(async () => {
    const dir = folder;
    const current = dataRef.current;
    if (!dir || !current || !dirty.current) return;
    dirty.current = false;
    setSaveState({ kind: 'saving' });
    try {
      let toWrite = current;
      // Changed meanwhile on the phone (or another PC)? Merge instead of overwriting.
      const mod = await organizerLastModified(dir);
      if (mod && mod > lastWrite.current + 1000) {
        const external = await readOrganizer(dir, lockRef.current).catch(() => null);
        if (external) {
          toWrite = mergeOrganizer(current, external.data, syncBase.current);
          dataRef.current = toWrite;
          setData(toWrite);
        }
      }
      lastWrite.current = await writeOrganizer(dir, toWrite, lockRef.current);
      syncBase.current = toWrite.updatedAt;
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
        const next = applyAutomations(fn(d));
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

  useEffect(() => {
    if (phase !== 'ready' || !folder) return;
    const onFocus = async () => {
      if (dirty.current) return;
      const mod = await organizerLastModified(folder);
      if (mod && mod > lastWrite.current + 1000) {
        try {
          const res = await readOrganizer(folder, lockRef.current);
          setData(res.data);
          syncBase.current = res.data.updatedAt;
          lastWrite.current = res.lastModified;
          onNotify({ type: 'info', title: 'Organizador atualizado', description: 'Carregadas as mudanças feitas fora deste programa.' });
        } catch (err) {
          // Password changed on another device: ask for it again.
          if (err instanceof Error && (err.name === 'WrongPasswordError' || err.name === 'OrganizerLockedError')) {
            setData(null);
            setLock(null);
            setError(err.name === 'WrongPasswordError' ? 'A senha foi trocada em outro aparelho.' : '');
            setPhase('locked');
          }
        }
      }
    };
    window.addEventListener('focus', onFocus);
    // Also every 20 s: changes made on the phone show up without clicking here.
    const timer = window.setInterval(() => void onFocus(), 20000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [folder, onNotify, phase]);

  // Rules that depend on time (archive after N days, overdue cards) run every minute.
  useEffect(() => {
    if (phase !== 'ready') return;
    const timer = window.setInterval(() => {
      const cur = dataRef.current;
      if (cur && applyAutomations(cur) !== cur) update((d) => d);
    }, 60000);
    return () => window.clearInterval(timer);
  }, [phase, update]);

  // Reminders and the main search read this cache, also when the organizer is closed.
  useEffect(() => {
    if (!data) return;
    const t = window.setTimeout(() => writeOrganizerCache(data, Boolean(lock)), 500);
    return () => window.clearTimeout(t);
  }, [data, lock]);

  // Installed app: tell the phone server where this organizer lives.
  useEffect(() => {
    if (phase !== 'ready' || !folder) return;
    void shareOrganizerWithPhone(folder);
  }, [folder, phase]);

  // "Open this card" from a reminder or the main search.
  useEffect(() => {
    if (phase !== 'ready') return;
    const pending = takePendingCard();
    if (pending) setOpenCard(pending);
    const on = (e: Event) => {
      takePendingCard();
      setOpenCard((e as CustomEvent<string>).detail);
    };
    window.addEventListener(OPEN_CARD_EVENT, on);
    return () => window.removeEventListener(OPEN_CARD_EVENT, on);
  }, [phase]);

  const setOrganizerPassword = useCallback(
    async (pw: string | null) => {
      const next = pw ? await deriveLock(pw) : null;
      setLock(next);
      lockRef.current = next;
      update((d) => ({ ...d }));
      await flushSave();
      onNotify({ type: 'success', title: pw ? 'Organizador protegido por senha' : 'Senha removida', description: pw ? 'Guarde a senha: sem ela não é possível abrir o organizador.' : undefined });
    },
    [flushSave, onNotify, update]
  );

  const lockNow = useCallback(async () => {
    await flushSave();
    setData(null);
    setOpenCard(null);
    setPopover(null);
    setLock(null);
    setError('');
    setPhase('locked');
  }, [flushSave]);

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

  // Board photo, read from the organizer folder.
  const bgImage = useFolderImage(data ? activeBoard(data).backgroundImage : undefined, folder);

  // ---------------------------------------------------------------- derived
  const labels = useMemo(() => new Map((data?.labels ?? []).map((l) => [l.id, l])), [data?.labels]);
  const labelNames = useMemo(() => new Map((data?.labels ?? []).map((l) => [l.id, l.name])), [data?.labels]);
  const visible = useCallback((c: OrgCard) => matchesFilter(c, filter, labelNames, today), [filter, labelNames, today]);

  // ---------------------------------------------------------------- screens
  if (!supported || phase !== 'ready' || !data || !folder) {
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center gap-3 p-6 text-slate-900 dark:text-slate-100">
        {phase === 'loading' && supported ? (
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Carregando organizador" />
        ) : (
          <>
            <CalendarDays className="w-10 h-10 text-blue-600" aria-hidden="true" />
            <h2 className="text-xl font-semibold">Organizador</h2>
            {!supported ? (
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md">O organizador grava direto numa pasta do seu HD. Use o aplicativo instalado, o Chrome ou o Edge no computador.</p>
            ) : (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md">Planejador, calendário com plantões e quadros de tarefas, salvos numa pasta só para isso. Escolha a pasta uma vez; da próxima vez o organizador abre direto dela.</p>
                {(phase === 'error' || (phase === 'locked' && error)) && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400 max-w-md">
                    {error}
                  </p>
                )}
                {phase === 'locked' && folder ? (
                  <form
                    className="flex flex-col items-center gap-2 w-full max-w-xs"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!password) return;
                      setUnlocking(true);
                      void openFolder(folder, password).finally(() => {
                        setUnlocking(false);
                        setPassword('');
                      });
                    }}
                  >
                    <Lock className="w-5 h-5 text-slate-500" aria-hidden="true" />
                    <label htmlFor="ld-org-password" className="text-sm font-medium">
                      Senha do organizador
                    </label>
                    <input id="ld-org-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-sm" />
                    <button type="submit" disabled={unlocking || !password} className="h-10 w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60">
                      {unlocking ? 'Abrindo…' : 'Desbloquear'}
                    </button>
                  </form>
                ) : phase === 'needs-permission' && folder ? (
                  <>
                    <button type="button" onClick={() => void (async () => { if ((await folderPermission(folder, true)) === 'granted') await openFolder(folder); })()} className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium">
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
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">Dentro dela ficam organizador.json, calendario.ics (para o Google Agenda ou Outlook), anexos/ e backups/ com uma cópia por dia.</p>
              </>
            )}
          </>
        )}
      </div>
    );
  }

  const board = activeBoard(data);
  const lightBoard = boardIsLight(board);
  const card = openCard ? data.cards.find((c) => c.id === openCard) ?? null : null;
  const savedLabel =
    saveState.kind === 'saving' ? 'Salvando…' : saveState.kind === 'error' ? `Não salvou: ${saveState.msg}` : saveState.at ? `Salvo às ${new Date(saveState.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '';
  const viewIcon = tab === 'board' ? <Columns3 className="w-4 h-4" /> : tab === 'table' ? <Table2 className="w-4 h-4" /> : <CalendarDays className="w-4 h-4" />;

  return (
    <FolderContext.Provider value={folder}>
    <div className="relative flex-1 min-h-0 min-w-0 flex flex-col bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <div className="flex-1 min-h-0 overflow-y-auto">
      {/* Calendar on top (as in the first version), wired to the boards below */}
      <div className="p-2 sm:p-3 pb-0 sm:pb-0">
        <TopCalendar data={data} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
      </div>
      <div className="h-[calc(100dvh-8rem)] min-h-[480px] flex gap-3 p-2 sm:p-3 pb-16">
        {shown.inbox && (
          <div className={`${wide ? 'w-72' : 'flex-1'} shrink-0 min-h-0`}>
            <InboxPanel data={data} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
          </div>
        )}
        {shown.planner && (
          <div className={`${wide ? 'w-[340px]' : 'flex-1'} shrink-0 min-h-0`}>
            <Planner data={data} visible={visible} today={today} update={update} onOpenCard={setOpenCard} />
          </div>
        )}
        {shown.board && (
          <section
            aria-label={`Quadro ${board.name}`}
            className={`flex-1 min-w-0 min-h-0 flex flex-col rounded-xl overflow-hidden shadow-sm bg-cover bg-center ${boardBgClass(board.background)} [contain:paint]`}
            style={bgImage ? { backgroundImage: `url(${bgImage})` } : undefined}
          >
            <div className={`relative z-30 flex flex-wrap items-center gap-2 px-3 py-2 backdrop-blur-sm ${lightBoard ? 'bg-white/60 text-slate-900' : bgImage ? 'bg-black/45 text-white' : 'bg-black/25 text-white'}`}>
              <h1 className="text-base font-bold truncate max-w-[40%]">{board.name}</h1>
              <button type="button" onClick={() => setPopover(popover === 'views' ? null : 'views')} aria-label="Visualizações" aria-expanded={popover === 'views'} className="h-8 px-2 rounded-md bg-white/20 hover:bg-white/30 inline-flex items-center gap-1">
                {viewIcon}
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => void chooseFolder()} title="Trocar a pasta do organizador" className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2 rounded-md hover:bg-white/20 text-xs">
                <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" /> {folder.name}
              </button>
              <span className={`text-xs ${lightBoard ? "text-slate-700" : "text-white/90"}`} role="status" aria-live="polite">
                {savedLabel}
              </span>
              <span className="flex-1" />
              <button type="button" onClick={() => setPopover(popover === 'filter' ? null : 'filter')} aria-label="Filtrar cartões" aria-expanded={popover === 'filter'} className={`h-8 px-2 rounded-md inline-flex items-center gap-1 ${filterActive(filter) ? 'bg-white text-slate-900' : 'hover:bg-white/20'}`}>
                <ListFilter className="w-4 h-4" aria-hidden="true" />
                {filterActive(filter) && <span className="text-xs font-semibold">Filtro ativo</span>}
              </button>
              <button type="button" onClick={() => setPopover(popover === 'settings' ? null : 'settings')} aria-label="Lembretes, modelos, automações e senha" title="Lembretes, modelos, automações e senha" aria-expanded={popover === 'settings'} className="h-8 w-8 rounded-md hover:bg-white/20 flex items-center justify-center">
                <Settings2 className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => setPopover(popover === 'menu' ? null : 'menu')} aria-label="Menu do quadro" aria-expanded={popover === 'menu'} className="h-8 w-8 rounded-md hover:bg-white/20 flex items-center justify-center">
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {popover === 'views' && (
                <Popover title="Visualizações" onClose={() => setPopover(null)} className="left-24 top-12">
                  {(
                    [
                      ['board', 'Quadro', <Columns3 key="b" className="w-4 h-4" />],
                      ['table', 'Tabela', <Table2 key="t" className="w-4 h-4" />],
                      ['calendar', 'Calendário e plantões', <CalendarDays key="c" className="w-4 h-4" />],
                    ] as const
                  ).map(([t, label, icon]) => (
                    <MenuItem key={t} icon={icon} onClick={() => { setTab(t); setPopover(null); }}>
                      <span className="flex-1">{label}</span>
                      {tab === t && <span aria-label="selecionado">✓</span>}
                    </MenuItem>
                  ))}
                </Popover>
              )}
              {popover === 'settings' && (
                <SettingsPanel data={data} board={board} update={update} locked={Boolean(lock)} onSetPassword={setOrganizerPassword} onLockNow={() => void lockNow()} onOpenCard={(id) => { setPopover(null); setOpenCard(id); }} onClose={() => setPopover(null)} />
              )}
              {popover === 'filter' && <FilterPanel filter={filter} onChange={setFilter} labels={data.labels} onClose={() => setPopover(null)} />}
              {popover === 'menu' && <BoardMenu data={data} board={board} update={update} onClose={() => setPopover(null)} onOpenCard={(id) => { setPopover(null); setOpenCard(id); }} />}
            </div>
            {tab === 'board' ? (
              <BoardView data={data} board={board} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
            ) : tab === 'table' ? (
              <TableView data={data} board={board} visible={visible} labels={labels} onOpenCard={setOpenCard} update={update} />
            ) : (
              <CalendarView data={data} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
            )}
          </section>
        )}
      </div>

      </div>

      {/* Bottom switcher, as in the board apps people already know */}
      <nav aria-label="Painéis do organizador" className="absolute bottom-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg max-w-[calc(100%-1rem)] overflow-x-auto">
        {(
          [
            ['inbox', 'Caixa de entrada', <Inbox key="i" className="w-4 h-4" />],
            ['planner', 'Planejador', <CalendarDays key="p" className="w-4 h-4" />],
            ['board', 'Quadro', <KanbanSquare key="b" className="w-4 h-4" />],
          ] as const
        ).map(([k, label, icon]) => (
          <button
            key={k}
            type="button"
            aria-pressed={shown[k]}
            onClick={() => togglePanel(k)}
            className={`relative h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap ${shown[k] ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
          >
            {icon}
            <span className="hidden sm:inline">{label}</span>
            <span className="sm:hidden sr-only">{label}</span>
            {shown[k] && <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-4 h-0.5 rounded bg-blue-600" aria-hidden="true" />}
          </button>
        ))}
        <span className="w-px h-6 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
        <div className="relative">
          <button type="button" onClick={() => setPopover(popover === 'boards' ? null : 'boards')} aria-expanded={popover === 'boards'} className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap hover:bg-slate-100 dark:hover:bg-slate-800">
            <Repeat2 className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Mudar de quadros</span>
            <span className="sm:hidden sr-only">Mudar de quadros</span>
          </button>
        </div>
      </nav>
      {popover === 'boards' && (
        <div className="absolute bottom-0 left-1/2 z-40">
          <BoardSwitcher data={data} update={update} onClose={() => setPopover(null)} />
        </div>
      )}

      {card && <CardDialog key={card.id} card={card} data={data} folder={folder} update={update} notify={onNotify} onClose={() => setOpenCard(null)} />}
    </div>
    </FolderContext.Provider>
  );
}
