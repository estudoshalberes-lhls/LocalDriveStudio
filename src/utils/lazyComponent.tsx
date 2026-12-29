import { closeHandlerOf, ErrorBoundary } from '../components/ErrorBoundary';
import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';

/**
 * Wraps a dynamically imported named export in React.lazy + Suspense so the
 * caller can render it exactly like a statically imported component while
 * its code (and heavy dependencies) live in a separate chunk.
 */
export function lazyNamed<
  M extends Record<string, unknown>,
  K extends keyof M & string,
>(loader: () => Promise<M>, name: K, fallback: ReactNode = null) {
  type P = M[K] extends ComponentType<infer Props> ? Props : never;
  const Lazy = lazy(async () => {
    const mod = await loader();
    return { default: mod[name] as unknown as ComponentType<P> };
  });
  function LazyNamed(props: P) {
    return (
      <ErrorBoundary onClose={closeHandlerOf(props)}>
        <Suspense fallback={fallback}>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <Lazy {...(props as any)} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  LazyNamed.displayName = `Lazy(${name})`;
  return LazyNamed;
}

export function PanelLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex-1 flex items-center justify-center min-h-[200px] text-sm opacity-60"
    >
      Carregando…
    </div>
  );
}
