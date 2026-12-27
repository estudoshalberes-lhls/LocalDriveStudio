import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, FolderPlus, HardDrive, Laptop, Link2, Loader2, RefreshCw, Smartphone, Trash2, X } from 'lucide-react';
import { getDesktopSettingsApi, getRemoteApi, type DesktopSettings, type RemoteStatus } from '../services/desktopBridge';
import { useWebHdHost, webHdHost } from '../services/webHdHost';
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
 * Live browser-based HD host sharing panel (works directly on the web site
 * without needing the installed desktop app).
 */
function WebHostSharingModal({ onClose, connectedRoot, onOpenNetworkHd }: Props) {
  const host = useWebHdHost();
  const [newWritable, setNewWritable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const shareUrl = host.pairCode
    ? `${window.location.origin}/?webhd=${encodeURIComponent(host.pairCode)}`
    : '';

  useEffect(() => {
    if (!shareUrl || !host.enabled) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void import('qrcode').then((QR) =>
      QR.toDataURL(shareUrl, {
        margin: 1,
        width: 360,
        errorCorrectionLevel: 'M',
        color: { dark: '#111318', light: '#ffffff' },
      }).then((url) => !cancelled && setQrDataUrl(url))
    );
    return () => {
      cancelled = true;
    };
  }, [shareUrl, host.enabled]);

  const handleAddFolder = async () => {
    setBusy(true);
    setLocalError('');
    try {
      await webHdHost.addFolderViaPicker(newWritable);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setLocalError(err instanceof Error ? err.message : 'Não foi possível selecionar a pasta.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddConnected = async () => {
    if (!connectedRoot) return;
    setBusy(true);
    setLocalError('');
    try {
      await webHdHost.addExistingHandle(connectedRoot, newWritable);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Não foi possível compartilhar a pasta conectada.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    if (!host.pairCode) return;
    try {
      await navigator.clipboard.writeText(host.pairCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      // ignore
    }
  };

  const hasShares = host.shares.length > 0;
  const minutesLeft = host.pairCodeExpiresAt
    ? Math.max(0, Math.ceil((host.pairCodeExpiresAt - nowTick) / 60000))
    : 0;
  const displayError = localError || host.error || '';
  const pickerSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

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
            Compartilhar HD na rede (Web)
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
          Compartilhe pastas do seu computador diretamente pelo navegador para outro PC ou celular abrir na aba <strong>HD na Rede</strong>. Nenhum arquivo fica gravado na nuvem.
        </p>

        <div className="px-5 py-4 overflow-y-auto space-y-5">
          {displayError && (
            <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {displayError}
            </p>
          )}

          {/* Computer name + On/Off switch */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2" id="ld-web-host-switch">
                  {host.enabled && host.connected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                  )}
                  <span>
                    {host.enabled
                      ? host.connected
                        ? 'Compartilhamento ativo'
                        : 'Conectando...'
                      : 'Desligado'}
                  </span>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {host.enabled
                    ? 'Mantenha esta aba aberta para que o outro PC continue acessando as pastas abaixo.'
                    : 'Escolha uma ou mais pastas abaixo e ligue a chave para gerar o código de acesso.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={host.enabled}
                aria-labelledby="ld-web-host-switch"
                disabled={busy || (!host.enabled && !hasShares)}
                title={!hasShares ? 'Adicione pelo menos uma pasta primeiro' : undefined}
                onClick={() => (host.enabled ? webHdHost.stopSharing() : webHdHost.startSharing())}
                className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 ${
                  host.enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    host.enabled ? 'translate-x-5' : ''
                  }`}
                />
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-3">
              <label htmlFor="ld-web-host-name" className="text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0">
                Nome deste PC:
              </label>
              <input
                id="ld-web-host-name"
                type="text"
                value={host.computerName}
                onChange={(e) => webHdHost.setComputerName(e.target.value)}
                maxLength={64}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>
          </div>

          {/* Shared folders */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pastas do HD compartilhadas
              </h3>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newWritable}
                  onChange={(e) => setNewWritable(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Permitir enviar, editar e excluir</span>
              </label>
            </div>

            {host.shares.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-4">
                Nenhuma pasta liberada ainda. Clique em um dos botões abaixo para escolher uma pasta do seu HD.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                {host.shares.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5 bg-white dark:bg-slate-900/50">
                    <HardDrive className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {s.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.writable ? 'Leitura e edição direta no HD' : 'Somente leitura'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void webHdHost.toggleShareWritable(s.id)}
                      className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {s.writable ? 'Só leitura' : 'Liberar edição'}
                    </button>
                    <button
                      type="button"
                      onClick={() => webHdHost.removeShare(s.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                      aria-label={`Remover ${s.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap gap-2">
              {connectedRoot && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAddConnected()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-50"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>
                    Compartilhar “
                    {!connectedRoot.name || connectedRoot.name === '\\' || connectedRoot.name === '/'
                      ? 'HD conectado'
                      : connectedRoot.name}
                    ”
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={busy || !pickerSupported}
                onClick={() => void handleAddFolder()}
                title={
                  pickerSupported
                    ? 'Escolher qualquer pasta do HD'
                    : 'Use Chrome, Edge ou Opera no PC para escolher pastas locais'
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Escolher pasta do HD</span>
              </button>
            </div>
          </section>

          {/* Pairing Code & QR */}
          {host.enabled && (
            <section className="rounded-xl border border-blue-200/80 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                    Código para conectar no outro PC
                  </p>
                  {host.pairCode ? (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-2xl sm:text-3xl font-bold tracking-widest text-slate-900 dark:text-white select-all">
                        {host.pairCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyCode()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg ld-btn-primary text-xs font-medium"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'Copiado!' : 'Copiar código'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Gerando código...</span>
                    </div>
                  )}
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    No outro computador (mesmo no navegador web), abra <strong>HD na Rede → Conectar PC</strong> e digite este código.{' '}
                    {minutesLeft > 0 ? `Válido por ${minutesLeft} min.` : ''}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {shareUrl && (
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Link2 className="w-3.5 h-3.5" />}
                        <span>{copiedLink ? 'Link copiado' : 'Copiar link direto'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => webHdHost.regenerateCode()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Gerar novo código</span>
                    </button>
                  </div>
                </div>
                {qrDataUrl && (
                  <div className="p-2 rounded-xl bg-white border border-slate-200 shrink-0 self-center sm:self-auto">
                    <img
                      src={qrDataUrl}
                      alt="QR code para conectar outro computador ou celular"
                      className="w-28 h-28 block"
                    />
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Connected clients */}
          {host.enabled && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Dispositivos conectados ({host.clients.length})
              </h3>
              {host.clients.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nenhum outro computador conectado ainda.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  {host.clients.map((c) => (
                    <li key={c.id} className="flex items-center gap-3 px-3.5 py-2.5 bg-white dark:bg-slate-900/50">
                      <Laptop className="w-4 h-4 text-slate-500 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate flex items-center gap-2">
                          <span>{c.name}</span>
                          {c.online && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Online" />
                          )}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Conectado {timeAgo(c.pairedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => webHdHost.revokeClient(c.id)}
                        className="text-xs px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        Desconectar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            {onOpenNetworkHd ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenNetworkHd();
                }}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Ir para HD na Rede →
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Fechar {host.enabled ? '(mantém ligado)' : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Lets other PCs (via HD na Rede) and phones browse, stream and edit shared folders.
 * Uses native Desktop LAN hosting when inside Electron, and live WebSocket browser
 * hosting when running in the web app.
 */
export function RemoteAccessModal({ onClose, connectedRoot, onOpenNetworkHd }: Props) {
  const api = getRemoteApi();
  const [st, setSt] = useState<RemoteStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  const [copiedPcLink, setCopiedPcLink] = useState(false);
  const [newWritable, setNewWritable] = useState(true);
  const [addrIdx, setAddrIdx] = useState(0);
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
    if (!api) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api, onClose]);

  const addrCount = st?.pairing?.urls.length ?? 0;
  const selIdx = addrCount > 0 ? Math.min(addrIdx, addrCount - 1) : 0;
  const link = st?.enabled ? st.pairing?.urls[selIdx] ?? st.pairing?.url ?? '' : '';
  const selAddress = st?.addresses[selIdx] ?? st?.addresses[0] ?? '';
  useEffect(() => {
    if (!link) {
      setQr('');
      return;
    }
    let cancelled = false;
    void import('qrcode').then((QR) =>
      QR.toDataURL(link, { margin: 2, width: 448, errorCorrectionLevel: 'M', color: { dark: '#111318', light: '#ffffff' } }).then(
        (url) => !cancelled && setQr(url)
      )
    );
    return () => {
      cancelled = true;
    };
  }, [link]);

  if (!api) {
    return (
      <WebHostSharingModal
        onClose={onClose}
        connectedRoot={connectedRoot}
        onOpenNetworkHd={onOpenNetworkHd}
      />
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
                  {st.addresses.length > 1 && (
                    <label className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-semibold">Endereço de rede:</span>
                      <select
                        value={selIdx}
                        onChange={(e) => setAddrIdx(Number(e.target.value))}
                        className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-xs"
                        aria-label="Escolher endereço de rede do QR code"
                      >
                        {st.addresses.map((a, i) => (
                          <option key={a} value={i}>
                            {st.addressDetails?.[i]?.interface ? `${st.addressDetails[i].interface} — ` : ''}{a}
                          </option>
                        ))}
                      </select>
                      <span>Se o celular não abrir, troque para o endereço da sua rede Wi-Fi/cabo (adaptadores virtuais como VMware/VirtualBox não servem).</span>
                    </label>
                  )}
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
                      <span>IP: {selAddress}:{st.port}</span>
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
                      <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                        Atenção: o QR abre uma conexão não segura (http) — quem está no mesmo Wi-Fi pode ver os arquivos acessados pelo celular. Use só em rede de confiança e, depois de parear, ative a conexão segura (https) no celular.
                      </p>
                      {st.secure && selAddress && (
                        <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-300">
                          HTTPS no celular:{' '}
                          <span className="font-mono break-all">https://{selAddress}:{st.secure.port}/remoto</span> · Impressão digital:{' '}
                          <span className="font-mono break-all">{st.secure.fingerprint.slice(0, 23)}…</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* O endereço abre neste PC mas não no celular/outro PC:
                      quase sempre é o firewall do Windows ou a rede marcada
                      como pública barrando a entrada — o app não consegue
                      liberar isso sozinho. */}
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3">
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
                      Não abriu no celular ou no outro PC?
                    </p>
                    <ul className="mt-1 space-y-1 list-disc pl-5 text-xs text-amber-800 dark:text-amber-200">
                      <li>
                        No Windows, a rede precisa estar como <strong>privada</strong>:
                        Configurações → Rede e internet → Wi-Fi → sua rede → Tipo de perfil de rede → Rede privada.
                        Em rede pública o Windows bloqueia a entrada.
                      </li>
                      <li>
                        Se o Firewall do Windows perguntar, permita o <strong>LocalDrive Studio</strong> em
                        redes privadas. Se você já recusou uma vez: Configurações → Privacidade e segurança →
                        Segurança do Windows → Firewall → Permitir um aplicativo pelo firewall → marque
                        LocalDrive Studio em <strong>Privada</strong>.
                      </li>
                      <li>
                        O celular precisa estar no mesmo Wi-Fi (sem VPN ligada e sem usar a rede de
                        convidados do roteador, que isola os aparelhos).
                      </li>
                    </ul>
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
                Fechar para a bandeja de ícones ocultos (perto do relógio)
              </label>
              {ds.portable && (
                <p className="text-xs text-slate-500 dark:text-slate-400">Abrir ao iniciar o Windows está indisponível na versão portátil; use a versão instalada.</p>
              )}
              {ds.canOpenAtLogin && (
                <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                  <input type="checkbox" checked={ds.openAtLogin} onChange={(e) => void desk.setOpenAtLogin(e.target.checked).then(setDs)} className="accent-blue-600" />
                  Abrir ao iniciar o Windows (abre escondido na bandeja)
                </label>
              )}
            </fieldset>
          )}
        </div>
      </div>
    </div>
  );
}
