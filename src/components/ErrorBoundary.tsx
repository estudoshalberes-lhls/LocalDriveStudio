import { Component, isValidElement, Suspense, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** 'screen': the whole program failed. Otherwise only one part of it. */
  screen?: boolean;
  /** Closes the part that failed (editor, window, panel). */
  onClose?: () => void;
  /** A new value tries to show the content again. */
  resetKey?: unknown;
}

/**
 * Keeps a failure in one part (editor, window, panel) from blanking the whole
 * program: React removes the entire tree when nothing catches a render error.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[localdrive] falha na tela', error, info.componentStack);
  }

  componentDidUpdate(prev: ErrorBoundaryProps) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    const { screen, onClose, children } = this.props;
    if (!error) return children;

    const button = 'px-3.5 py-2 rounded-lg text-sm font-semibold';
    const card = (
      <div role="alert" className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 text-left shadow-xl">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Algo deu errado</h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
          {screen
            ? 'O programa encontrou um erro. Recarregue para continuar; os arquivos já salvos no disco continuam lá.'
            : 'Esta parte do programa falhou. O restante continua funcionando.'}
        </p>
        <details className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          <summary className="cursor-pointer">Detalhes do erro</summary>
          <p className="mt-1 break-words font-mono">{error.message}</p>
        </details>
        <div className="mt-4 flex justify-end gap-2">
          {onClose && (
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                onClose();
              }}
              className={`${button} text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`}
            >
              Fechar
            </button>
          )}
          <button type="button" onClick={() => window.location.reload()} className={`${button} bg-blue-600 hover:bg-blue-700 text-white`}>
            Recarregar o programa
          </button>
        </div>
      </div>
    );

    if (screen) return <div className="min-h-screen flex items-center justify-center p-4 bg-slate-100 dark:bg-slate-950">{card}</div>;
    // A closable part may be a window mounted anywhere: show it above the page.
    if (onClose) return <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/50">{card}</div>;
    return <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center p-4">{card}</div>;
  }
}

/** The close handler a window or panel already receives, if any. */
export function closeHandlerOf(props: unknown): (() => void) | undefined {
  const { onClose, onCancel } = (props ?? {}) as { onClose?: unknown; onCancel?: unknown };
  const handler = onClose ?? onCancel;
  return typeof handler === 'function' ? (handler as () => void) : undefined;
}

/** Suspense that also contains failures of what it loads. */
export function SafeSuspense({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return (
    <ErrorBoundary onClose={closeHandlerOf(isValidElement(children) ? children.props : undefined)}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ErrorBoundary>
  );
}
