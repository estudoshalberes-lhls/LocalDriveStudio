import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Loader2, RefreshCw, RotateCw, X } from 'lucide-react';
import { getUpdateApi, type UpdateState } from '../services/desktopBridge';

function when(ts: number): string {
  if (!ts) return 'nunca';
  return new Date(ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

/** Installed app: check for a new version, download it and install on restart. */
export function UpdateModal({ onClose }: { onClose: () => void }) {
  const api = getUpdateApi();
  const [st, setSt] = useState<UpdateState | null>(null);

  useEffect(() => {
    if (!api) return;
    void api.state().then((s) => {
      setSt(s);
      // Opening the window is already a request to check.
      if (s.status === 'idle' || s.status === 'none' || s.status === 'error') void api.check();
    });
    return api.onState(setSt);
  }, [api]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!api) return null;
  const s = st?.status ?? 'checking';
  const btn = 'inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby="ld-update-title" className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-5">
        <div className="flex items-center gap-3">
          <h2 id="ld-update-title" className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
            Atualizações
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="ml-auto p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Versão instalada: <span className="font-medium text-slate-700 dark:text-slate-200">{st?.currentVersion ?? '…'}</span>
          {st?.portable ? ' (portátil)' : ''}
        </p>

        <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 p-4" role="status" aria-live="polite">
          {s === 'checking' || s === 'idle' ? (
            <p className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" aria-hidden="true" /> Procurando atualizações…
            </p>
          ) : s === 'none' ? (
            <p className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" /> Você já está na versão mais recente.
            </p>
          ) : s === 'available' ? (
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-50">Nova versão disponível: {st?.version}</p>
              {st?.notes && <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-xs text-slate-600 dark:text-slate-300">{st.notes}</pre>}
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                {st?.portable
                  ? 'A versão portátil não se atualiza sozinha: baixe a nova versão na página de downloads.'
                  : 'A atualização é baixada em segundo plano e instalada automaticamente ao fechar o programa, por cima da atual, sem precisar desinstalar. Seus arquivos e configurações são mantidos.'}
              </p>
            </div>
          ) : s === 'downloading' ? (
            <div>
              <p className="text-sm text-slate-700 dark:text-slate-200">Baixando a versão {st?.version}… {st?.progress ?? 0}%</p>
              <div className="mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={st?.progress ?? 0} aria-label="Progresso do download">
                <div className="h-2 rounded-full bg-blue-600 transition-[width]" style={{ width: `${st?.progress ?? 0}%` }} />
              </div>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Pode continuar usando o programa enquanto baixa.</p>
            </div>
          ) : s === 'ready' ? (
            <p className="text-sm text-slate-700 dark:text-slate-200">
              A versão {st?.version} está pronta. O programa vai fechar, instalar e abrir de novo sozinho (leva alguns segundos). Se preferir, ela também é instalada na próxima vez que você fechar o programa.
            </p>
          ) : s === 'unsupported' ? (
            <p className="text-sm text-slate-700 dark:text-slate-200">{st?.error}</p>
          ) : (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">{st?.error}</p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {s === 'available' && (
            <button type="button" onClick={() => void api.download()} className={`${btn} bg-blue-600 hover:bg-blue-700 text-white`}>
              <Download className="w-4 h-4" aria-hidden="true" /> {st?.portable ? 'Abrir página de download' : 'Baixar e instalar'}
            </button>
          )}
          {s === 'ready' && (
            <button type="button" onClick={() => void api.install()} className={`${btn} bg-blue-600 hover:bg-blue-700 text-white`}>
              <RotateCw className="w-4 h-4" aria-hidden="true" /> Reiniciar e instalar agora
            </button>
          )}
          {(s === 'none' || s === 'error') && (
            <button type="button" onClick={() => void api.check()} className={`${btn} border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800`}>
              <RefreshCw className="w-4 h-4" aria-hidden="true" /> Verificar de novo
            </button>
          )}
        </div>

        <label className="mt-4 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" checked={Boolean(st?.autoCheck)} onChange={(e) => void api.setAutoCheck(e.target.checked).then(setSt)} className="accent-blue-600" />
          Atualizar automaticamente (procura ao iniciar, baixa e instala sozinho ao fechar)
        </label>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Última verificação: {when(st?.lastChecked ?? 0)}</p>
      </div>
    </div>
  );
}
