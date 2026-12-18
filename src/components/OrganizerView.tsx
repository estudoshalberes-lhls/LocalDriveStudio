import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BookMarked,
  BookOpen,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  Cloud,
  CloudDownload,
  CloudUpload,
  Columns3,
  FolderOpen,
  GraduationCap,
  HardDrive,
  Inbox,
  KanbanSquare,
  ListFilter,
  Loader2,
  Lock,
  MoreHorizontal,
  Repeat2,
  Settings2,
  Table2,
  X,
} from 'lucide-react';
import {
  downloadDriveFileBlob,
  DriveAuthError,
  listDriveFiles,
  type DriveFile,
} from '../services/googleDriveApi';
import { getGoogleDriveAccessToken } from '../services/googleDriveAuth';
import { useGoogleDriveSession } from '../services/googleDriveSession';
import {
  clearOrganizerSnapshot,
  folderPermission,
  inspectDriveOrganizerFolder,
  loadOrganizerFolder,
  loadOrganizerSnapshot,
  makeDriveOrganizerFolder,
  makeLocalOrganizerFolder,
  organizerFolderStorageKey,
  organizerFolderSupported,
  organizerLastModified,
  pickOrganizerFolder,
  readOrganizer,
  saveOrganizerFolder,
  saveOrganizerSnapshot,
  writeOrganizer,
  type DriveOrganizerFolderInspection,
  type OrganizerFolder,
} from '../services/organizerStore';
import { GoogleDriveFolderPickerModal } from './GoogleDriveFolderPickerModal';
import { EMPTY_FILTER, activeBoard, applyAutomations, filterActive, mergeOrganizer, matchesFilter, toIsoDate, type CardFilter, type OrgCard, type OrgData } from '../utils/organizer';
import { deriveLock, type OrgLock } from '../utils/organizerCrypto';
import { OPEN_CARD_EVENT, takePendingCard, writeOrganizerCache } from '../services/organizerBackground';
import { SettingsPanel } from './organizer/SettingsPanel';
import { TopCalendar } from './organizer/TopCalendar';
import { shareOrganizerWithPhone } from '../services/desktopBridge';
import { BoardView } from './organizer/BoardView';
import { CalendarView } from './organizer/CalendarView';
import { CardDialog } from './organizer/CardDialog';
import { EditaisView } from './organizer/EditaisView';
import { ExamsView } from './organizer/ExamsView';
import { OrganizerSummaryBar, type OrganizerSectionTarget } from './organizer/OrganizerSummaryBar';
import { BoardMenu, BoardSwitcher, FilterPanel, InboxPanel, TableView } from './organizer/Panels';
import { Planner } from './organizer/Planner';
import { ShiftsView } from './organizer/ShiftsView';
import { StudyScheduleView, type StudySubTab } from './organizer/StudyScheduleView';
import { FolderContext, MenuItem, Popover, boardBgClass, boardIsLight, useFolderImage, type Notify } from './organizer/shared';

type BoardTab = 'board' | 'exams' | 'editais' | 'study' | 'shifts' | 'calendar' | 'table';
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
  const [folder, setFolder] = useState<OrganizerFolder | null>(null);
  const folderRef = useRef<OrganizerFolder | null>(null);
  folderRef.current = folder;
  const [phase, setPhase] = useState<'loading' | 'no-folder' | 'needs-permission' | 'needs-drive-auth' | 'locked' | 'ready' | 'error'>('loading');
  const [lock, setLock] = useState<OrgLock | null>(null);
  const lockRef = useRef<OrgLock | null>(null);
  lockRef.current = lock;
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<OrgData | null>(null);
  const [saveState, setSaveState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; at?: number; msg?: string }>({ kind: 'idle' });
  const dirty = useRef(false);
  const inFlightSave = useRef(false);
  const pendingSaveAfterFlight = useRef(false);
  const lastWrite = useRef(0);
  /** updatedAt of the version last read from / written to the folder (base for merges). */
  const syncBase = useRef(0);
  const saveTimer = useRef<number | null>(null);
  const retryTimer = useRef<number | null>(null);
  const snapshotTimer = useRef<number | null>(null);
  const dataRef = useRef<OrgData | null>(null);
  dataRef.current = data;

  const today = toIsoDate(new Date());
  const [panels, setPanels] = useState<Panels>(loadPanels);
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches);
  const [tab, setTab] = useState<BoardTab>('board');
  const [studySubTab, setStudySubTab] = useState<StudySubTab>('schedule');
  const [popover, setPopover] = useState<'views' | 'filter' | 'menu' | 'boards' | 'settings' | 'drive' | 'folder' | null>(null);
  const [filter, setFilter] = useState<CardFilter>(EMPTY_FILTER);
  const gdrive = useGoogleDriveSession();
  const [driveFolderPickerOpen, setDriveFolderPickerOpen] = useState(false);
  const [pendingDriveFolder, setPendingDriveFolder] = useState<{
    folderId: string;
    folderName: string;
    driveId?: string;
    inspecting: boolean;
    inspection: DriveOrganizerFolderInspection | null;
    error: string | null;
  } | null>(null);
  const [confirmingDriveFolder, setConfirmingDriveFolder] = useState(false);
  const [driveBackupsModalOpen, setDriveBackupsModalOpen] = useState(false);
  const [driveBackups, setDriveBackups] = useState<DriveFile[]>([]);
  const [driveBackupsLoading, setDriveBackupsLoading] = useState(false);
  const [selectedRestoreBackup, setSelectedRestoreBackup] = useState<DriveFile | null>(null);
  const [restoringDriveBackup, setRestoringDriveBackup] = useState(false);

  const handleBackupOrganizerToDrive = useCallback(() => {
    if (!data) return;
    setPopover(null);
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `LocalDrive_Organizador_Editais_${stamp}.json`;
    const file = new File([JSON.stringify(data, null, 2)], fileName, {
      type: 'application/json',
    });
    gdrive.requestDriveUpload(
      [
        {
          file,
          relativePath: `LocalDrive Studio Backups/${fileName}`,
        },
      ],
      {
        defaultFolderId: 'root',
        defaultFolderName: 'Meu Drive',
        title: 'Enviar backup do Organizador e Editais ao Google Drive',
      }
    );
  }, [data, gdrive]);

  const loadOrganizerDriveBackups = useCallback(async (tokenOverride?: string) => {
    const token = tokenOverride ?? gdrive.accessToken;
    if (!token) return;
    setDriveBackupsLoading(true);
    try {
      const res = await listDriveFiles(token, {
        section: 'my-drive',
        search: 'LocalDrive_Organizador',
        sort: 'modified_desc',
        pageSize: 25,
      });
      setDriveBackups(res.files.filter((f) => f.name.toLowerCase().endsWith('.json')));
    } catch (err) {
      if (err instanceof DriveAuthError) {
        gdrive.handleAuthExpired(err.message);
      } else {
        onNotify({
          type: 'error',
          title: 'Não foi possível buscar backups no Google Drive',
          description: err instanceof Error ? err.message : 'Erro inesperado.',
        });
      }
    } finally {
      setDriveBackupsLoading(false);
    }
  }, [gdrive, onNotify]);

  const handleOpenDriveRestoreModal = useCallback(() => {
    setPopover(null);
    setSelectedRestoreBackup(null);
    setDriveBackupsModalOpen(true);
    if (gdrive.accessToken) {
      void loadOrganizerDriveBackups(gdrive.accessToken);
    }
  }, [gdrive.accessToken, loadOrganizerDriveBackups]);
  const [openCard, setOpenCard] = useState<string | null>(null);

  const handleSummaryJump = useCallback((target: OrganizerSectionTarget) => {
    setPanels((p) => {
      if (p.board) return p;
      const next = wide ? { ...p, board: true } : { inbox: false, planner: false, board: true };
      try {
        localStorage.setItem(PANELS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    if (target === 'exams') setTab('exams');
    else if (target === 'editais') setTab('editais');
    else if (target === 'shifts') setTab('shifts');
    else if (target === 'reviews') {
      setStudySubTab('reviews');
      setTab('study');
    } else {
      setStudySubTab('schedule');
      setTab('study');
    }
  }, [wide]);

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
    async (target: OrganizerFolder, secret?: OrgLock | string | null) => {
      setPhase('loading');
      setError('');
      try {
        const res = await readOrganizer(target, secret);
        const snapKey = organizerFolderStorageKey(target);
        folderRef.current = target;
        lockRef.current = res.lock;
        setFolder(target);
        setLock(res.lock);
        let initialData = applyAutomations(res.data);
        let recoveredFromSnapshot = false;
        const snapshot = await loadOrganizerSnapshot(snapKey, res.lock ?? secret);
        if (snapshot && snapshot.data.updatedAt > initialData.updatedAt) {
          initialData = applyAutomations(mergeOrganizer(snapshot.data, initialData, initialData.updatedAt));
          recoveredFromSnapshot = true;
        }
        dataRef.current = initialData;
        setData(initialData);
        syncBase.current = res.data.updatedAt;
        lastWrite.current = res.lastModified;
        dirty.current = recoveredFromSnapshot;
        if (recoveredFromSnapshot) {
          try {
            lastWrite.current = await writeOrganizer(target, initialData, res.lock);
            syncBase.current = initialData.updatedAt;
            dirty.current = false;
            await clearOrganizerSnapshot(snapKey, initialData.updatedAt);
          } catch {
            dirty.current = true;
          }
        }
        setSaveState({ kind: 'saved', at: Date.now() });
        setPhase('ready');
        if (res.created) {
          onNotify({
            type: 'success',
            title: 'Organizador criado',
            description:
              target.kind === 'gdrive'
                ? `Salvo na pasta "${target.name}" do Google Drive.`
                : `Salvo em "${target.name}".`,
          });
        }
        if (res.importedFromBackup) {
          onNotify({
            type: 'success',
            title: 'Dados do Organizador importados do Drive',
            description: `Carregado de "${res.importedFromBackup}" e salvo como organizador.json em "${target.name}".`,
          });
        }
        if (recoveredFromSnapshot) {
          onNotify({
            type: 'info',
            title: 'Alterações pendentes recuperadas',
            description: 'Suas edições mais recentes nos editais/organizador foram restauradas automaticamente.',
          });
        }
        if (res.restoredFromBackup) {
          onNotify({ type: 'warning', title: 'Arquivo do organizador estava danificado', description: `Restaurado da cópia ${res.restoredFromBackup}. A versão danificada foi guardada na pasta.` });
        }
      } catch (err) {
        if (err instanceof DriveAuthError) {
          folderRef.current = target;
          setFolder(target);
          gdrive.handleAuthExpired(err.message);
          setError('');
          setPhase('needs-drive-auth');
          return;
        }
        if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) {
          folderRef.current = target;
          setFolder(target);
          setError(err.name === 'WrongPasswordError' ? 'Senha incorreta.' : '');
          setPhase('locked');
          return;
        }
        setFolder(target);
        setError(err instanceof Error ? err.message : 'Não foi possível ler a pasta.');
        setPhase('error');
      }
    },
    [gdrive, onNotify]
  );

  const initialBootDone = useRef(false);
  useEffect(() => {
    if (initialBootDone.current) return;
    initialBootDone.current = true;
    void (async () => {
      const saved = await loadOrganizerFolder();
      if (!saved) {
        setPhase('no-folder');
        return;
      }
      setFolder(saved);
      folderRef.current = saved;
      if (saved.kind === 'gdrive') {
        if (getGoogleDriveAccessToken()) {
          await openFolder(saved);
        } else {
          setPhase('needs-drive-auth');
        }
        return;
      }
      if (!supported) {
        setPhase('no-folder');
        return;
      }
      if ((await folderPermission(saved)) === 'granted') await openFolder(saved);
      else setPhase('needs-permission');
    })();
  }, [openFolder, supported]);

  // Auto-open saved Google Drive organizer folder as soon as Drive session connects/refreshes
  useEffect(() => {
    if (phase === 'needs-drive-auth' && folder?.kind === 'gdrive' && gdrive.accessToken) {
      void openFolder(folder);
    }
  }, [folder, gdrive.accessToken, openFolder, phase]);

  const doSave = useCallback(async () => {
    const dir = folderRef.current;
    const current = dataRef.current;
    if (!dir || !current || !dirty.current) return;
    if (inFlightSave.current) {
      pendingSaveAfterFlight.current = true;
      return;
    }
    inFlightSave.current = true;
    setSaveState({ kind: 'saving' });
    const snapshotUpdatedAt = current.updatedAt;
    const snapKey = organizerFolderStorageKey(dir);
    let shouldRetry = false;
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
      const writtenAt = await writeOrganizer(dir, toWrite, lockRef.current);
      lastWrite.current = writtenAt;
      syncBase.current = toWrite.updatedAt;
      await clearOrganizerSnapshot(snapKey, snapshotUpdatedAt);
      // Only mark clean if no newer edits arrived while writing to disk
      if ((dataRef.current?.updatedAt ?? 0) <= snapshotUpdatedAt) {
        dirty.current = false;
        setSaveState({ kind: 'saved', at: Date.now() });
      } else {
        dirty.current = true;
        pendingSaveAfterFlight.current = true;
      }
    } catch (err) {
      dirty.current = true;
      if (err instanceof DriveAuthError) {
        gdrive.handleAuthExpired(err.message);
        setSaveState({
          kind: 'error',
          msg: 'Sessão do Drive expirada — reconecte para salvar',
        });
      } else {
        shouldRetry = true;
        setSaveState({ kind: 'error', msg: err instanceof Error ? err.message : 'Erro ao salvar' });
      }
    } finally {
      inFlightSave.current = false;
      if (pendingSaveAfterFlight.current && dirty.current) {
        pendingSaveAfterFlight.current = false;
        void doSave();
      } else if (shouldRetry) {
        if (retryTimer.current) window.clearTimeout(retryTimer.current);
        retryTimer.current = window.setTimeout(() => {
          retryTimer.current = null;
          void doSave();
        }, dir.kind === 'gdrive' ? 3500 : 1500);
      }
    }
  }, [gdrive]);

  // Flush any pending edits automatically once Google Drive session is renewed
  useEffect(() => {
    if (phase === 'ready' && folder?.kind === 'gdrive' && gdrive.accessToken && dirty.current) {
      void doSave();
    }
  }, [doSave, folder?.kind, gdrive.accessToken, phase]);

  const flushSave = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (retryTimer.current) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    if (snapshotTimer.current) {
      window.clearTimeout(snapshotTimer.current);
      snapshotTimer.current = null;
    }
    const dir = folderRef.current;
    const current = dataRef.current;
    if (dir && current && dirty.current) {
      void saveOrganizerSnapshot(organizerFolderStorageKey(dir), current, lockRef.current);
    }
    await doSave();
  }, [doSave]);

  const update = useCallback(
    (fn: (d: OrgData) => OrgData) => {
      const base = dataRef.current;
      let computed: OrgData | null = null;
      if (base) {
        computed = applyAutomations(fn(base));
        dataRef.current = computed;
        setData(computed);
      } else {
        setData((d) => {
          if (!d) return d;
          const next = applyAutomations(fn(d));
          dataRef.current = next;
          computed = next;
          return next;
        });
      }
      dirty.current = true;
      setSaveState({ kind: 'saving' });
      const dir = folderRef.current;
      if (dir && computed) {
        const snapData = computed;
        const snapKey = organizerFolderStorageKey(dir);
        const snapLock = lockRef.current;
        if (snapshotTimer.current) window.clearTimeout(snapshotTimer.current);
        snapshotTimer.current = window.setTimeout(() => {
          snapshotTimer.current = null;
          void saveOrganizerSnapshot(snapKey, snapData, snapLock);
        }, 50);
      }
      if (retryTimer.current) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      const debounceMs = dir?.kind === 'gdrive' ? 700 : 250;
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        void doSave();
      }, debounceMs);
    },
    [doSave]
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushSave();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current || inFlightSave.current) {
        void flushSave();
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
      void flushSave();
    };
  }, [flushSave]);

  useEffect(() => {
    if (phase !== 'ready' || !folder) return;
    const onFocus = async () => {
      if (dirty.current || inFlightSave.current) return;
      if (folder.kind === 'gdrive' && !getGoogleDriveAccessToken()) return;
      let mod = 0;
      try {
        mod = await organizerLastModified(folder);
      } catch {
        return;
      }
      if (dirty.current || inFlightSave.current) return;
      if (mod && mod > lastWrite.current + 1000) {
        try {
          const res = await readOrganizer(folder, lockRef.current);
          if (dirty.current || inFlightSave.current) return;
          if (res.data.updatedAt <= (dataRef.current?.updatedAt ?? 0)) return;
          dataRef.current = res.data;
          setData(res.data);
          syncBase.current = res.data.updatedAt;
          lastWrite.current = res.lastModified;
          onNotify({
            type: 'info',
            title: 'Organizador atualizado',
            description:
              folder.kind === 'gdrive'
                ? 'Carregadas as mudanças recentes do Google Drive.'
                : 'Carregadas as mudanças feitas fora deste programa.',
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
            return;
          }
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
    const intervalMs = folder.kind === 'gdrive' ? 30_000 : 20_000;
    const timer = window.setInterval(() => void onFocus(), intervalMs);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [folder, gdrive, onNotify, phase]);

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

  // Installed app: tell the phone server where this organizer lives (local folder only).
  useEffect(() => {
    if (phase !== 'ready' || !folder || folder.kind !== 'local') return;
    void shareOrganizerWithPhone(folder.handle);
  }, [folder, phase]);

  // "Open this card" (or edital) from a reminder or the main search.
  useEffect(() => {
    if (phase !== 'ready') return;
    const handleOpenTarget = (targetId: string) => {
      if (targetId.startsWith('edital:')) {
        setTab('editais');
        return;
      }
      setOpenCard(targetId);
    };
    const pending = takePendingCard();
    if (pending) handleOpenTarget(pending);
    const on = (e: Event) => {
      takePendingCard();
      handleOpenTarget((e as CustomEvent<string>).detail);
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

  const chooseLocalFolder = async () => {
    setPopover(null);
    try {
      const handle = await pickOrganizerFolder();
      const target = makeLocalOrganizerFolder(handle);
      if ((await folderPermission(target, true)) !== 'granted') {
        onNotify({ type: 'error', title: 'Sem permissão para gravar nessa pasta' });
        return;
      }
      await flushSave();
      await saveOrganizerFolder(target);
      await openFolder(target);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      onNotify({ type: 'error', title: 'Não foi possível usar essa pasta', description: err instanceof Error ? err.message : undefined });
    }
  };

  const openDriveFolderPicker = () => {
    setPopover(null);
    setDriveFolderPickerOpen(true);
  };

  const handleDriveFolderPicked = useCallback(
    (picked: { folderId: string; folderName: string; driveId?: string }) => {
      setPendingDriveFolder({
        folderId: picked.folderId,
        folderName: picked.folderName,
        driveId: picked.driveId,
        inspecting: true,
        inspection: null,
        error: null,
      });
      void inspectDriveOrganizerFolder(picked.folderId, gdrive.accessToken)
        .then((inspection) => {
          setPendingDriveFolder((cur) =>
            cur && cur.folderId === picked.folderId
              ? { ...cur, inspecting: false, inspection }
              : cur
          );
        })
        .catch((err) => {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          }
          setPendingDriveFolder((cur) =>
            cur && cur.folderId === picked.folderId
              ? {
                  ...cur,
                  inspecting: false,
                  error:
                    err instanceof Error
                      ? err.message
                      : 'Não foi possível inspecionar a pasta no Google Drive.',
                }
              : cur
          );
        });
    },
    [gdrive]
  );

  const handleConfirmDriveFolder = useCallback(async () => {
    if (!pendingDriveFolder || confirmingDriveFolder) return;
    setConfirmingDriveFolder(true);
    try {
      const target = makeDriveOrganizerFolder(
        pendingDriveFolder.folderId,
        pendingDriveFolder.folderName,
        pendingDriveFolder.driveId
      );
      await flushSave();
      await saveOrganizerFolder(target);
      setPendingDriveFolder(null);
      await openFolder(target);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Não foi possível abrir a pasta do Google Drive',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setConfirmingDriveFolder(false);
    }
  }, [confirmingDriveFolder, flushSave, onNotify, openFolder, pendingDriveFolder]);

  // Board photo, read from the organizer folder.
  const bgImage = useFolderImage(data ? activeBoard(data).backgroundImage : undefined, folder);

  // ---------------------------------------------------------------- derived
  const labels = useMemo(() => new Map((data?.labels ?? []).map((l) => [l.id, l])), [data?.labels]);
  const labelNames = useMemo(() => new Map((data?.labels ?? []).map((l) => [l.id, l.name])), [data?.labels]);
  const visible = useCallback((c: OrgCard) => matchesFilter(c, filter, labelNames, today), [filter, labelNames, today]);

  const drivePickerModals = (
    <>
      <GoogleDriveFolderPickerModal
        open={driveFolderPickerOpen}
        kind="organizer"
        accessToken={gdrive.accessToken}
        authBusy={gdrive.authBusy}
        initialFolderId={folder?.kind === 'gdrive' ? folder.folderId : null}
        onSignIn={() => gdrive.signIn()}
        onAuthExpired={(msg) => gdrive.handleAuthExpired(msg)}
        onSelectFolder={handleDriveFolderPicked}
        onClose={() => setDriveFolderPickerOpen(false)}
      />

      {pendingDriveFolder && (
        <div
          className="fixed inset-0 z-[150] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar pasta do Google Drive para o Organizador"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl text-left">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/20 flex items-center justify-center shrink-0">
                  <Cloud className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Usar pasta “{pendingDriveFolder.folderName}” do Google Drive?
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sincronização direta do Organizador na nuvem
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmingDriveFolder}
                onClick={() => setPendingDriveFolder(null)}
                aria-label="Fechar"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 p-3.5 text-xs text-slate-700 dark:text-slate-200 space-y-2">
              {pendingDriveFolder.inspecting ? (
                <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 py-1">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  <span>Verificando arquivos existentes na pasta…</span>
                </div>
              ) : pendingDriveFolder.error ? (
                <p className="text-red-600 dark:text-red-400">{pendingDriveFolder.error}</p>
              ) : pendingDriveFolder.inspection?.hasOrganizerFile ? (
                <>
                  <p className="font-medium text-emerald-700 dark:text-emerald-400">
                    Arquivo organizador.json encontrado nesta pasta!
                  </p>
                  <p>
                    Seus quadros, provas, editais, cronogramas e plantões serão abertos diretamente do Google Drive e atualizados automaticamente nesta pasta
                    {pendingDriveFolder.inspection.modifiedTime
                      ? ` (última atualização em ${new Date(pendingDriveFolder.inspection.modifiedTime).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })})`
                      : ''}.
                  </p>
                  {pendingDriveFolder.inspection.organizerFileLocked && (
                    <p className="text-amber-700 dark:text-amber-300 font-medium">
                      Este organizador está protegido por senha — ela será solicitada ao abrir.
                    </p>
                  )}
                </>
              ) : pendingDriveFolder.inspection?.backupJsonFileName ? (
                <>
                  <p className="font-medium text-blue-700 dark:text-blue-300">
                    Backup encontrado: {pendingDriveFolder.inspection.backupJsonFileName}
                  </p>
                  <p>
                    Os dados desse backup serão carregados automaticamente e salvos como <strong>organizador.json</strong> nesta pasta do Google Drive.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    Nenhum organizador.json encontrado ainda nesta pasta.
                  </p>
                  <p>
                    Ao confirmar, o aplicativo criará e atualizará <strong>organizador.json</strong>, <strong>calendario.ics</strong>, <strong>anexos/</strong> e <strong>backups/</strong> dentro da pasta “{pendingDriveFolder.folderName}” no seu Google Drive.
                  </p>
                </>
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={confirmingDriveFolder}
                onClick={() => setPendingDriveFolder(null)}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={pendingDriveFolder.inspecting || Boolean(pendingDriveFolder.error) || confirmingDriveFolder}
                onClick={() => void handleConfirmDriveFolder()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {confirmingDriveFolder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Confirmar e usar esta pasta</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // ---------------------------------------------------------------- screens
  if (phase !== 'ready' || !data || !folder) {
    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center gap-3 p-6 text-slate-900 dark:text-slate-100">
        {phase === 'loading' || (phase === 'needs-drive-auth' && !gdrive.authReady) ? (
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Carregando organizador" />
        ) : (
          <div className="ld-glass-main rounded-2xl p-6 sm:p-8 max-w-md w-full flex flex-col items-center gap-3 shadow-lg">
            <div className="w-12 h-12 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 flex items-center justify-center">
              {folder?.kind === 'gdrive' ? (
                <Cloud className="w-7 h-7 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              ) : (
                <CalendarDays className="w-7 h-7 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              )}
            </div>
            <h2 className="text-xl font-semibold">Organizador</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Provas, cronograma de estudos com revisões espaçadas, múltiplas escalas de plantão e quadros de tarefas salvos numa pasta local ou direto no seu Google Drive.
            </p>
            {(phase === 'error' || (phase === 'locked' && error)) && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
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
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-full">
                  {folder.name}
                </span>
                <input id="ld-org-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-sm" />
                <button type="submit" disabled={unlocking || !password} className="ld-btn-primary h-10 w-full rounded-lg text-sm font-medium disabled:opacity-60">
                  {unlocking ? 'Abrindo…' : 'Desbloquear'}
                </button>
              </form>
            ) : phase === 'needs-drive-auth' && folder?.kind === 'gdrive' ? (
              <div className="w-full flex flex-col items-center gap-2.5 pt-1">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  A pasta <strong>“{folder.name}”</strong> está no seu Google Drive. Entre com sua conta Google para abrir seus dados.
                </p>
                <button
                  type="button"
                  disabled={gdrive.authBusy}
                  onClick={() => void gdrive.signIn()}
                  className="inline-flex items-center justify-center gap-2.5 h-10 px-5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 shadow-sm text-sm font-medium transition-colors disabled:opacity-60"
                >
                  {gdrive.authBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  ) : (
                    <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                  )}
                  <span>{gdrive.authBusy ? 'Conectando…' : 'Entrar com o Google'}</span>
                </button>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button type="button" onClick={openDriveFolderPicker} className="text-xs text-blue-700 dark:text-blue-300 hover:underline">
                    Escolher outra pasta do Drive
                  </button>
                  {supported && (
                    <button type="button" onClick={() => void chooseLocalFolder()} className="text-xs text-slate-600 dark:text-slate-400 hover:underline">
                      Usar pasta local
                    </button>
                  )}
                </div>
              </div>
            ) : phase === 'needs-permission' && folder ? (
              <div className="w-full flex flex-col items-center gap-2">
                <button type="button" onClick={() => void (async () => { if ((await folderPermission(folder, true)) === 'granted') await openFolder(folder); })()} className="ld-btn-primary h-10 px-4 rounded-lg text-sm font-medium">
                  Permitir acesso a “{folder.name}”
                </button>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button type="button" onClick={() => void chooseLocalFolder()} className="text-xs text-blue-700 dark:text-blue-300 hover:underline">
                    Usar outra pasta local
                  </button>
                  <button type="button" onClick={openDriveFolderPicker} className="text-xs text-blue-700 dark:text-blue-300 hover:underline">
                    Usar pasta do Google Drive
                  </button>
                </div>
              </div>
            ) : (
              <div className="w-full flex flex-col gap-2 pt-1">
                {supported && (
                  <button type="button" onClick={() => void chooseLocalFolder()} className="ld-btn-primary inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg text-sm font-medium">
                    <FolderOpen className="w-4 h-4" aria-hidden="true" /> Escolher pasta do organizador (HD)
                  </button>
                )}
                <button
                  type="button"
                  onClick={openDriveFolderPicker}
                  className={`inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg text-sm font-medium transition-colors ${
                    supported
                      ? 'border border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100'
                      : 'ld-btn-primary'
                  }`}
                >
                  <Cloud className={supported ? 'w-4 h-4 text-blue-600 dark:text-blue-400' : 'w-4 h-4'} aria-hidden="true" />
                  <span>Escolher pasta do Google Drive</span>
                </button>
                {!supported && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Para usar uma pasta local do HD, abra no Chrome, Edge ou aplicativo instalado. Com o Google Drive funciona em qualquer navegador.
                  </p>
                )}
              </div>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">Dentro da pasta escolhida ficam organizador.json, calendario.ics (Google Agenda / Outlook), anexos/ e backups/ diários.</p>
          </div>
        )}
        {drivePickerModals}
      </div>
    );
  }

  const board = activeBoard(data);
  const lightBoard = boardIsLight(board);
  const card = openCard ? data.cards.find((c) => c.id === openCard) ?? null : null;
  const savedLabel =
    saveState.kind === 'saving'
      ? 'Salvando…'
      : saveState.kind === 'error'
        ? `Não salvou: ${saveState.msg}`
        : saveState.at
          ? `Salvo às ${new Date(saveState.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
          : '';

  const workspaceTabs: ReadonlyArray<{ id: BoardTab; label: string; icon: ReactNode }> = [
    { id: 'board', label: 'Quadro', icon: <Columns3 className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'exams', label: 'Provas', icon: <GraduationCap className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'editais', label: 'Editais', icon: <BookMarked className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'study', label: 'Cronograma', icon: <BookOpen className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'shifts', label: 'Plantões', icon: <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'calendar', label: 'Calendário', icon: <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'table', label: 'Tabela', icon: <Table2 className="w-3.5 h-3.5" aria-hidden="true" /> },
  ];
  const currentTabMeta = workspaceTabs.find((w) => w.id === tab) ?? workspaceTabs[0];

  return (
    <FolderContext.Provider value={folder}>
      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col bg-slate-100/80 dark:bg-slate-950/80 text-slate-900 dark:text-slate-100">
        <div className="flex-1 min-h-0 overflow-y-auto">
          {/* Executive KPI summary bar: next exam, next shift, weekly study goal, spaced reviews */}
          <div className="p-2 sm:p-3 pb-0 sm:pb-0">
            <OrganizerSummaryBar data={data} today={today} onJump={handleSummaryJump} />
          </div>

          {/* Calendar on top, wired to boards, shifts, exams, and reviews */}
          <div className="p-2 sm:p-3 pb-0 sm:pb-0">
            <TopCalendar data={data} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
          </div>

          <div className="h-[calc(100dvh-8rem)] min-h-[540px] flex gap-3 p-2 sm:p-3 pb-16">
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
                className={`flex-1 min-w-0 min-h-0 flex flex-col rounded-xl overflow-hidden shadow-md bg-cover bg-center ${boardBgClass(board.background)} [contain:paint]`}
                style={bgImage ? { backgroundImage: `url(${bgImage})` } : undefined}
              >
                <div
                  className={`relative z-30 flex flex-wrap items-center gap-2 px-3 py-2 backdrop-blur-md border-b ${
                    lightBoard
                      ? 'bg-white/70 border-slate-200/70 text-slate-900'
                      : bgImage
                        ? 'bg-slate-950/55 border-white/15 text-white'
                        : 'bg-slate-950/30 border-white/15 text-white'
                  }`}
                >
                  <h1 className="text-sm sm:text-base font-bold truncate max-w-[180px]">{board.name}</h1>

                  {/* Direct 1-click workspace navigation bar */}
                  <div
                    role="tablist"
                    aria-label="Seções do organizador"
                    className={`hidden md:inline-flex items-center gap-0.5 p-0.5 rounded-lg overflow-x-auto max-w-full ${
                      lightBoard ? 'bg-slate-900/5' : 'bg-black/20'
                    }`}
                  >
                    {workspaceTabs.map((item) => {
                      const active = tab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setTab(item.id)}
                          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-all ${
                            active
                              ? lightBoard
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'bg-white/95 text-slate-900 shadow-sm'
                              : lightBoard
                                ? 'text-slate-700 hover:bg-white/60'
                                : 'text-white/90 hover:bg-white/15'
                          }`}
                        >
                          {item.icon}
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Compact dropdown for narrow screens */}
                  <button
                    type="button"
                    onClick={() => setPopover(popover === 'views' ? null : 'views')}
                    aria-label="Visualizações"
                    aria-expanded={popover === 'views'}
                    className="md:hidden h-8 px-2.5 rounded-lg bg-white/20 hover:bg-white/30 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
                  >
                    {currentTabMeta.icon}
                    <span>{currentTabMeta.label}</span>
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setPopover(popover === 'folder' ? null : 'folder')}
                    title={
                      folder.kind === 'gdrive'
                        ? `Pasta no Google Drive: ${folder.name} (clique para trocar)`
                        : `Pasta local: ${folder.name} (clique para trocar)`
                    }
                    aria-expanded={popover === 'folder'}
                    className="hidden xl:inline-flex items-center gap-1.5 h-8 px-2 rounded-lg hover:bg-white/20 text-xs whitespace-nowrap"
                  >
                    {folder.kind === 'gdrive' ? (
                      <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span className="max-w-[140px] truncate">{folder.name}</span>
                    <ChevronDown className="w-3 h-3 opacity-75" aria-hidden="true" />
                  </button>
                  <span className={`hidden sm:inline text-xs tabular-nums ${lightBoard ? 'text-slate-700' : 'text-white/85'}`} role="status" aria-live="polite">
                    {savedLabel}
                  </span>
                  <span className="flex-1" />
                  {(tab === 'board' || tab === 'table' || tab === 'calendar') && (
                    <button
                      type="button"
                      onClick={() => setPopover(popover === 'filter' ? null : 'filter')}
                      aria-label="Filtrar cartões"
                      aria-expanded={popover === 'filter'}
                      className={`h-8 px-2 rounded-lg inline-flex items-center gap-1 ${filterActive(filter) ? 'bg-white text-slate-900 shadow-sm' : 'hover:bg-white/20'}`}
                    >
                      <ListFilter className="w-4 h-4" aria-hidden="true" />
                      {filterActive(filter) && <span className="text-xs font-semibold">Filtro ativo</span>}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPopover(popover === 'drive' ? null : 'drive')}
                    aria-label="Pasta e backup no Google Drive"
                    title={
                      folder.kind === 'gdrive'
                        ? `Sincronizando direto com "${folder.name}" no Google Drive`
                        : 'Google Drive (escolher pasta ou fazer backup)'
                    }
                    aria-expanded={popover === 'drive'}
                    className="relative h-8 w-8 rounded-lg hover:bg-white/20 flex items-center justify-center"
                  >
                    <Cloud className="w-4 h-4" />
                    {(gdrive.isConnected || folder.kind === 'gdrive') && (
                      <span
                        className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                          folder.kind === 'gdrive' && !gdrive.isConnected
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPopover(popover === 'settings' ? null : 'settings')}
                    aria-label="Lembretes, modelos, automações e senha"
                    title="Lembretes, modelos, automações e senha"
                    aria-expanded={popover === 'settings'}
                    className="h-8 w-8 rounded-lg hover:bg-white/20 flex items-center justify-center"
                  >
                    <Settings2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPopover(popover === 'menu' ? null : 'menu')}
                    aria-label="Menu do quadro"
                    aria-expanded={popover === 'menu'}
                    className="h-8 w-8 rounded-lg hover:bg-white/20 flex items-center justify-center"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                  {popover === 'folder' && (
                    <Popover title="Pasta do organizador" onClose={() => setPopover(null)} className="left-48 top-12 w-72">
                      <div className="px-2.5 py-2 mb-1 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 text-xs">
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          {folder.kind === 'gdrive' ? 'Sincronizando direto no Google Drive' : 'Salvando em pasta local'}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate block mt-0.5">
                          {folder.name}
                        </span>
                      </div>
                      <MenuItem
                        icon={<Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                        onClick={openDriveFolderPicker}
                      >
                        {folder.kind === 'gdrive' ? 'Trocar pasta do Google Drive…' : 'Usar pasta do Google Drive…'}
                      </MenuItem>
                      {supported && (
                        <MenuItem
                          icon={<HardDrive className="w-4 h-4 text-slate-600 dark:text-slate-300" />}
                          onClick={() => void chooseLocalFolder()}
                        >
                          {folder.kind === 'local' ? 'Trocar pasta local…' : 'Usar pasta local do HD…'}
                        </MenuItem>
                      )}
                    </Popover>
                  )}
                  {popover === 'drive' && (
                    <Popover title="Google Drive" onClose={() => setPopover(null)} className="right-12 top-12 w-72">
                      {folder.kind === 'gdrive' && (
                        <div className="px-2.5 py-2 mb-1 rounded-lg bg-blue-50/90 dark:bg-blue-950/50 border border-blue-200/70 dark:border-blue-800/60 text-xs">
                          <span className="block text-[11px] text-blue-700 dark:text-blue-300 font-medium">
                            Pasta ativa no Google Drive
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate block mt-0.5">
                            {folder.name}
                          </span>
                        </div>
                      )}
                      <MenuItem
                        icon={<Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                        onClick={openDriveFolderPicker}
                      >
                        {folder.kind === 'gdrive' ? 'Trocar pasta do Google Drive…' : 'Selecionar pasta do Google Drive…'}
                      </MenuItem>
                      {folder.kind === 'gdrive' && supported && (
                        <MenuItem
                          icon={<HardDrive className="w-4 h-4 text-slate-600 dark:text-slate-300" />}
                          onClick={() => void chooseLocalFolder()}
                        >
                          Voltar para pasta local do HD…
                        </MenuItem>
                      )}
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <MenuItem
                        icon={<CloudUpload className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                        onClick={handleBackupOrganizerToDrive}
                      >
                        Salvar cópia de backup no Drive
                      </MenuItem>
                      <MenuItem
                        icon={<CloudDownload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                        onClick={handleOpenDriveRestoreModal}
                      >
                        Mesclar backup do Drive…
                      </MenuItem>
                      <p className="px-2.5 pt-2 pb-1 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-1">
                        {folder.kind === 'gdrive'
                          ? 'Todas as alterações são gravadas direto na pasta selecionada no seu Google Drive.'
                          : 'Você pode usar uma pasta local ou vincular direto uma pasta do Google Drive.'}
                      </p>
                    </Popover>
                  )}
                  {popover === 'views' && (
                    <Popover title="Seções do organizador" onClose={() => setPopover(null)} className="left-3 top-12">
                      {workspaceTabs.map((item) => (
                        <MenuItem
                          key={item.id}
                          icon={item.icon}
                          onClick={() => {
                            setTab(item.id);
                            setPopover(null);
                          }}
                        >
                          <span className="flex-1">{item.label}</span>
                          {tab === item.id && <span aria-label="selecionado">✓</span>}
                        </MenuItem>
                      ))}
                    </Popover>
                  )}
                  {popover === 'settings' && (
                    <SettingsPanel
                      data={data}
                      board={board}
                      update={update}
                      locked={Boolean(lock)}
                      onSetPassword={setOrganizerPassword}
                      onLockNow={() => void lockNow()}
                      onOpenCard={(id) => {
                        setPopover(null);
                        setOpenCard(id);
                      }}
                      onClose={() => setPopover(null)}
                    />
                  )}
                  {popover === 'filter' && (
                    <FilterPanel filter={filter} onChange={setFilter} labels={data.labels} onClose={() => setPopover(null)} />
                  )}
                  {popover === 'menu' && (
                    <BoardMenu
                      data={data}
                      board={board}
                      update={update}
                      onClose={() => setPopover(null)}
                      onOpenCard={(id) => {
                        setPopover(null);
                        setOpenCard(id);
                      }}
                    />
                  )}
                </div>

                {tab === 'board' ? (
                  <BoardView data={data} board={board} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} />
                ) : tab === 'exams' ? (
                  <ExamsView data={data} today={today} update={update} onNotify={onNotify} />
                ) : tab === 'editais' ? (
                  <EditaisView data={data} today={today} update={update} onNotify={onNotify} onOpenExams={() => setTab('exams')} />
                ) : tab === 'study' ? (
                  <StudyScheduleView key={studySubTab} data={data} today={today} initialSubTab={studySubTab} update={update} onNotify={onNotify} />
                ) : tab === 'shifts' ? (
                  <ShiftsView data={data} today={today} update={update} onNotify={onNotify} />
                ) : tab === 'table' ? (
                  <TableView data={data} board={board} visible={visible} labels={labels} onOpenCard={setOpenCard} update={update} />
                ) : (
                  <CalendarView data={data} visible={visible} labels={labels} today={today} update={update} onOpenCard={setOpenCard} onNotify={onNotify} />
                )}
              </section>
            )}
          </div>
        </div>

        {/* Bottom switcher with frosted glass */}
        <nav
          aria-label="Painéis do organizador"
          className="ld-glass-popover absolute bottom-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1 rounded-xl shadow-lg max-w-[calc(100%-1rem)] overflow-x-auto"
        >
          {(
            [
              ['inbox', 'Caixa de entrada', <Inbox key="i" className="w-4 h-4" />],
              ['planner', 'Planejador', <CalendarDays key="p" className="w-4 h-4" />],
              ['board', 'Área principal', <KanbanSquare key="b" className="w-4 h-4" />],
            ] as const
          ).map(([k, label, icon]) => (
            <button
              key={k}
              type="button"
              aria-pressed={shown[k]}
              onClick={() => togglePanel(k)}
              className={`relative h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap transition-colors ${
                shown[k]
                  ? 'bg-blue-50/90 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
              }`}
            >
              {icon}
              <span className="hidden sm:inline">{label}</span>
              <span className="sm:hidden sr-only">{label}</span>
              {shown[k] && <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-4 h-0.5 rounded bg-blue-600" aria-hidden="true" />}
            </button>
          ))}
          <span className="w-px h-6 bg-slate-200/80 dark:bg-slate-700/80" aria-hidden="true" />
          <div className="relative">
            <button
              type="button"
              onClick={() => setPopover(popover === 'boards' ? null : 'boards')}
              aria-expanded={popover === 'boards'}
              className="h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap hover:bg-slate-100/80 dark:hover:bg-slate-800/80"
            >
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

        {driveBackupsModalOpen && (
          <div
            className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Restaurar backup do Google Drive"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Restaurar Organizador e Editais do Google Drive
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Mescla os dados do backup selecionado com seus dados locais sem apagar itens mais recentes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDriveBackupsModalOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!gdrive.accessToken ? (
                <div className="mt-4 p-4 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40 text-xs space-y-3">
                  <p className="text-slate-700 dark:text-slate-200">
                    Conecte sua conta do Google para listar seus backups salvos na nuvem.
                  </p>
                  <button
                    type="button"
                    disabled={gdrive.authBusy}
                    onClick={() => {
                      void gdrive.signIn().then((session) => {
                        if (session) void loadOrganizerDriveBackups(session.accessToken);
                      });
                    }}
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
                  >
                    {gdrive.authBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cloud className="w-3.5 h-3.5" />}
                    <span>Entrar com o Google</span>
                  </button>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {driveBackupsLoading ? (
                      <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Procurando backups no Google Drive...</span>
                      </div>
                    ) : driveBackups.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Nenhum backup do Organizador encontrado ainda no Google Drive.
                      </div>
                    ) : (
                      driveBackups.map((backup) => {
                        const active = selectedRestoreBackup?.id === backup.id;
                        return (
                          <button
                            key={backup.id}
                            type="button"
                            onClick={() => setSelectedRestoreBackup(backup)}
                            className={`w-full px-3 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                              active
                                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span className="truncate">{backup.name}</span>
                            <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                              {backup.modifiedTime
                                ? new Date(backup.modifiedTime).toLocaleDateString('pt-BR')
                                : ''}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDriveBackupsModalOpen(false)}
                      disabled={restoringDriveBackup}
                      className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={!selectedRestoreBackup || restoringDriveBackup}
                      onClick={async () => {
                        if (!selectedRestoreBackup || !gdrive.accessToken) return;
                        setRestoringDriveBackup(true);
                        try {
                          const { blob } = await downloadDriveFileBlob(
                            gdrive.accessToken,
                            selectedRestoreBackup
                          );
                          const parsed = JSON.parse(await blob.text()) as OrgData;
                          if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.boards)) {
                            throw new Error('O arquivo selecionado não é um backup válido do Organizador.');
                          }
                          update((cur) => mergeOrganizer(cur, parsed, 0));
                          setDriveBackupsModalOpen(false);
                          onNotify({
                            type: 'success',
                            title: 'Backup do Google Drive restaurado',
                            description: `Dados mesclados a partir de "${selectedRestoreBackup.name}".`,
                          });
                        } catch (err) {
                          onNotify({
                            type: 'error',
                            title: 'Erro ao restaurar backup',
                            description: err instanceof Error ? err.message : 'Arquivo inválido.',
                          });
                        } finally {
                          setRestoringDriveBackup(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-40"
                    >
                      {restoringDriveBackup ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CloudDownload className="w-3.5 h-3.5" />
                      )}
                      <span>Confirmar restauração</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        {drivePickerModals}
      </div>
    </FolderContext.Provider>
  );
}
