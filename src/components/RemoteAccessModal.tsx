import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, FolderPlus, HardDrive, Laptop, Loader2, RefreshCw, Smartphone, Trash2, X } from 'lucide-react';
import { getDesktopSettingsApi, getRemoteApi, type DesktopSettings, type RemoteStatus } from '../services/desktopBridge';
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

interface Props {
  onClose: () => void;
  /** The folder open in the app, offered as a one-click share. */
  connectedRoot?: ExtendedFileSystemDirectoryHandle | null;
  onOpenNetworkHd?: () => void;
}

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 90) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

/**
 * Lets other PCs (via HD na Rede) and phones on the same Wi-Fi browse, stream
 * and edit the folders shared from the installed desktop app.
 */
export function RemoteAccessModal({ onClose, connectedRoot, onOpenNetworkHd }: Props) {
  const api = getRemoteApi();
  const [st, setSt] = useState<RemoteStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  const [copiedPcLink, setCopiedPcLink] = useState(false);
  const [newWritable, setNewWritable] = useState(true);
  const desk = getDesktopSettingsApi();
  const [ds, setDs] = useState<DesktopSettings | null>(null);
  useEffect(() => {
    void desk?.settings().then(setDs);
  }, [desk]);

  const run = useCallback(
    async (fn: () => Promise<RemoteStatus>) => {
      setBusy(true);
      setError('');
      try {
        setSt(await fn());
      } catch (err) {
        setError(err instanceof Error ? err.message.replace(/^.*Error: /, '') : String(err));
      } finally {
        setBusy(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!api) return;
    void run(() => api.status());
    // Refresh devices / code expiry while open.
    const t = window.setInterval(() => void api.status().then(setSt).catch(() => {}), 5000);
    return () => window.clearInterval(t);
  }, [api, run]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const link = st?.enabled ? st.pairing?.url ?? '' : '';
  useEffect(() => {
    if (!link) {
      setQr('');
      return;
    }
    let cancelled = false;
    void import('qrcode').then((QR) =>
      QR.toDataURL(link, { margin: 1, width: 448, errorCorrectionLevel: 'M', color: { dark: '#111318', light: '#ffffff' } }).then(
        (url) => !cancelled && setQr(url)
      )
    );
    return () => {
      cancelled = true;
    };
  }, [link]);

  if (!api) {
    return (
      <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-0 sm:p-6">
        <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ld-remote-title"
          className="relative w-full sm:max-w-xl h-full sm:h-auto flex flex-col bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl"
        >
          <div className="flex items-center gap-3 px-5 pt-5">
            <h2 id="ld-remote-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
              Compartilhar HD na rede (PC e celular)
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
          <div className="px-5 py-4 space-y-4 text-sm text-slate-600 dark:text-slate-300">
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-amber-900 dark:text-amber-200">
              <p className="font-semibold text-xs uppercase tracking-wide mb-1">
                Você está usando a versão navegador (web)
              </p>
              <p className="text-xs leading-relaxed">
                Por segurança do navegador, um site não pode abrir uma porta de servidor no seu PC para compartilhar o HD na rede. Para liberar pastas deste computador na rede local, abra o <strong>LocalDrive Studio Desktop</strong> instalado neste PC.
              </p>
            </div>
            <div className="space-y-2 text-xs">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Passo a passo no aplicativo instalado (Windows/macOS):
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 marker:text-slate-400">
                <li>No computador dono do HD, abra o <strong>LocalDrive Studio Desktop</strong> → <strong>Ferramentas</strong> → <strong>Compartilhar HD na rede (PC e celular)</strong>.</li>
                <li>Adicione as pastas ou unidades do HD, ative a chave e clique em <strong>Copiar código de conexão</strong>.</li>
                <li>No outro computador da mesma rede, abra <strong>HD na Rede</strong> no menu lateral e clique em <strong>Conectar PC</strong>.</li>
              </ol>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              {onOpenNetworkHd && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNetworkHd();
                  }}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Abrir HD na Rede
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs font-medium ld-btn-primary"
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const addConnected = async () => {
    if (!connectedRoot) return;
    const names: string[] = [];
    for await (const child of connectedRoot.values()) {
      names.push(child.name);
      if (names.length >= 8) break;
    }
    await run(() => api.addConnected(connectedRoot.name, names, newWritable));
  };

  const minutesLeft = st?.pairing ? Math.max(0, Math.ceil((st.pairing.expiresAt - Date.now()) / 60000)) : 0;
  const hasShares = (st?.shares.length ?? 0) > 0;

  return (
    <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-0 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ld-remote-title"
        className="relative w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl"
      >
        <div className="flex items-center gap-3 px-5 pt-5">
          <h2 id="ld-remote-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
            Compartilhar HD na rede (PC e celular)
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
          Compartilhe pastas deste computador com outro PC (na aba HD na Rede) ou com o celular no mesmo Wi-Fi ou cabo. Nada passa pela internet.
        </p>

        <div className="px-5 py-4 overflow-y-auto space-y-5">
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          {/* On / off */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100" id="ld-remote-switch-label">
                {st?.enabled ? 'Ligado na rede local' : 'Desligado'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {st?.enabled ? 'Computadores e celulares pareados podem acessar as pastas abaixo.' : 'Nenhum aparelho consegue acessar este computador.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(st?.enabled)}
              aria-labelledby="ld-remote-switch-label"
              disabled={!st || busy || (!st.enabled && !hasShares)}
              title={!hasShares ? 'Adicione pelo menos uma pasta' : undefined}
              onClick={() => st && void run(() => api.setEnabled(!st.enabled))}
              className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${st?.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-600'}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${st?.enabled ? 'translate-x-5' : ''}`} />
            </button>
          </div>

          {/* Shared folders */}
          <section aria-labelledby="ld-remote-folders">
            <h3 id="ld-remote-folders" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pastas liberadas
            </h3>
            {st && st.shares.length === 0 && (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Nenhuma pasta ainda. O celular só vê as pastas que você liberar aqui.</p>
            )}
            <ul className="mt-2 space-y-2">
              {st?.shares.map((s) => (
                <li key={s.id} className="flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2">
                  <HardDrive className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{s.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono" title={s.absPath}>
                      {s.missing ? 'Pasta não encontrada (disco desconectado?)' : s.absPath}
                    </p>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 shrink-0">
                    <input
                      type="checkbox"
                      checked={s.writable}
                      disabled={busy}
                      onChange={(e) => void run(() => api.updateShare(s.id, e.target.checked))}
                      className="accent-blue-600"
                    />
                    Pode editar
                  </label>
                  <button
                    type="button"
                    onClick={() => void run(() => api.removeShare(s.id))}
                    aria-label={`Parar de compartilhar ${s.name}`}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {connectedRoot && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void addConnected()}
                  className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
                >
                  <HardDrive className="w-4 h-4" aria-hidden="true" />
                  Liberar “{connectedRoot.name}”
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => api.addFolder(newWritable))}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <FolderPlus className="w-4 h-4" aria-hidden="true" />
                Escolher outra pasta…
              </button>
              <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 ml-1">
                <input type="checkbox" checked={newWritable} onChange={(e) => setNewWritable(e.target.checked)} className="accent-blue-600" />
                Novas pastas com edição
              </label>
            </div>
          </section>

          {/* Pairing */}
          {st?.enabled && (
            <section aria-labelledby="ld-remote-pair" className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
              <h3 id="ld-remote-pair" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Conectar outro PC ou celular
              </h3>
              {st.addresses.length === 0 ? (
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Este computador não está em uma rede Wi-Fi ou cabo local. Conecte-se à rede e tente de novo.
                </p>
              ) : st.pairing && link ? (
                <div className="mt-3 space-y-4">
                  {/* PC-to-PC quick pairing strip */}
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        <Laptop className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>Para conectar em outro computador (aba HD na Rede)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(link).then(() => {
                            setCopiedPcLink(true);
                            window.setTimeout(() => setCopiedPcLink(false), 2200);
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
                      >
                        {copiedPcLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedPcLink ? 'Código copiado' : 'Copiar código de conexão'}</span>
                      </button>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      No outro PC, abra <strong>HD na Rede → Conectar PC</strong> e cole o código copiado (ou clique em <strong>Procurar PCs</strong>).
                    </p>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>IP: {st.addresses[0]}:{st.port}</span>
                      {st.pairing.code && <span className="break-all">Código: {st.pairing.code}</span>}
                    </div>
                  </div>

                  {/* Phone QR pairing */}
                  <div className="grid gap-5 sm:grid-cols-[180px_1fr] items-start">
                    <div className="mx-auto sm:mx-0 w-[180px] h-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2 flex items-center justify-center">
                      {qr ? (
                        <img src={qr} alt={`QR code para conectar celular: ${link}`} className="w-full h-full [image-rendering:pixelated]" />
                      ) : (
                        <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0 text-sm text-slate-700 dark:text-slate-200">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 mb-1.5">
                        Ou aponte a câmera do celular:
                      </p>
                      <ol className="space-y-1 list-decimal pl-5 text-xs marker:text-slate-400">
                        <li>Conecte o celular ao mesmo Wi-Fi deste computador.</li>
                        <li>Aponte a câmera para o QR code e toque no link.</li>
                        <li>O código vale por mais {minutesLeft} min (uso único por aparelho).</li>
                      </ol>
                      <p className="mt-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 break-all">{link}</p>
                      {st.secure && st.addresses[0] && (
                        <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-300">
                          HTTPS no celular:{' '}
                          <span className="font-mono break-all">https://{st.addresses[0]}:{st.secure.port}/remoto</span> · Impressão digital:{' '}
                          <span className="font-mono break-all">{st.secure.fingerprint.slice(0, 23)}…</span>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void run(() => api.newCode())}
                  className="mt-2 inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  Gerar código para outro PC ou celular
                </button>
              )}
            </section>
          )}

          {/* Devices */}
          {st && st.devices.length > 0 && (
            <section aria-labelledby="ld-remote-devices">
              <h3 id="ld-remote-devices" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Computadores e celulares conectados
              </h3>
              <ul className="mt-2 space-y-2">
                {st.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2">
                    {d.kind === 'pc' ? (
                      <Laptop className="w-4 h-4 text-blue-500 shrink-0" aria-hidden="true" />
                    ) : (
                      <Smartphone className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{d.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {d.kind === 'pc' ? 'Computador' : 'Celular'} · Último acesso {timeAgo(d.lastSeen)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void run(() => api.revoke(d.id))}
                      className="h-8 px-3 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      Desconectar
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={Boolean(st?.autoStart)}
              disabled={!st || busy}
              onChange={(e) => void run(() => api.setAutoStart(e.target.checked))}
              className="accent-blue-600"
            />
            Ligar automaticamente quando o LocalDrive Studio abrir
          </label>
          {st?.organizer && api.setOrganizerOnPhone && (
            <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={st.organizer.onPhone}
                disabled={busy}
                onChange={(e) => void run(() => api.setOrganizerOnPhone!(e.target.checked))}
                className="accent-blue-600 mt-0.5"
              />
              <span>
                Mostrar o Organizador no celular (agenda, cartões e plantões)
                <span className="block text-xs text-slate-500 dark:text-slate-400">Se tiver senha, ela é pedida no celular, que precisa usar o endereço https.</span>
              </span>
            </label>
          )}
          {desk && ds && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">Manter disponível para o celular</legend>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input type="checkbox" checked={ds.closeToTray} onChange={(e) => void desk.setCloseToTray(e.target.checked).then(setDs)} className="accent-blue-600" />
                Continuar na bandeja (perto do relógio) ao fechar a janela
              </label>
              {ds.canOpenAtLogin && (
                <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                  <input type="checkbox" checked={ds.openAtLogin} onChange={(e) => void desk.setOpenAtLogin(e.target.checked).then(setDs)} className="accent-blue-600" />
                  Iniciar com o Windows (abre escondido na bandeja)
                </label>
              )}
            </fieldset>
          )}
        </div>
      </div>
    </div>
  );
}
