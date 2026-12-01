import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';

interface CopyModeBadgeProps {
  canEnableDirectWrite: boolean;
  onEnableDirectWrite: () => void;
}

/** Small "Modo cópia" chip; the explanation lives in a popover instead of a full-width banner. */
export function CopyModeBadge({ canEnableDirectWrite, onEnableDirectWrite }: CopyModeBadgeProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // The badge sits inside an overflow-hidden toolbar, so the popover is positioned with `fixed`.
  const toggle = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      setPos({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 296)) });
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls="ld-copy-mode-help"
        className="h-6 px-2 rounded-full border border-amber-300/80 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 text-[11px] font-medium text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
      >
        <Download className="w-3 h-3" aria-hidden="true" />
        Modo cópia
      </button>
      {open && pos && (
        <div
          id="ld-copy-mode-help"
          style={{ top: pos.top, left: pos.left }}
          role="dialog"
          aria-label="O que é o modo cópia"
          className="fixed w-72 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-40 text-xs leading-relaxed text-slate-600 dark:text-slate-300"
        >
          <p>
            Esta pasta foi aberta sem permissão de gravação. Ao salvar um
            documento, planilha ou PDF, o navegador baixa uma cópia com as
            alterações; o arquivo original não muda.
          </p>
          {canEnableDirectWrite && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onEnableDirectWrite();
              }}
              className="mt-3 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
            >
              Ativar gravação direta
            </button>
          )}
        </div>
      )}
    </div>
  );
}
