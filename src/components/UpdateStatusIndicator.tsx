import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, RotateCw, X } from 'lucide-react';
import { getUpdateApi, type UpdateState } from '../services/desktopBridge';

/**
 * Tela discreta de "Verificando atualizações..." do app instalado.
 *
 * Aparece no canto inferior enquanto a verificação automática roda (ao
 * iniciar e a cada 6 horas), sem travar o uso do programa:
 * - verificando: girando "Verificando atualizações...";
 * - baixando: barra de progresso com a porcentagem;
 * - pronta: avisa que instala sozinha ao fechar, com "Instalar agora";
 * - já na versão mais recente / erro: aviso curto que some sozinho
 *   (o "mais recente" só na primeira verificação da sessão, para não
 *   repetir a cada 6 horas).
 * Clicar no aviso abre a tela completa de Atualizações.
 */
export function UpdateStatusIndicator({ onOpen }: { onOpen: () => void }) {
  const api = getUpdateApi();
  const [st, setSt] = useState<UpdateState | null>(null);
  const [dismissed, setDismissed] = useState('');
  const [transientHidden, setTransientHidden] = useState(false);
  const shownNoneRef = useRef(false);
  const prevStatusRef = useRef<string>('idle');

  useEffect(() => {
    if (!api) return;
    void api.state().then(setSt);
    return api.onState(setSt);
  }, [api]);

  const status = st?.status ?? 'idle';

  // "Versão mais recente" e erro são avisos passageiros: somem sozinhos.
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (status !== 'none' && status !== 'error') {
      setTransientHidden(false);
      return;
    }
    if (prev !== 'checking') {
      setTransientHidden(true);
      return;
    }
    if (status === 'none' && shownNoneRef.current) {
      setTransientHidden(true);
      return;
    }
    if (status === 'none') shownNoneRef.current = true;
    setTransientHidden(false);
    const t = setTimeout(() => setTransientHidden(true), status === 'none' ? 4000 : 7000);
    return () => clearTimeout(t);
  }, [status]);

  if (!api || !st) return null;
  if (status === 'idle' || status === 'unsupported') return null;
  if ((status === 'none' || status === 'error') && transientHidden) return null;
  const dismissKey = `${status}:${st.version}`;
  if (dismissed === dismissKey && status !== 'checking' && status !== 'downloading') return null;

  const card =
    'fixed bottom-4 right-4 z-[65] w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-4 text-left';
  const closeBtn = (
    <button
      type="button"
      aria-label="Fechar aviso de atualização"
      onClick={(e) => {
        e.stopPropagation();
        setDismissed(dismissKey);
        setTransientHidden(true);
      }}
      className="ml-auto shrink-0 p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      <X className="w-4 h-4" />
    </button>
  );

  return (
    <div className={card} role="status" aria-live="polite">
      {status === 'checking' ? (
        <div className="flex items-center gap-2">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-50">Verificando atualizações...</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Versão instalada: {st.currentVersion}. Pode continuar usando o programa.</p>
          </div>
          {closeBtn}
        </div>
      ) : status === 'downloading' ? (
        <div>
          <div className="flex items-center gap-2">
            <Download className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900 dark:text-slate-50">
              Baixando a versão {st.version}... {st.progress}%
            </p>
            {closeBtn}
          </div>
          <div
            className="mt-2 h-2 rounded-full bg-slate-200 dark:bg-slate-700"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={st.progress}
            aria-label="Progresso do download da atualização"
          >
            <div className="h-2 rounded-full bg-blue-600 transition-[width]" style={{ width: `${st.progress}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            A instalação acontece sozinha ao fechar o programa, sem precisar desinstalar.
          </p>
        </div>
      ) : status === 'ready' ? (
        <div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900 dark:text-slate-50">Versão {st.version} pronta</p>
            {closeBtn}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ela será instalada automaticamente ao fechar o programa. Seus arquivos e configurações são mantidos.
          </p>
          <button
            type="button"
            onClick={() => void api.install()}
            className="mt-3 inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white"
          >
            <RotateCw className="w-4 h-4" aria-hidden="true" /> Instalar agora
          </button>
        </div>
      ) : status === 'available' ? (
        <button type="button" onClick={onOpen} className="flex w-full items-center gap-2 text-left">
          <Download className="w-5 h-5 text-blue-600 shrink-0" aria-hidden="true" />
          <span>
            <span className="block text-sm font-medium text-slate-900 dark:text-slate-50">Nova versão disponível: {st.version}</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              {st.portable ? 'A versão portátil não se atualiza sozinha. Toque para baixar.' : 'Toque para ver e baixar.'}
            </span>
          </span>
        </button>
      ) : status === 'none' ? (
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
          <p className="text-sm text-slate-700 dark:text-slate-200">
            Você já está na versão mais recente ({st.currentVersion}).
          </p>
          {closeBtn}
        </div>
      ) : (
        <button type="button" onClick={onOpen} className="flex w-full items-center gap-2 text-left">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" aria-hidden="true" />
          <span>
            <span className="block text-sm font-medium text-slate-900 dark:text-slate-50">Não foi possível verificar atualizações</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">{st.error} Toque para tentar de novo.</span>
          </span>
        </button>
      )}
    </div>
  );
}
