import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Columns3, Eye, LayoutGrid, List, Minus, Plus } from 'lucide-react';
import type { GroupByMode, ListDensity, ViewMode } from '../types/files';
import {
  EXPLORER_ZOOM_LABELS,
  MAX_EXPLORER_ZOOM,
  MIN_EXPLORER_ZOOM,
  clampExplorerZoom,
  type ExplorerZoomLevel,
} from '../utils/folderVisuals';

interface ViewOptionsMenuProps {
  viewMode: ViewMode;
  density: ListDensity;
  detailsOpen: boolean;
  groupBy?: GroupByMode;
  allowColumnsView?: boolean;
  zoomLevel?: ExplorerZoomLevel;
  onChangeZoomLevel?: (level: ExplorerZoomLevel) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeDensity: (density: ListDensity) => void;
  onChangeGroupBy?: (groupBy: GroupByMode) => void;
  onToggleDetails: () => void;
  /** How items open with the mouse: one click (web style) or two (Windows Explorer style). */
  openMode?: 'single' | 'double';
  /** 'command' renders the tall icon+label trigger of the command bar. */
  triggerVariant?: 'compact' | 'command';
  onChangeOpenMode?: (mode: 'single' | 'double') => void;
}

const GROUP_BY_OPTIONS: Array<{ value: GroupByMode; label: string }> = [
  { value: 'none', label: 'Nenhum (misto)' },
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
  allowColumnsView = false,
  zoomLevel,
  onChangeZoomLevel,
  onChangeViewMode,
  onChangeDensity,
  onChangeGroupBy,
  onToggleDetails,
  openMode,
  onChangeOpenMode,
  triggerVariant = 'compact',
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
      const menuWidth = 248;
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
        className={
          triggerVariant === 'command'
            ? `inline-flex flex-col items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08] min-w-[3.5rem] ${
                groupBy !== 'none'
                  ? 'text-[var(--ld-accent-solid)]'
                  : 'text-slate-700 dark:text-slate-200'
              }`
            : `h-7 px-2 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                groupBy !== 'none'
                  ? 'border-[var(--ld-accent-solid)] bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)]'
                  : 'border-slate-300/80 dark:border-white/[0.1] bg-white/85 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
              }`
        }
        title="Escolher como os arquivos são exibidos e agrupados"
      >
        {triggerVariant === 'command' ? (
          <>
            <Eye className="w-4 h-4" />
            <span className="inline-flex items-center gap-0.5">
              Exibir
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </span>
          </>
        ) : (
          <>
            {viewMode === 'grid' ? (
              <LayoutGrid className="w-3.5 h-3.5" />
            ) : viewMode === 'columns' ? (
              <Columns3 className="w-3.5 h-3.5" />
            ) : (
              <List className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Exibir</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </>
        )}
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
            className="fixed w-62 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ld-glass-popover ld-animate-pop z-[95] overflow-y-auto shadow-2xl"
          >
            <p className="px-3 pt-1 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Layout
            </p>
            {item('Lista', viewMode === 'list', () => onChangeViewMode('list'))}
            {item('Grade', viewMode === 'grid', () => onChangeViewMode('grid'))}
            {allowColumnsView &&
              item('Colunas', viewMode === 'columns', () =>
                onChangeViewMode('columns')
              )}
            {zoomLevel !== undefined && onChangeZoomLevel && (
              <>
                <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
                <div className="px-2.5 pt-1 pb-1.5">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Tamanho das pastas
                    </span>
                    <kbd className="font-mono text-[10px] text-slate-400">
                      Ctrl + Scroll
                    </kbd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={zoomLevel <= MIN_EXPLORER_ZOOM}
                      onClick={() =>
                        onChangeZoomLevel(clampExplorerZoom(zoomLevel - 1))
                      }
                      className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
                      aria-label="Diminuir tamanho das pastas"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex-1 text-center">
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-100 tabular-nums">
                        {EXPLORER_ZOOM_LABELS[zoomLevel]}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={zoomLevel >= MAX_EXPLORER_ZOOM}
                      onClick={() =>
                        onChangeZoomLevel(clampExplorerZoom(zoomLevel + 1))
                      }
                      className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
                      aria-label="Aumentar tamanho das pastas"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="mt-1.5 grid grid-cols-5 gap-1">
                    {([1, 2, 3, 4, 5] as ExplorerZoomLevel[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => onChangeZoomLevel(lvl)}
                        className={`h-1.5 rounded-full transition-colors ${
                          lvl <= zoomLevel
                            ? 'bg-blue-600 dark:bg-blue-400'
                            : 'bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600'
                        }`}
                        title={EXPLORER_ZOOM_LABELS[lvl]}
                        aria-label={`Tamanho ${EXPLORER_ZOOM_LABELS[lvl]}`}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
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
