/**
 * Loads the viewers/editors while the app is idle, so the first file opens as
 * fast as the next ones (the idea behind rustyfiles keeping its preview ready).
 * Same modules the lazy() calls use: the browser downloads and compiles once.
 */
const LOADERS: Array<() => Promise<unknown>> = [
  () => import('../components/editors/EditorModal'),
  () => import('../components/editors/PdfEditor'),
  () => import('../components/editors/DocxEditor'),
  () => import('../components/editors/SheetEditor'),
  () => import('../components/editors/MediaViewer'),
  () => import('../components/editors/TextCodeEditor'),
  () => import('../components/QuickLookModal'),
];

let started = false;

export function preloadEditorsWhenIdle(): void {
  if (started || typeof window === 'undefined') return;
  // Don't spend a metered or very slow connection on files that may never open.
  const net = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (net?.saveData) return;
  started = true;
  const idle = (run: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(run, { timeout: 4000 }) : globalThis.setTimeout(run, 800);
  // One at a time, so the screen stays responsive.
  const next = (i: number) => {
    if (i >= LOADERS.length) return;
    idle(() => void LOADERS[i]().catch(() => {}).then(() => next(i + 1)));
  };
  next(0);
}
