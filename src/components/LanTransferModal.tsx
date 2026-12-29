import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileUp, Loader2, RefreshCw, Wifi, WifiOff, X } from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import {
  createLanInbox,
  createLanShare,
  endLanSession,
  fetchLanInboxFile,
  getLanAvailability,
  lanUrl,
  listLanInbox,
  type LanAvailability,
  type LanFile,
} from '../services/lanTransfer';
import { formatBytes } from '../utils/fileHelpers';

export type LanTransferMode = 'send' | 'receive';

interface LanTransferModalProps {
  initialMode: LanTransferMode;
  /** Files selected in the explorer (folders are skipped). */
  entries: LocalEntry[];
  /** Where received files land, for the copy ("Pasta Local", "Estudos/2026"...). */
  destinationLabel: string;
  onReceiveFiles: (files: File[]) => Promise<void>;
  onClose: () => void;
}

type Phase =
  | { kind: 'checking' }
  | { kind: 'unavailable'; reason: 'no-server' | 'no-network' }
  | { kind: 'pick' }
  | { kind: 'preparing'; progress: number }
  /** `mode` ties the session to the tab that created it, so a mode switch can't reuse the other token. */
  | { kind: 'ready'; mode: LanTransferMode; token: string; expiresAt: number }
  | { kind: 'expired' }
  | { kind: 'error'; message: string };

type ReceivedStatus = 'saving' | 'saved' | 'failed';

export function LanTransferModal({
  initialMode,
  entries,
  destinationLabel,
  onReceiveFiles,
  onClose,
}: LanTransferModalProps) {
  const [mode, setMode] = useState<LanTransferMode>(initialMode);
  const [availability, setAvailability] = useState<LanAvailability | null>(null);
  const [addressIdx, setAddressIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [sharedFiles, setSharedFiles] = useState<LanFile[]>([]);
  const [received, setReceived] = useState<{ file: LanFile; status: ReceivedStatus }[]>([]);
  const tokenRef = useRef<string | null>(null);
  const seenRef = useRef(new Set<string>());
  const abortRef = useRef<AbortController | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);

  const fileEntries = useMemo(() => entries.filter((e) => e.kind === 'file'), [entries]);
  const skippedFolders = entries.length - fileEntries.length;

  const closeSession = useCallback(() => {
    abortRef.current?.abort();
    if (tokenRef.current) void endLanSession(tokenRef.current);
    tokenRef.current = null;
  }, []);

  const startSend = useCallback(
    async (files: File[]) => {
      closeSession();
      if (files.length === 0) {
        setPhase({ kind: 'pick' });
        return;
      }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPhase({ kind: 'preparing', progress: 0 });
      try {
        const share = await createLanShare(files, (p) => setPhase({ kind: 'preparing', progress: p }), ctrl.signal);
        tokenRef.current = share.token;
        setSharedFiles(share.files);
        setPhase({ kind: 'ready', mode: 'send', token: share.token, expiresAt: share.expiresAt });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setPhase({ kind: 'error', message: (err as Error).message });
      }
    },
    [closeSession]
  );

  const startFromEntries = useCallback(async () => {
    if (fileEntries.length === 0) {
      setPhase({ kind: 'pick' });
      return;
    }
    try {
      const files = await Promise.all(fileEntries.map((e) => readEntryFile(e)));
      await startSend(files);
    } catch (err) {
      setPhase({ kind: 'error', message: `Não foi possível ler os arquivos selecionados: ${(err as Error).message}` });
    }
  }, [fileEntries, startSend]);

  const startReceive = useCallback(async () => {
    closeSession();
    setReceived([]);
    seenRef.current = new Set();
    try {
      const inbox = await createLanInbox();
      tokenRef.current = inbox.token;
      setPhase({ kind: 'ready', mode: 'receive', token: inbox.token, expiresAt: inbox.expiresAt });
    } catch (err) {
      setPhase({ kind: 'error', message: (err as Error).message });
    }
  }, [closeSession]);

  const start = useCallback(
    (m: LanTransferMode) => {
      setQr(null);
      setSharedFiles([]);
      if (m === 'send') void startFromEntries();
      else void startReceive();
    },
    [startFromEntries, startReceive]
  );

  // Check once whether this LocalDrive is running on a server reachable from the LAN.
  useEffect(() => {
    let cancelled = false;
    void getLanAvailability().then((a) => {
      if (cancelled) return;
      setAvailability(a);
      if (!a.available) setPhase({ kind: 'unavailable', reason: a.reason });
      else start(initialMode);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => closeSession(), [closeSession]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const switchMode = (m: LanTransferMode) => {
    if (m === mode) return;
    setMode(m);
    if (availability?.available) {
      setPhase({ kind: 'checking' });
      start(m);
    }
  };

  const address = availability?.available ? availability.addresses[Math.min(addressIdx, availability.addresses.length - 1)] : null;
  const link =
    phase.kind === 'ready' && availability?.available && address
      ? lanUrl(address.address, availability.port, phase.mode === 'send' ? `/lan/r/${phase.token}` : `/lan/u/${phase.token}`)
      : null;

  // QR image for the current link.
  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    void import('qrcode').then((QR) =>
      QR.toDataURL(link, { margin: 1, width: 448, errorCorrectionLevel: 'M', color: { dark: '#172024', light: '#ffffff' } })
        .then((url) => !cancelled && setQr(url))
    );
    return () => {
      cancelled = true;
    };
  }, [link]);

  // Clock for the expiry label.
  useEffect(() => {
    if (phase.kind !== 'ready') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [phase.kind]);

  useEffect(() => {
    if (phase.kind === 'ready' && now >= phase.expiresAt) {
      closeSession();
      setPhase({ kind: 'expired' });
    }
  }, [now, phase, closeSession]);

  // Receive: poll the inbox and save new files into the open folder.
  useEffect(() => {
    if (phase.kind !== 'ready' || phase.mode !== 'receive') return;
    const token = phase.token;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const listing = await listLanInbox(token);
        if (!listing) {
          if (!stopped) setPhase({ kind: 'expired' });
          return;
        }
        for (const file of listing.files) {
          if (stopped || seenRef.current.has(file.id)) continue;
          seenRef.current.add(file.id);
          setReceived((prev) => [...prev, { file, status: 'saving' }]);
          try {
            const f = await fetchLanInboxFile(token, file);
            await onReceiveFiles([f]);
            setReceived((prev) => prev.map((r) => (r.file.id === file.id ? { ...r, status: 'saved' } : r)));
          } catch {
            setReceived((prev) => prev.map((r) => (r.file.id === file.id ? { ...r, status: 'failed' } : r)));
          }
        }
      } catch {
        // Transient: try again on the next tick.
      } finally {
        busy = false;
      }
    };
    const t = window.setInterval(() => void tick(), 1500);
    void tick();
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [phase, onReceiveFiles]);

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the link is still visible and selectable.
    }
  };

  const until =
    phase.kind === 'ready'
      ? new Date(phase.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      : '';
  const title = mode === 'send' ? 'Enviar para outro aparelho' : 'Receber de outro aparelho';

  return (
    <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-0 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-lan-title"
        className="relative w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl"
      >
        <div className="flex items-center gap-3 px-5 pt-5">
          <h2 id="ld-lan-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="px-5 mt-1 text-sm text-slate-500 dark:text-slate-400">
          Pela sua rede Wi-Fi, sem passar pela internet.
        </p>

        <div className="px-5 pt-4" role="tablist" aria-label="Direção">
          <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['send', 'receive'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={`px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors ${
                  mode === m
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-600'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                {m === 'send' ? 'Enviar' : 'Receber'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {phase.kind === 'checking' && <Status icon={<Loader2 className="w-5 h-5 animate-spin" />} text="Verificando a rede…" />}

          {phase.kind === 'unavailable' && (
            <div className="flex gap-3 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
              <WifiOff className="w-5 h-5 mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
              <div className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {phase.reason === 'no-server' ? (
                  <>
                    <p className="font-medium text-slate-900 dark:text-slate-100">Disponível só com o LocalDrive rodando neste computador</p>
                    <p className="mt-1">
                      A versão aberta pela internet não enxerga a sua rede Wi-Fi. Abra o LocalDrive instalado no
                      computador (por exemplo, com <span className="font-mono text-[13px]">npm run dev</span>) e tente de novo.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-medium text-slate-900 dark:text-slate-100">Este computador não está numa rede local</p>
                    <p className="mt-1">Conecte-o ao mesmo Wi-Fi (ou cabo) do outro aparelho e tente de novo.</p>
                  </>
                )}
              </div>
            </div>
          )}

          {phase.kind === 'pick' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-6 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {skippedFolders > 0
                  ? 'Pastas não são enviadas. Escolha os arquivos que quer mandar.'
                  : 'Escolha os arquivos que quer mandar para o outro aparelho.'}
              </p>
              <button
                type="button"
                onClick={() => pickRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
              >
                <FileUp className="w-4 h-4" aria-hidden="true" />
                Escolher arquivos…
              </button>
              <input
                ref={pickRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length) void startSend(files);
                }}
              />
            </div>
          )}

          {phase.kind === 'preparing' && (
            <div>
              <Status icon={<Loader2 className="w-5 h-5 animate-spin" />} text="Preparando os arquivos…" />
              <div className="mt-3 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={Math.round(phase.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-blue-600 transition-[width]" style={{ width: `${Math.round(phase.progress * 100)}%` }} />
              </div>
            </div>
          )}

          {(phase.kind === 'expired' || phase.kind === 'error') && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {phase.kind === 'expired' ? 'O código expirou' : 'Não deu certo'}
              </p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {phase.kind === 'expired'
                  ? 'Por segurança, cada código vale por alguns minutos.'
                  : phase.message}
              </p>
              <button
                type="button"
                onClick={() => start(mode)}
                className="mt-3 inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Gerar novo código
              </button>
            </div>
          )}

          {phase.kind === 'ready' && link && (
            <div className="grid gap-6 sm:grid-cols-[224px_1fr] items-start">
              <div className="mx-auto sm:mx-0 w-56 h-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2 flex items-center justify-center">
                {qr ? (
                  <img src={qr} alt={`QR code para ${link}`} className="w-full h-full [image-rendering:pixelated]" />
                ) : (
                  <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                )}
              </div>
              <div className="min-w-0">
                <ol className="space-y-2 text-sm text-slate-700 dark:text-slate-200 list-decimal pl-5 marker:text-slate-400">
                  <li>Conecte o celular ao mesmo Wi-Fi deste computador.</li>
                  <li>Abra a câmera e aponte para o código.</li>
                  <li>
                    {mode === 'send'
                      ? 'Toque no link e baixe os arquivos.'
                      : `Toque no link e escolha os arquivos. Eles chegam em ${destinationLabel}.`}
                  </li>
                </ol>

                <div className="mt-4 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-slate-600 dark:text-slate-300 select-all" title={link}>
                    {link}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    className="shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copiado' : 'Copiar'}
                  </button>
                </div>

                {availability?.available && availability.addresses.length > 1 && (
                  <label className="mt-3 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Rede
                    <select
                      value={addressIdx}
                      onChange={(e) => {
                        setQr(null);
                        setAddressIdx(Number(e.target.value));
                      }}
                      className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
                    >
                      {availability.addresses.map((a, i) => (
                        <option key={a.address} value={i}>
                          {a.address} ({a.interface})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Vale até {until}. Se o celular não abrir o link, permita o LocalDrive no firewall deste computador.
                </p>
              </div>
            </div>
          )}

          {phase.kind === 'ready' && mode === 'send' && skippedFolders > 0 && (
            <p role="status" className="mt-4 text-sm text-amber-700 dark:text-amber-300">
              {skippedFolders === 1 ? '1 pasta da seleção não foi enviada' : `${skippedFolders} pastas da seleção não foram enviadas`}: o envio por QR code leva só arquivos.
            </p>
          )}

          {phase.kind === 'ready' && mode === 'send' && sharedFiles.length > 0 && (
            <FileList
              title={sharedFiles.length === 1 ? '1 arquivo disponível' : `${sharedFiles.length} arquivos disponíveis`}
              rows={sharedFiles.map((f) => ({ id: f.id, name: f.name, size: f.size }))}
            />
          )}

          {mode === 'receive' && received.length > 0 && (
            <FileList
              title={`Recebidos em ${destinationLabel}`}
              rows={received.map(({ file, status }) => ({
                id: file.id,
                name: file.name,
                size: file.size,
                status: status === 'saving' ? 'Salvando…' : status === 'saved' ? 'Salvo' : 'Falhou',
                failed: status === 'failed',
              }))}
            />
          )}
          {mode === 'receive' && phase.kind === 'ready' && received.length === 0 && (
            <p className="mt-5 text-sm text-slate-500 dark:text-slate-400" role="status">
              Aguardando arquivos do outro aparelho…
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {phase.kind === 'ready' ? (mode === 'send' ? 'Parar de compartilhar' : 'Parar de receber') : 'Fechar'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Status({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300" role="status">
      <span className="text-slate-400">{icon}</span>
      {text}
    </div>
  );
}

function FileList({
  title,
  rows,
}: {
  title: string;
  rows: { id: string; name: string; size: number; status?: string; failed?: boolean }[];
}) {
  return (
    <section className="mt-6" aria-label={title}>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <ul className="mt-2 rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-3.5 py-2.5 text-sm">
            <span className="min-w-0 flex-1 truncate text-slate-800 dark:text-slate-100">{r.name}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{formatBytes(r.size)}</span>
            {r.status && (
              <span className={`text-xs font-medium ${r.failed ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-300'}`}>
                {r.status}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
