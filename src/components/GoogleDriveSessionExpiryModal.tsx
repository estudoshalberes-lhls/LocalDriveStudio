import { useEffect, useState } from 'react';
import { AlertCircle, Clock, Loader2, RefreshCw, X } from 'lucide-react';
import { useGoogleDriveSession } from '../services/googleDriveSession';

export function GoogleDriveSessionExpiryModal() {
  const {
    isConnected,
    sessionExpiringSoon,
    sessionMinutesLeft,
    user,
    authBusy,
    authError,
    reconnectSmoothly,
  } = useGoogleDriveSession();

  const [dismissed, setDismissed] = useState(false);

  // Reset dismissal automatically whenever the session is renewed or disconnected.
  useEffect(() => {
    if (!isConnected || !sessionExpiringSoon) {
      setDismissed(false);
    }
  }, [isConnected, sessionExpiringSoon]);

  const isOpen = isConnected && sessionExpiringSoon && !dismissed;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !authBusy) {
        e.preventDefault();
        setDismissed(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, authBusy]);

  if (!isOpen) return null;

  const accountLabel = user?.email || user?.displayName || null;
  const remainingText =
    sessionMinutesLeft !== null && sessionMinutesLeft > 0
      ? `em cerca de ${sessionMinutesLeft} ${sessionMinutesLeft === 1 ? 'minuto' : 'minutos'}`
      : 'em menos de 1 minuto';

  return (
    <div
      className="fixed inset-0 z-[95] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Aviso de expiração da sessão do Google Drive"
      onClick={() => {
        if (!authBusy) setDismissed(true);
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sessão do Google Drive quase expirando
              </h2>
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                Expira {remainingText}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={() => setDismissed(true)}
            className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Para evitar que downloads, vídeos ou edições parem no meio, renove sua
          sessão agora. Você continuará na mesma pasta e sem perder nada aberto.
        </p>

        {accountLabel && (
          <div className="mt-3 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-600 dark:text-slate-300 truncate">
            Conta conectada:{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {accountLabel}
            </span>
          </div>
        )}

        {authError && (
          <div className="mt-3 px-3 py-2 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={authBusy}
            onClick={() => setDismissed(true)}
            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            Agora não
          </button>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void reconnectSmoothly()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shadow-sm disabled:opacity-50"
          >
            {authBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{authBusy ? 'Renovando...' : 'Renovar com 1 clique'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
