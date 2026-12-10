import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LayoutGrid, List } from 'lucide-react';
import type { GroupByMode, ListDensity, ViewMode } from '../types/files';

interface ViewOptionsMenuProps {
  viewMode: ViewMode;
  density: ListDensity;
  detailsOpen: boolean;
  groupBy?: GroupByMode;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeDensity: (density: ListDensity) => void;
  onChangeGroupBy?: (groupBy: GroupByMode) => void;
  onToggleDetails: () => void;
  /** How items open with the mouse: one click (web style) or two (Windows Explorer style). */
  openMode?: 'single' | 'double';
  onChangeOpenMode?: (mode: 'single' | 'double') => void;
}

const GROUP_BY_OPTIONS: Array<{ value: GroupByMode; label: string }> = [
  { value: 'none', label: 'Nenhum' },
  { value: 'type', label: 'Tipo de arquivo' },
  { value: 'date', label: 'Data de modificação' },
  { value: 'size', label: 'Tamanho' },
  { value: 'extension', label: 'Extensão' },
  { value: 'tag', label: 'Etiqueta' },
];

/** One "Exibir" menu for layout, density, visual grouping and the details panel. */
export function ViewOptionsMenu({
  viewMode,
  density,
  detailsOpen,
  groupBy = 'none',
  onChangeViewMode,
  onChangeDensity,
  onChangeGroupBy,
  onToggleDetails,
  openMode,
  onChangeOpenMode,
}: ViewOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 0,
    left: 0,
    maxHeight: 520,
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menuWidth = 240;
      const margin = 8;
      const left = Math.max(
        margin,
        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin)
      );
      const top = rect.bottom + 6;
      const maxHeight = Math.max(200, window.innerHeight - top - margin);
      setCoords({ top, left, maxHeight });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !rootRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item = (
    label: string,
    checked: boolean,
    onSelect: () => void,
    role: 'menuitemradio' | 'menuitemcheckbox' = 'menuitemradio',
    hint?: string
  ) => (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      onClick={onSelect}
      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left text-[13px] ld-nav-item ${
        checked
          ? 'ld-nav-item-active font-medium'
          : 'text-slate-700 dark:text-slate-200'
      }`}
    >
      <Check
        className={`w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400 ${checked ? '' : 'invisible'}`}
      />
      <span className="flex-1">{label}</span>
      {hint && (
        <kbd className="font-mono text-[11px] text-slate-400">{hint}</kbd>
      )}
    </button>
  );

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
          groupBy !== 'none'
            ? 'border-blue-300 dark:border-blue-700 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
        }`}
        title="Escolher como os arquivos são exibidos e agrupados"
      >
        {viewMode === 'grid' ? (
          <LayoutGrid className="w-4 h-4" />
        ) : (
          <List className="w-4 h-4" />
        )}
        <span className="hidden sm:inline">Exibir</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Opções de exibição"
            style={{
              top: coords.top,
              left: coords.left,
              maxHeight: coords.maxHeight,
            }}
            className="fixed w-60 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ld-glass-popover ld-animate-pop z-[95] overflow-y-auto shadow-2xl"
          >
            <p className="px-3 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Layout
            </p>
            {item('Lista', viewMode === 'list', () => onChangeViewMode('list'))}
            {item('Grade', viewMode === 'grid', () => onChangeViewMode('grid'))}
            <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
            <p className="px-3 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Espaçamento
            </p>
            {item('Confortável', density === 'comfortable', () =>
              onChangeDensity('comfortable')
            )}
            {item('Compacto', density === 'compact', () =>
              onChangeDensity('compact')
            )}
            {onChangeGroupBy && (
              <>
                <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
                <p className="px-3 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Agrupar visualmente por
                </p>
                {GROUP_BY_OPTIONS.map((opt) => (
                  <div key={opt.value}>
                    {item(opt.label, groupBy === opt.value, () => {
                      onChangeGroupBy(opt.value);
                      setOpen(false);
                    })}
                  </div>
                ))}
              </>
            )}
            {onChangeOpenMode && (
              <>
                <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
                <p className="px-3 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Abrir itens com o mouse
                </p>
                {item('Dois cliques', openMode === 'double', () => onChangeOpenMode('double'))}
                {item('Um clique', openMode === 'single', () => onChangeOpenMode('single'))}
              </>
            )}
            <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
            {item(
              'Painel de detalhes',
              detailsOpen,
              onToggleDetails,
              'menuitemcheckbox',
              'Espaço'
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
