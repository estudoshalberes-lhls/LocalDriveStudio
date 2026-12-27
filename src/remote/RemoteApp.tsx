import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ShieldCheck,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  FolderCog,
  Clapperboard,
  Download,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  MoreVertical,
  Music2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Save,
  Search,
  SkipForward,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { RemoteOrganizer } from './RemoteOrganizer';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { VideoCategoryFolders } from '../components/VideoCategoryFolders';
import type { EditorHandle } from '../components/editors/types';
import type { LocalEntry } from '../types/files';
import { classifyFile, formatBytes, getExtension, guessMimeType, isImageExtension } from '../utils/fileHelpers';
import {
  buildVideoItems,
  formatEpisodeCode,
  formatSeasonGroupLabel,
  groupSeries,
  parseVideoFolderMap,
  type SeriesGroup,
  type VideoFolderMap,
  type VideoItem,
} from '../utils/videoLibrary';
import {
  loadProgress,
  RemoteError,
  remoteApi,
  saveProgress,
  syncProgress,
  type RemoteListEntry,
  type RemoteShareInfo,
} from './api';
import { downloadOffline, getOfflineFile, isOffline, listOffline, offlineSupported, removeOffline, type OfflineItem } from './offline';

const DocxEditor = lazy(() => import('../components/editors/DocxEditor').then((m) => ({ default: m.DocxEditor })));
const SheetEditor = lazy(() => import('../components/editors/SheetEditor').then((m) => ({ default: m.SheetEditor })));
const TextCodeEditor = lazy(() => import('../components/editors/TextCodeEditor').then((m) => ({ default: m.TextCodeEditor })));
const PdfEditor = lazy(() => import('../components/editors/PdfEditor').then((m) => ({ default: m.PdfEditor })));

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const joinPath = (a: string, b: string) => (a ? `${a}/${b}` : b);
const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');
const baseName = (p: string) => p.split('/').pop() || p;

type Tab = 'files' | 'videos' | 'music' | 'organizer';
type Opened =
  | { type: 'video'; path: string; queue: string[] }
  | { type: 'image'; path: string; siblings: string[] }
  | { type: 'editor'; entry: LocalEntry };

function toLocalEntry(parent: string, e: RemoteListEntry): LocalEntry {
  const { category, editorKind } = classifyFile(e.name, e.kind);
  return {
    path: joinPath(parent, e.name),
    parentPath: parent,
    name: e.name,
    kind: e.kind,
    extension: getExtension(e.name),
    category,
    editorKind,
    size: e.size,
    lastModified: e.lastModified,
    mimeType: e.kind === 'file' ? guessMimeType(e.name) : '',
  };
}

// ============================================================================
export function RemoteApp() {
  const [computer, setComputer] = useState('');
  const [hasOrganizer, setHasOrganizer] = useState(false);
  const [secure, setSecure] = useState<{ port: number; active: boolean } | null>(null);
  const [secureHelp, setSecureHelp] = useState(false);
  const [secureHidden, setSecureHidden] = useState(() => {
    try {
      return localStorage.getItem('ld-remote-secure-hidden') === '1';
    } catch {
      return false;
    }
  });
  const [shares, setShares] = useState<RemoteShareInfo[] | null>(null);
  const [shareId, setShareId] = useState<string>(() => localStorage.getItem('ld-remote-share') || '');
  const [fatal, setFatal] = useState<{ status: number; message: string } | null>(null);
  const [tab, setTab] = useState<Tab>('files');
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [nowPlaying, setNowPlaying] = useState<{ queue: string[]; index: number } | null>(null);
  const [offlineItems] = useState<OfflineItem[]>(() => listOffline());
  const [offlinePlaying, setOfflinePlaying] = useState<OfflineItem | null>(null);

  // Follow the phone's light/dark setting.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('dark', mq.matches);
    apply();
    mq.addEventListener('change', apply);
    document.title = 'LocalDrive no celular';
    // "Adicionar à tela inicial" opens straight at /remoto.
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'manifest';
      document.head.appendChild(link);
    }
    link.href = '/remoto/manifest.webmanifest';
    return () => mq.removeEventListener('change', apply);
  }, []);

  const notify = useCallback((text: string, error = false) => {
    setToast({ text, error });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 3500);
  }, []);

  const connect = useCallback(async () => {
    setFatal(null);
    try {
      const s = await remoteApi.session();
      setComputer(s.computer);
      setHasOrganizer(Boolean(s.organizer));
      setSecure(s.secure ?? null);
      setShares(s.shares);
      setShareId((cur) => (s.shares.some((x) => x.id === cur) ? cur : s.shares[0]?.id ?? ''));
    } catch (err) {
      const e = err as RemoteError;
      setFatal({ status: e.status ?? 0, message: e.message || 'Não foi possível falar com o computador.' });
    }
  }, []);
  useEffect(() => {
    void connect();
  }, [connect]);
  useEffect(() => {
    if (shareId) localStorage.setItem('ld-remote-share', shareId);
  }, [shareId]);

  const share = shares?.find((s) => s.id === shareId) ?? null;

  if (fatal) {
    return (
      <Screen>
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 gap-3">
          <HardDrive className="w-10 h-10 text-slate-400" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
            {fatal.status === 401 ? 'Este celular não está conectado' : 'Computador indisponível'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm">
            {fatal.status === 401
              ? 'No computador, abra o LocalDrive Studio › Ferramentas › Acesso pelo celular e leia o QR code com a câmera.'
              : fatal.message}
          </p>
          <button type="button" onClick={() => void connect()} className="mt-2 inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium">
            <RefreshCw className="w-4 h-4" aria-hidden="true" /> Tentar de novo
          </button>
          {offlineItems.length > 0 && (
            <div className="mt-6 w-full max-w-sm text-left">
              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-2">Disponível sem conexão</h2>
              <ul className="mt-1">
                {offlineItems.map((i) => (
                  <li key={i.share + i.path}>
                    <button type="button" onClick={() => setOfflinePlaying(i)} className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
                      <Play className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
                      <span className="text-sm truncate">{i.name.replace(/\.[^.]+$/, '')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {offlinePlaying && <OfflinePlayer item={offlinePlaying} onClose={() => setOfflinePlaying(null)} />}
      </Screen>
    );
  }

  if (!shares) {
    return (
      <Screen>
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Conectando" />
        </div>
      </Screen>
    );
  }

  return (
    <Screen>
      <header className="shrink-0 px-4 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center text-sm font-bold" aria-hidden="true">
            L
          </div>
          <div className="min-w-0">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-none">Conectado a</p>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">{computer}</p>
          </div>
          {shares.length > 1 && (
            <select
              aria-label="Pasta do computador"
              value={shareId}
              onChange={(e) => setShareId(e.target.value)}
              className="ml-auto max-w-[45%] h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-sm text-slate-900 dark:text-slate-100"
            >
              {shares.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      {secure && !secure.active && !secureHidden && (
        <div className="shrink-0 flex items-center gap-2 px-4 py-2 bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/30 text-sm text-amber-900 dark:text-amber-200">
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">Conexão não segura: quem está no mesmo Wi-Fi pode ver os arquivos que você abrir aqui. Ative a conexão segura para proteger seus arquivos (e usar offline, instalar como app e abrir o organizador com senha).</span>
          <button type="button" onClick={() => setSecureHelp(true)} className="font-semibold underline">
            Ativar
          </button>
          <button
            type="button"
            aria-label="Agora não"
            onClick={() => {
              setSecureHidden(true);
              try {
                localStorage.setItem('ld-remote-secure-hidden', '1');
              } catch {
                // ignore
              }
            }}
            className="p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <main className="flex-1 min-h-0 overflow-y-auto">
        {tab === 'organizer' && hasOrganizer ? (
          <RemoteOrganizer notify={notify} />
        ) : !share ? (
          <p className="p-6 text-sm text-slate-600 dark:text-slate-300">Nenhuma pasta foi liberada no computador.</p>
        ) : tab === 'files' ? (
          <FilesView key={share.id} share={share} notify={notify} onOpen={setOpened} onPlayAudio={(queue, index) => setNowPlaying({ queue, index })} />
        ) : tab === 'videos' ? (
          <VideosView key={share.id} share={share} onPlay={(path, queue) => setOpened({ type: 'video', path, queue })} />
        ) : (
          <MusicView key={share.id} share={share} onPlay={(queue, index) => setNowPlaying({ queue, index })} />
        )}
      </main>

      {share && nowPlaying && (
        <MiniPlayer share={share} queue={nowPlaying.queue} index={nowPlaying.index} onIndex={(i) => setNowPlaying((n) => (n ? { ...n, index: i } : n))} onClose={() => setNowPlaying(null)} />
      )}

      <nav aria-label="Seções" className={`shrink-0 grid ${hasOrganizer ? 'grid-cols-4' : 'grid-cols-3'} border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pb-[env(safe-area-inset-bottom)]`}>
        {(
          [
            ['files', 'Arquivos', Folder],
            ['videos', 'Vídeos', Clapperboard],
            ['music', 'Músicas', Music2],
            ...(hasOrganizer ? ([['organizer', 'Agenda', CalendarDays]] as const) : []),
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`h-14 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${tab === id ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}`}
          >
            <Icon className="w-5 h-5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      {share && opened?.type === 'video' && (
        <VideoPlayer share={share} path={opened.path} queue={opened.queue} onChange={(p) => setOpened({ ...opened, path: p })} onClose={() => setOpened(null)} />
      )}
      {share && opened?.type === 'image' && (
        <ImageViewer share={share} path={opened.path} siblings={opened.siblings} onChange={(p) => setOpened({ ...opened, path: p })} onClose={() => setOpened(null)} />
      )}
      {share && opened?.type === 'editor' && (
        <RemoteEditor share={share} entry={opened.entry} notify={notify} onClose={() => setOpened(null)} />
      )}

      {secureHelp && secure && (
        <Sheet title="Conexão segura" onClose={() => setSecureHelp(false)}>
          <div className="px-3 pb-3" onClick={(e) => e.stopPropagation()}>
          <ol className="list-decimal pl-5 space-y-3 text-sm text-slate-700 dark:text-slate-200">
            <li>
              <a href="/remoto/certificado" download="LocalDrive-Studio.crt" className="font-semibold text-blue-700 dark:text-blue-300 underline">
                Baixe o certificado deste computador
              </a>
              .
            </li>
            <li>
              <strong>Android:</strong> Configurações › Segurança (ou Biometria e segurança) › Mais configurações › Criptografia e credenciais › Instalar certificado › <em>Certificado CA</em> › escolha o arquivo baixado.
            </li>
            <li>
              <strong>iPhone:</strong> abra o arquivo baixado e permita o perfil; depois Ajustes › Geral › VPN e Gerenciamento de Dispositivos › instale; e Ajustes › Geral › Sobre › Ajustes de Confiança de Certificados › ative “LocalDrive Studio”.
            </li>
            <li>
              <a href={`https://${location.hostname}:${secure.port}/remoto`} className="font-semibold text-blue-700 dark:text-blue-300 underline">
                Abra o endereço seguro
              </a>{' '}
              e, se quiser, adicione à tela inicial.
            </li>
          </ol>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">O certificado vale só para este computador na sua rede. Faça isso uma vez por celular.</p>
          </div>
        </Sheet>
      )}

      {toast && (
        <div role={toast.error ? 'alert' : 'status'} className={`fixed left-4 right-4 bottom-24 z-[90] rounded-xl px-4 py-3 text-sm shadow-lg ${toast.error ? 'bg-red-600 text-white' : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'}`}>
          {toast.text}
        </div>
      )}
    </Screen>
  );
}

/** Plays a saved copy while the computer is unreachable. */
function OfflinePlayer({ item, onClose }: { item: OfflineItem; onClose: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let u = '';
    void getOfflineFile(item.share, item.path).then((f) => {
      if (f) {
        u = URL.createObjectURL(f);
        setUrl(u);
      }
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [item]);
  const isAudio = AUDIO_RE.test(item.path);
  return (
    <div className="fixed inset-0 z-[85] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="flex items-center gap-2 px-3 py-2 text-white">
        <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 rounded-full hover:bg-white/10">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <p className="min-w-0 flex-1 text-sm truncate">{item.name}</p>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center">
        {url && (isAudio ? <audio src={url} controls autoPlay className="w-full px-4" /> : <video src={url} controls autoPlay playsInline className="max-w-full max-h-full" />)}
      </div>
    </div>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return <div className="h-[100dvh] flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">{children}</div>;
}

// ============================================================================
// Files
function FilesView({
  share,
  notify,
  onOpen,
  onPlayAudio,
}: {
  share: RemoteShareInfo;
  notify: (t: string, e?: boolean) => void;
  onOpen: (o: Opened) => void;
  onPlayAudio: (queue: string[], index: number) => void;
}) {
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<LocalEntry[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [menuFor, setMenuFor] = useState<LocalEntry | null>(null);
  const [uploads, setUploads] = useState<{ name: string; ratio: number }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await remoteApi.list(share.id, path);
      const list = res.entries.map((e) => toLocalEntry(path, e));
      list.sort((a, b) => (a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'directory' ? -1 : 1));
      setEntries(list);
    } catch (err) {
      setEntries([]);
      setError((err as Error).message);
    }
  }, [path, share.id]);
  useEffect(() => {
    setEntries(null);
    setFilter('');
    void load();
  }, [load]);

  // Android back button goes up a folder instead of leaving the page.
  useEffect(() => {
    if (!path) return;
    const onPop = () => setPath(parentOf(path));
    window.history.pushState({ ld: path }, '');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [path]);

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (entries ?? []).filter((e) => !f || e.name.toLowerCase().includes(f));
  }, [entries, filter]);

  const open = (e: LocalEntry) => {
    if (e.kind === 'directory') {
      setPath(e.path);
      return;
    }
    const files = (entries ?? []).filter((x) => x.kind === 'file');
    const ext = e.extension;
    const cat = e.category;
    if (cat === 'media' && /^(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|aiff?|alac)$/.test(ext)) {
      const queue = files.filter((x) => /^(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|aiff?|alac)$/.test(x.extension)).map((x) => x.path);
      onPlayAudio(queue, Math.max(0, queue.indexOf(e.path)));
      return;
    }
    if (cat === 'media' && /^(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|ts|m2ts|3gp|ogv)$/.test(ext)) {
      onOpen({ type: 'video', path: e.path, queue: files.filter((x) => /^(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|ts|m2ts|3gp|ogv)$/.test(x.extension)).map((x) => x.path) });
      return;
    }
    if (isImageExtension(ext) && !/^(heic|heif|tiff?|psd|raw|cr2|nef|dng)$/.test(ext)) {
      onOpen({ type: 'image', path: e.path, siblings: files.filter((x) => isImageExtension(x.extension)).map((x) => x.path) });
      return;
    }
    if (['docx', 'spreadsheet', 'text', 'pdf'].includes(e.editorKind)) {
      if (e.size > 60 * 1024 * 1024) {
        notify('Arquivo grande demais para editar no celular. Use “Baixar”.', true);
        return;
      }
      onOpen({ type: 'editor', entry: e });
      return;
    }
    window.location.href = remoteApi.fileUrl(share.id, e.path, true);
  };

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = Array.from(list);
    setUploads(files.map((f) => ({ name: f.name, ratio: 0 })));
    let ok = 0;
    // Up to 3 files at once: many small photos no longer wait in line.
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next;
        next += 1;
        try {
          await remoteApi.putFile(share.id, joinPath(path, files[i].name), files[i], 'new', (r) =>
            setUploads((u) => u.map((x, j) => (j === i ? { ...x, ratio: r } : x)))
          );
          ok += 1;
        } catch (err) {
          notify(`${files[i].name}: ${(err as Error).message}`, true);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
    setUploads([]);
    if (ok) notify(ok === 1 ? 'Arquivo enviado para o computador.' : `${ok} arquivos enviados para o computador.`);
    void load();
  };

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      notify(done);
      void load();
    } catch (err) {
      notify((err as Error).message, true);
    }
  };

  const crumbs = path ? path.split('/') : [];

  return (
    <div className="pb-6">
      <div className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur px-4 pt-3 pb-2 space-y-2">
        <nav aria-label="Caminho" className="flex items-center gap-1 text-sm overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          {path && (
            <button type="button" onClick={() => setPath(parentOf(path))} aria-label="Voltar uma pasta" className="mr-1 p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800">
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <button type="button" onClick={() => setPath('')} className={`font-medium ${path ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-50'}`}>
            {share.name}
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setPath(crumbs.slice(0, i + 1).join('/'))}
                className={i === crumbs.length - 1 ? 'font-medium text-slate-900 dark:text-slate-50' : 'text-slate-500 dark:text-slate-400'}
              >
                {c}
              </button>
            </span>
          ))}
        </nav>
        <div className="flex gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Filtrar nesta pasta</span>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar nesta pasta"
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm"
            />
          </label>
          {share.writable && (
            <>
              <button type="button" onClick={() => fileInput.current?.click()} aria-label="Enviar arquivos do celular" className="h-10 w-10 rounded-lg bg-blue-600 text-white flex items-center justify-center">
                <Upload className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const name = window.prompt('Nome da nova pasta');
                  if (name?.trim()) void act(() => remoteApi.mkdir(share.id, path, name.trim()), 'Pasta criada.');
                }}
                aria-label="Nova pasta"
                className="h-10 w-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-700 dark:text-slate-200"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
            </>
          )}
        </div>
        {uploads.length > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2 text-xs space-y-1" role="status">
            {uploads.map((u, i) => (
              <div key={i}>
                <div className="flex justify-between gap-2">
                  <span className="truncate">{u.name}</span>
                  <span className="tabular-nums">{Math.round(u.ratio * 100)}%</span>
                </div>
                <div className="h-1 rounded bg-slate-200 dark:bg-slate-700 mt-0.5">
                  <div className="h-1 rounded bg-blue-600" style={{ width: `${u.ratio * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p role="alert" className="mx-4 mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!entries ? (
        <div className="flex justify-center py-10">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" aria-label="Carregando" />
        </div>
      ) : shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-slate-500 dark:text-slate-400">{filter ? 'Nada encontrado.' : 'Pasta vazia.'}</p>
      ) : (
        <ul className="px-2">
          {shown.map((e) => (
            <li key={e.path} className="flex items-center">
              <button type="button" onClick={() => open(e)} className="flex-1 min-w-0 flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
                {e.kind === 'directory' ? (
                  <Folder className="w-6 h-6 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                ) : isImageExtension(e.extension) || VIDEO_RE.test(e.name) ? (
                  <Thumb share={share.id} path={e.path} className="w-10 h-10 rounded-md shrink-0" fallback={<FileTypeIcon category={e.category} extension={e.extension} className="w-6 h-6" />} />
                ) : (
                  <FileTypeIcon category={e.category} extension={e.extension} className="w-6 h-6" />
                )}
                <span className="min-w-0">
                  <span className="block text-sm text-slate-900 dark:text-slate-100 truncate">{e.name}</span>
                  {e.kind === 'file' && <span className="block text-xs text-slate-500 dark:text-slate-400">{formatBytes(e.size)}</span>}
                </span>
              </button>
              <button type="button" onClick={() => setMenuFor(e)} aria-label={`Mais ações para ${e.name}`} className="p-3 text-slate-500 dark:text-slate-400">
                <MoreVertical className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {menuFor && (
        <Sheet title={menuFor.name} onClose={() => setMenuFor(null)}>
 {menuFor.kind === 'file' && offlineSupported() && (VIDEO_RE.test(menuFor.name) || AUDIO_RE.test(menuFor.name)) && (
            <SheetButton
              icon={CheckCircle2}
              label={isOffline(share.id, menuFor.path) ? 'Apagar a cópia offline' : 'Guardar para ver offline'}
              onClick={() => {
                const target = menuFor;
                if (isOffline(share.id, target.path)) void removeOffline(share.id, target.path).then(() => notify('Cópia offline apagada.'));
                else {
                  notify('Baixando para ver offline…');
                  void downloadOffline(share.id, target.path, remoteApi.fileUrl(share.id, target.path), () => {})
                    .then(() => notify('Pronto: disponível sem conexão.'))
                    .catch((err) => notify((err as Error).message, true));
                }
              }}
            />
          )}
          {menuFor.kind === 'file' && (
            <SheetButton icon={Download} label="Baixar no celular" onClick={() => (window.location.href = remoteApi.fileUrl(share.id, menuFor.path, true))} />
          )}
          {share.writable && (
            <>
              <SheetButton
                icon={Pencil}
                label="Renomear"
                onClick={() => {
                  const name = window.prompt('Novo nome', menuFor.name);
                  if (name?.trim() && name.trim() !== menuFor.name) void act(() => remoteApi.rename(share.id, menuFor.path, name.trim()), 'Renomeado.');
                }}
              />
              <SheetButton
                icon={Trash2}
                danger
                label="Mover para a Lixeira do computador"
                onClick={() => {
                  if (window.confirm(`Mover “${menuFor.name}” para a Lixeira do computador?`)) void act(() => remoteApi.remove(share.id, menuFor.path), 'Movido para a Lixeira.');
                }}
              />
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="relative w-full rounded-t-2xl bg-white dark:bg-slate-900 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <p className="px-3 py-2 text-sm font-semibold truncate">{title}</p>
        <div onClick={onClose}>{children}</div>
      </div>
    </div>
  );
}

function SheetButton({ icon: Icon, label, onClick, danger }: { icon: typeof Download; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm text-left ${danger ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-slate-100'} active:bg-slate-100 dark:active:bg-slate-800`}>
      <Icon className="w-4 h-4" aria-hidden="true" /> {label}
    </button>
  );
}

// ============================================================================
// Video player: direct streaming with seeking; converted on the computer when
// the phone cannot play the format.
function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s2 = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}` : `${m}:${String(s2).padStart(2, '0')}`;
}

/** Download-for-offline button with progress, for one file. */
function OfflineButton({ share, path, light }: { share: RemoteShareInfo; path: string; light?: boolean }) {
  const [saved, setSaved] = useState(() => isOffline(share.id, path));
  const [ratio, setRatio] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => {
    setSaved(isOffline(share.id, path));
    const on = () => setSaved(isOffline(share.id, path));
    window.addEventListener('ld-offline-change', on);
    return () => {
      window.removeEventListener('ld-offline-change', on);
      ctrl.current?.abort();
    };
  }, [path, share.id]);
  if (!offlineSupported()) return null;
  const cls = light ? 'text-white hover:bg-white/10' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800';
  const start = async () => {
    setErr('');
    setRatio(0);
    ctrl.current = new AbortController();
    try {
      await downloadOffline(share.id, path, remoteApi.fileUrl(share.id, path), setRatio, ctrl.current.signal);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message);
    } finally {
      setRatio(null);
    }
  };
  if (ratio !== null) {
    return (
      <button type="button" onClick={() => ctrl.current?.abort()} className={`px-2 py-1.5 rounded-full text-xs tabular-nums ${cls}`} aria-label={`Baixando ${Math.round(ratio * 100)}%. Toque para cancelar`}>
        {Math.round(ratio * 100)}%
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => (saved ? void removeOffline(share.id, path) : void start())}
        aria-label={saved ? 'Remover da memória do celular' : 'Baixar para ver offline'}
        title={err || (saved ? 'Disponível offline (toque para remover)' : 'Baixar para ver offline')}
        className={`p-2 rounded-full ${cls}`}
      >
        {saved ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <Download className="w-5 h-5" />}
      </button>
      {err && <span role="alert" className="sr-only">{err}</span>}
    </>
  );
}

// Video player: offline copy when saved, else direct streaming with seeking;
// converted on the computer when the phone cannot play the format.
function VideoPlayer({ share, path, queue, onChange, onClose }: { share: RemoteShareInfo; path: string; queue: string[]; onChange: (p: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [converted, setConverted] = useState<{ offset: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [subUrl, setSubUrl] = useState('');
  const [offlineUrl, setOfflineUrl] = useState<string | null | undefined>(undefined);
  const [total, setTotal] = useState(0);
  const [now, setNow] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const progress = useMemo(() => loadProgress(share.id)[path], [path, share.id]);
  const nextPath = queue[queue.indexOf(path) + 1];

  useEffect(() => {
    setConverted(null);
    setFailed(false);
    setTotal(0);
    let url = '';
    setOfflineUrl(undefined);
    void getOfflineFile(share.id, path).then((f) => {
      url = f ? URL.createObjectURL(f) : '';
      setOfflineUrl(f ? url : null);
    });
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, share.id]);

  // Full length of converted streams (the stream itself does not tell it).
  useEffect(() => {
    if (!converted || total) return;
    void remoteApi.probe(share.id, path).then((r) => setTotal(r.duration)).catch(() => {});
  }, [converted, path, share.id, total]);

  // Subtitle with the same name (.srt / .vtt), converted to WebVTT.
  useEffect(() => {
    let revoked = '';
    setSubUrl('');
    const base = path.replace(/\.[^./]+$/, '');
    void (async () => {
      const dir = parentOf(path);
      const list = await remoteApi.list(share.id, dir).catch(() => null);
      const sub = list?.entries.find((e) => e.kind === 'file' && /\.(srt|vtt)$/i.test(e.name) && joinPath(dir, e.name).startsWith(base));
      if (!sub) return;
      const text = await fetch(remoteApi.fileUrl(share.id, joinPath(dir, sub.name))).then((r) => r.text());
      const vtt = /^WEBVTT/.test(text) ? text : 'WEBVTT\n\n' + text.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
      revoked = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      setSubUrl(revoked);
    })();
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [path, share.id]);

  const src =
    offlineUrl && !converted
      ? offlineUrl
      : converted
        ? remoteApi.streamUrl(share.id, path, converted.offset)
        : remoteApi.fileUrl(share.id, path);

  const onLoaded = () => {
    const v = videoRef.current;
    if (!v) return;
    if (!converted && progress && progress.position > 5 && progress.position < progress.duration - 10) v.currentTime = progress.position;
    void v.play().catch(() => {});
  };
  const lastSaved = useRef(0);
  const onTime = () => {
    const v = videoRef.current;
    if (!v) return;
    const pos = (converted?.offset ?? 0) + v.currentTime;
    setNow(pos);
    if (Date.now() - lastSaved.current < 5000) return;
    lastSaved.current = Date.now();
    const dur = converted ? total || progress?.duration || 0 : Number.isFinite(v.duration) ? v.duration : 0;
    saveProgress(share.id, path, { position: pos, duration: dur, updatedAt: Date.now() });
  };
  const onError = () => {
    if (!converted) {
      // Not playable on the phone: ask the computer to convert, from the saved position.
      setConverted({ offset: progress && progress.position < (progress.duration || Infinity) - 10 ? progress.position : 0 });
    } else setFailed(true);
  };
  const seekConverted = (t: number) => {
    setDragging(null);
    setConverted({ offset: Math.max(0, Math.min(total ? total - 1 : t, t)) });
  };

  return (
    <div className="fixed inset-0 z-[85] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label={baseName(path)}>
      <div className="flex items-center gap-1 px-3 py-2 text-white">
        <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 rounded-full hover:bg-white/10">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <p className="min-w-0 flex-1 text-sm font-medium truncate">{baseName(path)}</p>
        {!converted && <OfflineButton share={share} path={path} light />}
        {nextPath && (
          <button type="button" onClick={() => onChange(nextPath)} aria-label="Próximo vídeo" className="p-2 rounded-full hover:bg-white/10">
            <SkipForward className="w-5 h-5" />
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center">
        {failed ? (
          <p className="px-6 text-center text-sm text-white/80">
            Este vídeo não pôde ser reproduzido nem convertido. Instale o ffmpeg no computador ou baixe o arquivo.
          </p>
        ) : offlineUrl === undefined ? (
          <Loader2 className="w-6 h-6 animate-spin text-white/70" aria-label="Carregando" />
        ) : (
          <video
            key={src}
            ref={videoRef}
            src={src}
            controls
            playsInline
            preload="metadata"
            className="max-w-full max-h-full"
            onLoadedMetadata={onLoaded}
            onTimeUpdate={onTime}
            onError={onError}
            onEnded={() => {
              saveProgress(share.id, path, null);
              if (nextPath) onChange(nextPath);
            }}
          >
            {subUrl && <track kind="subtitles" srcLang="pt" label="Legenda" src={subUrl} default />}
          </video>
        )}
      </div>
      {converted && !failed && (
        <div className="px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white">
          <p className="text-[11px] text-white/60 mb-1">Convertido no computador para o celular. Use esta barra para avançar ou voltar.</p>
          {total > 0 ? (
            <div className="flex items-center gap-3">
              <span className="text-xs tabular-nums w-14 text-right">{fmtTime(dragging ?? now)}</span>
              <input
                type="range"
                min={0}
                max={Math.floor(total)}
                step={1}
                value={Math.floor(dragging ?? now)}
                aria-label="Posição no vídeo"
                aria-valuetext={`${fmtTime(dragging ?? now)} de ${fmtTime(total)}`}
                onChange={(e) => setDragging(Number(e.target.value))}
                onPointerUp={(e) => seekConverted(Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => seekConverted(Number((e.target as HTMLInputElement).value))}
                className="flex-1 accent-blue-500"
              />
              <span className="text-xs tabular-nums w-14">{fmtTime(total)}</span>
            </div>
          ) : (
            <span className="flex justify-center gap-2">
              {[-60, 60, 300].map((d) => (
                <button key={d} type="button" className="px-3 py-1.5 rounded-full bg-white/15 text-white text-xs" onClick={() => seekConverted(now + d)}>
                  {d > 0 ? `+${d / 60} min` : `${d / 60} min`}
                </button>
              ))}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function ImageViewer({ share, path, siblings, onChange, onClose }: { share: RemoteShareInfo; path: string; siblings: string[]; onChange: (p: string) => void; onClose: () => void }) {
  const i = siblings.indexOf(path);
  const touch = useRef<number | null>(null);
  const go = (d: number) => {
    const n = siblings[i + d];
    if (n) onChange(n);
  };
  return (
    <div
      className="fixed inset-0 z-[85] bg-black flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={baseName(path)}
      onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touch.current === null) return;
        const dx = e.changedTouches[0].clientX - touch.current;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        touch.current = null;
      }}
    >
      <div className="flex items-center gap-2 px-3 py-2 text-white">
        <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 rounded-full hover:bg-white/10">
          <X className="w-5 h-5" />
        </button>
        <p className="min-w-0 flex-1 text-sm truncate">{baseName(path)}</p>
        <span className="text-xs text-white/60 tabular-nums">
          {i + 1}/{siblings.length}
        </span>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <img src={remoteApi.fileUrl(share.id, path)} alt={baseName(path)} className="max-w-full max-h-full object-contain" />
      </div>
    </div>
  );
}

// ============================================================================
// Editors: the same ones as on the computer; saving writes back to the PC.
function RemoteEditor({ share, entry, notify, onClose }: { share: RemoteShareInfo; entry: LocalEntry; notify: (t: string, e?: boolean) => void; onClose: () => void }) {
  const [loaded, setLoaded] = useState<LocalEntry | null>(null);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef<EditorHandle>(null);

  useEffect(() => {
    void remoteApi
      .getFile(share.id, entry.path, entry.name, entry.lastModified)
      .then((file) => setLoaded({ ...entry, fallbackFile: file }))
      .catch((err) => setError((err as Error).message));
  }, [entry, share.id]);

  const save = async () => {
    if (!ref.current) return;
    setSaving(true);
    try {
      const payload = await ref.current.getPayload();
      const blob = payload instanceof Blob ? payload : new Blob([payload as BlobPart]);
      await remoteApi.putFile(share.id, entry.path, blob, 'replace');
      setDirty(false);
      notify('Salvo no computador.');
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (dirty && !window.confirm('Sair sem salvar as alterações?')) return;
    onClose();
  };

  const props = { entry: loaded!, onDirtyChange: setDirty, onError: setError };
  return (
    <div className="fixed inset-0 z-[85] bg-white dark:bg-slate-950 flex flex-col" role="dialog" aria-modal="true" aria-label={`Editar ${entry.name}`}>
      <div className="shrink-0 flex items-center gap-2 px-2 py-2 border-b border-slate-200 dark:border-slate-800">
        <button type="button" onClick={close} aria-label="Fechar" className="p-2 rounded-lg text-slate-600 dark:text-slate-300">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <p className="min-w-0 flex-1 text-sm font-medium truncate">
          {entry.name}
          {dirty && <span className="ml-1 text-amber-600"> • não salvo</span>}
        </p>
        {share.writable ? (
          <button type="button" onClick={() => void save()} disabled={saving || !loaded} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Save className="w-4 h-4" aria-hidden="true" />}
            Salvar
          </button>
        ) : (
          <span className="text-xs text-slate-500 dark:text-slate-400 px-2">Somente leitura</span>
        )}
      </div>
      {error && <p role="alert" className="px-4 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex-1 min-h-0 overflow-hidden">
        {!loaded ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Abrindo" />
          </div>
        ) : (
          <Suspense fallback={<div className="h-full flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" aria-label="Carregando editor" /></div>}>
            {entry.editorKind === 'docx' ? (
              <DocxEditor ref={ref} {...props} />
            ) : entry.editorKind === 'spreadsheet' ? (
              <SheetEditor ref={ref} {...props} />
            ) : entry.editorKind === 'pdf' ? (
              <PdfEditor ref={ref} {...props} />
            ) : (
              <TextCodeEditor ref={ref} {...props} />
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Vídeos: series / animes by season and movies, from the whole shared folder.
function useMediaIndex(shareId: string) {
  const [files, setFiles] = useState<Array<{ path: string; size: number; lastModified: number }> | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setFiles(null);
    setError('');
    remoteApi
      .mediaIndex(shareId)
      .then((r) => setFiles(r.files))
      .catch((err) => {
        setFiles([]);
        setError((err as Error).message);
      });
  }, [shareId]);
  useEffect(load, [load]);
  return { files, error, reload: load };
}

const VIDEO_RE = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|ts|m2ts|3gp|ogv)$/i;
const AUDIO_RE = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|aiff?|alac)$/i;

function VideosView({ share, onPlay }: { share: RemoteShareInfo; onPlay: (path: string, queue: string[]) => void }) {
  const { files, error } = useMediaIndex(share.id);
  const [show, setShow] = useState<SeriesGroup | null>(null);
  const [season, setSeason] = useState(0);
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState(() => loadProgress(share.id));
  useEffect(() => {
    void syncProgress(share.id).then(setProgress);
  }, [share.id, files]);
  const mapKey = `ld-remote-video-folders:${share.id}`;
  const [folderMap, setFolderMap] = useState<VideoFolderMap>(() => {
    try {
      return parseVideoFolderMap(JSON.parse(localStorage.getItem(mapKey) || 'null'));
    } catch {
      return parseVideoFolderMap(null);
    }
  });
  const [foldersOpen, setFoldersOpen] = useState(false);
  const videoFolders = useMemo(() => {
    const set = new Set<string>();
    for (const f of files ?? []) {
      if (!VIDEO_RE.test(f.path)) continue;
      const segs = f.path.split('/').slice(0, -1);
      for (let i = 1; i <= segs.length; i += 1) set.add(segs.slice(0, i).join('/'));
    }
    return [...set].sort((a, b) => collator.compare(a, b));
  }, [files]);

  const items = useMemo(() => {
    const vids = (files ?? []).filter((f) => VIDEO_RE.test(f.path)).map((f) => ({ ...f, name: baseName(f.path) }));
    return buildVideoItems(
      vids,
      (p) => (progress[p] ? { position: progress[p].position, duration: progress[p].duration, updatedAt: progress[p].updatedAt } : undefined),
      () => undefined,
      folderMap
    );
  }, [files, folderMap, progress]);

  const shows = useMemo(() => groupSeries(items), [items]);
  const movies = useMemo(() => items.filter((i) => !i.episode).sort((a, b) => collator.compare(a.title, b.title)), [items]);
  const continuing = useMemo(
    () => items.filter((i) => i.position > 5 && i.progress < 0.92).sort((a, b) => b.lastWatchedAt - a.lastWatchedAt).slice(0, 10),
    [items]
  );

  if (!files) return <Spinner />;
  if (error) return <p role="alert" className="p-4 text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (items.length === 0) return <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">Nenhum vídeo nesta pasta.</p>;

  if (show) {
    const sg = show.seasons.find((s) => s.season === season) ?? show.seasons[0];
    const queue = show.episodes.map((e) => e.path);
    return (
      <div className="pb-6">
        <div className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 px-4 py-3 flex items-center gap-2">
          <button type="button" onClick={() => setShow(null)} aria-label="Voltar" className="p-1.5 rounded-lg">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-semibold truncate">{show.name}</h2>
        </div>
        {show.upNext && (
          <button type="button" onClick={() => onPlay(show.upNext!.path, queue)} className="mx-4 mb-3 w-[calc(100%-2rem)] h-11 rounded-lg bg-blue-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2">
            <Play className="w-4 h-4" aria-hidden="true" /> {show.upNext.position > 5 ? 'Continuar' : 'Assistir'} {formatEpisodeCode(show.upNext.episode!)}
          </button>
        )}
        {show.seasons.length > 1 && (
          <div className="px-4 pb-2">
            <label className="sr-only" htmlFor="ld-remote-season">Temporada</label>
            <select id="ld-remote-season" value={sg.season} onChange={(e) => setSeason(Number(e.target.value))} className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-sm">
              {show.seasons.map((s) => (
                <option key={s.season} value={s.season}>
                  {formatSeasonGroupLabel(s)} ({s.episodes.length})
                </option>
              ))}
            </select>
          </div>
        )}
        <ul className="px-2">
          {sg.episodes.map((ep) => (
            <VideoRow key={ep.path} share={share.id} item={ep} label={`${formatEpisodeCode(ep.episode!)}${ep.episode!.title ? ` · ${ep.episode!.title}` : ''}`} onClick={() => onPlay(ep.path, queue)} />
          ))}
        </ul>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const fShows = shows.filter((s) => !q || s.name.toLowerCase().includes(q));
  const fMovies = movies.filter((m) => !q || m.title.toLowerCase().includes(q));
  return (
    <div className="pb-6">
      <VideoCategoryFolders
        open={foldersOpen}
        onClose={() => setFoldersOpen(false)}
        value={folderMap}
        onChange={(next) => {
          setFolderMap(next);
          try {
            localStorage.setItem(mapKey, JSON.stringify(next));
          } catch {
            // storage unavailable
          }
        }}
        folders={videoFolders}
        rootName={share.name}
      />
      <div className="px-4 pt-3 flex gap-2">
        <label className="relative block flex-1">
          <span className="sr-only">Buscar vídeos</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar séries e filmes" className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm" />
        </label>
        <button type="button" onClick={() => setFoldersOpen(true)} aria-label="Pastas de filmes, séries e animes" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-700 dark:text-slate-200">
          <FolderCog className="w-4 h-4" />
        </button>
      </div>
      {!q && <DownloadedSection share={share} onPlay={onPlay} />}
      {!q && continuing.length > 0 && (
        <Section title="Continuar assistindo">
          {continuing.map((it) => (
            <VideoRow key={it.path} share={share.id} item={it} label={it.episode ? `${it.episode.series} · ${formatEpisodeCode(it.episode)}` : it.title} onClick={() => onPlay(it.path, it.episode ? (shows.find((s) => s.episodes.some((e) => e.path === it.path))?.episodes.map((e) => e.path) ?? [it.path]) : [it.path])} />
          ))}
        </Section>
      )}
      {(['anime', 'series'] as const).map((kind) => {
        const list = fShows.filter((s) => s.kind === kind);
        if (!list.length) return null;
        return (
          <Section key={kind} title={kind === 'anime' ? 'Animes' : 'Séries'}>
            {list.map((s) => (
              <li key={s.key}>
                <button type="button" onClick={() => { setShow(s); setSeason(s.upNext?.episode?.season ?? s.seasons[0]?.season ?? 1); }} className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
                  <Thumb share={share.id} path={(s.upNext ?? s.episodes[0]).path} className="w-20 h-12 rounded-md shrink-0" fallback={<Clapperboard className="w-6 h-6 text-slate-500 shrink-0" aria-hidden="true" />} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm truncate">{s.name}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {s.seasons.length} {s.seasons.length === 1 ? 'temporada' : 'temporadas'} · {s.watchedCount}/{s.episodes.length} vistos
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
                </button>
              </li>
            ))}
          </Section>
        );
      })}
      {fMovies.length > 0 && (
        <Section title="Filmes">
          {fMovies.map((m) => (
            <VideoRow key={m.path} share={share.id} item={m} label={m.year ? `${m.title} (${m.year})` : m.title} onClick={() => onPlay(m.path, [m.path])} />
          ))}
        </Section>
      )}
    </div>
  );
}

function DownloadedSection({ share, onPlay }: { share: RemoteShareInfo; onPlay: (path: string, queue: string[]) => void }) {
  const [items, setItems] = useState<OfflineItem[]>(() => listOffline().filter((i) => i.share === share.id && VIDEO_RE.test(i.path)));
  useEffect(() => {
    const on = () => setItems(listOffline().filter((i) => i.share === share.id && VIDEO_RE.test(i.path)));
    window.addEventListener('ld-offline-change', on);
    return () => window.removeEventListener('ld-offline-change', on);
  }, [share.id]);
  if (!items.length) return null;
  return (
    <Section title="Baixados no celular">
      {items.map((i) => (
        <li key={i.path} className="flex items-center">
          <button type="button" onClick={() => onPlay(i.path, [i.path])} className="flex-1 min-w-0 flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm truncate">{i.name.replace(/\.[^.]+$/, '')}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">{formatBytes(i.size)}</span>
            </span>
          </button>
          <button type="button" onClick={() => void removeOffline(i.share, i.path)} aria-label={`Apagar ${i.name} do celular`} className="p-3 text-slate-500">
            <Trash2 className="w-4 h-4" />
          </button>
        </li>
      ))}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h2 className="px-4 text-xs font-semibold text-slate-500 dark:text-slate-400">{title}</h2>
      <ul className="px-2 mt-1">{children}</ul>
    </section>
  );
}

/** Small preview (photo, video frame or album cover) made by the computer. */
function Thumb({ share, path, className, fallback }: { share: string; path: string; className: string; fallback: React.ReactNode }) {
  const [ok, setOk] = useState(true);
  if (!ok) return <>{fallback}</>;
  return <img src={remoteApi.thumbUrl(share, path)} alt="" loading="lazy" decoding="async" onError={() => setOk(false)} className={`${className} object-cover bg-slate-200 dark:bg-slate-800`} />;
}

function VideoRow({ item, label, onClick, share }: { item: VideoItem; label: string; onClick: () => void; share?: string }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
        {share ? (
          <span className="relative shrink-0">
            <Thumb share={share} path={item.path} className="w-20 h-12 rounded-md" fallback={<span className="w-20 h-12 rounded-md bg-slate-200 dark:bg-slate-800 flex items-center justify-center"><Play className="w-5 h-5 text-slate-400" aria-hidden="true" /></span>} />
            {item.watched && <span className="absolute inset-0 rounded-md bg-black/40" aria-hidden="true" />}
          </span>
        ) : (
          <Play className={`w-5 h-5 shrink-0 ${item.watched ? 'text-slate-400' : 'text-blue-600 dark:text-blue-400'}`} aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm truncate">{label}</span>
          {item.progress > 0 && !item.watched && (
            <span className="mt-1 block h-1 rounded bg-slate-200 dark:bg-slate-700">
              <span className="block h-1 rounded bg-blue-600" style={{ width: `${Math.round(item.progress * 100)}%` }} />
            </span>
          )}
          {item.watched && <span className="block text-xs text-slate-500 dark:text-slate-400">Assistido</span>}
        </span>
      </button>
    </li>
  );
}

function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <Loader2 className="w-5 h-5 animate-spin text-blue-600" aria-label="Carregando" />
    </div>
  );
}

// ============================================================================
// Músicas: albums = folders; tapping a track plays the folder in order.
function MusicView({ share, onPlay }: { share: RemoteShareInfo; onPlay: (queue: string[], index: number) => void }) {
  const { files, error } = useMediaIndex(share.id);
  const [album, setAlbum] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const albums = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const f of files ?? []) {
      if (!AUDIO_RE.test(f.path)) continue;
      const dir = parentOf(f.path);
      if (!map.has(dir)) map.set(dir, []);
      map.get(dir)!.push(f.path);
    }
    for (const list of map.values()) list.sort((a, b) => collator.compare(a, b));
    return [...map.entries()].sort((a, b) => collator.compare(a[0], b[0]));
  }, [files]);

  if (!files) return <Spinner />;
  if (error) return <p role="alert" className="p-4 text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (!albums.length) return <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">Nenhuma música nesta pasta.</p>;

  const current = album !== null ? albums.find(([d]) => d === album) : null;
  if (current) {
    const [dir, tracks] = current;
    return (
      <div className="pb-6">
        <div className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 px-4 py-3 flex items-center gap-2">
          <button type="button" onClick={() => setAlbum(null)} aria-label="Voltar" className="p-1.5 rounded-lg">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-semibold truncate">{baseName(dir) || share.name}</h2>
          <button type="button" onClick={() => onPlay(tracks, 0)} className="ml-auto inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-blue-600 text-white text-sm font-medium">
            <Play className="w-4 h-4" aria-hidden="true" /> Tocar
          </button>
        </div>
        <ol className="px-2">
          {tracks.map((t, i) => (
            <li key={t}>
              <button type="button" onClick={() => onPlay(tracks, i)} className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
                <span className="w-6 text-right text-xs text-slate-400 tabular-nums">{i + 1}</span>
                <span className="text-sm truncate">{baseName(t).replace(/\.[^.]+$/, '')}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  return (
    <div className="pb-6">
      <div className="px-4 pt-3">
        <label className="relative block">
          <span className="sr-only">Buscar álbuns</span>
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar álbuns e pastas" className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm" />
        </label>
      </div>
      <ul className="px-2 mt-2">
        {albums
          .filter(([d]) => !q || d.toLowerCase().includes(q))
          .map(([dir, tracks]) => (
            <li key={dir}>
              <button type="button" onClick={() => setAlbum(dir)} className="w-full flex items-center gap-3 px-2 py-2.5 rounded-lg text-left active:bg-slate-200 dark:active:bg-slate-800">
                <Thumb share={share.id} path={tracks[0]} className="w-12 h-12 rounded-md shrink-0" fallback={<Music2 className="w-6 h-6 text-slate-500 shrink-0" aria-hidden="true" />} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm truncate">{baseName(dir) || share.name}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {tracks.length} {tracks.length === 1 ? 'faixa' : 'faixas'}
                    {parentOf(dir) ? ` · ${parentOf(dir)}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}

function MiniPlayer({ share, queue, index, onIndex, onClose }: { share: RemoteShareInfo; queue: string[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const path = queue[index];
  const title = baseName(path).replace(/\.[^.]+$/, '');
  const [src, setSrc] = useState('');
  useEffect(() => {
    let u = '';
    setSrc('');
    void getOfflineFile(share.id, path).then((f) => {
      u = f ? URL.createObjectURL(f) : '';
      setSrc(u || remoteApi.fileUrl(share.id, path));
    });
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [path, share.id]);

  // Lock-screen / headset controls.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title, album: baseName(parentOf(path)) });
    navigator.mediaSession.setActionHandler('nexttrack', index < queue.length - 1 ? () => onIndex(index + 1) : null);
    navigator.mediaSession.setActionHandler('previoustrack', index > 0 ? () => onIndex(index - 1) : null);
  }, [index, onIndex, path, queue.length, title]);

  return (
    <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
      <audio
        ref={audioRef}
        src={src || undefined}
        autoPlay
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        onEnded={() => (index < queue.length - 1 ? onIndex(index + 1) : setPlaying(false))}
      />
      <div className="flex items-center gap-2">
        <Music2 className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium truncate">{title}</p>
          <input
            type="range"
            min={0}
            max={dur || 0}
            step={1}
            value={pos}
            aria-label="Posição da música"
            onChange={(e) => {
              if (audioRef.current) audioRef.current.currentTime = Number(e.target.value);
            }}
            className="w-full accent-blue-600 h-1"
          />
        </div>
        <button
          type="button"
          onClick={() => (playing ? audioRef.current?.pause() : void audioRef.current?.play())}
          aria-label={playing ? 'Pausar' : 'Tocar'}
          className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>
        <button type="button" disabled={index >= queue.length - 1} onClick={() => onIndex(index + 1)} aria-label="Próxima" className="p-2 text-slate-600 dark:text-slate-300 disabled:opacity-30">
          <SkipForward className="w-5 h-5" />
        </button>
        <button type="button" onClick={onClose} aria-label="Fechar player" className="p-2 text-slate-500">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
