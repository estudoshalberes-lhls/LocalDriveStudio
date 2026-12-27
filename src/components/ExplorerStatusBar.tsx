import {
  Cloud,
  Columns3,
  LayoutGrid,
  List,
  Minus,
  Plus,
} from 'lucide-react';
import type { ViewMode } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import {
  EXPLORER_ZOOM_LABELS,
  MAX_EXPLORER_ZOOM,
  MIN_EXPLORER_ZOOM,
  clampExplorerZoom,
  type ExplorerZoomLevel,
} from '../utils/folderVisuals';

interface ExplorerStatusBarProps {
  folderCount: number;
  fileCount: number;
  /** Kept for callers; the mockup status bar shows counts, not totals. */
  totalBytes?: number;
  selectedCount: number;
  selectedBytes: number;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  allowColumnsView?: boolean;
  zoomLevel: ExplorerZoomLevel;
  onChangeZoomLevel: (level: ExplorerZoomLevel) => void;
  typeAheadQuery?: string;
  /** Center status, e.g. "LocalDrive Studio conectado" / "Modo cópia ativo". */
  connectionLabel?: string;
  extraStatusLabel?: string;
  emptyLabel?: string;
}

/**
 * Compact 28px native desktop status bar pinned to the bottom of file viewports
 * (RustyFiles / modern Explorer style). Displays real folder/file totals,
 * active selection totals, type-ahead indicator, layout switchers, and zoom stepper.
 */
export function ExplorerStatusBar({
  folderCount,
  fileCount,
  selectedCount,
  selectedBytes,
  viewMode,
  onChangeViewMode,
  allowColumnsView = false,
  zoomLevel,
  onChangeZoomLevel,
  typeAheadQuery,
  connectionLabel,
  extraStatusLabel,
  emptyLabel,
}: ExplorerStatusBarProps) {
  const totalItems = folderCount + fileCount;

  return (
    <footer
      aria-label="Barra de status do explorador"
      className="ld-bar-status h-7 px-3 border-t ld-tab-strip flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-400 shrink-0 select-none"
    >
      {/* Left (mockup): "N itens | M selecionado(s), tamanho" */}
      <div className="flex items-center gap-2 min-w-0 overflow-hidden tabular-nums flex-1">
        <span className="truncate">
          {totalItems === 0 && selectedCount === 0 ? (
            emptyLabel ?? '0 itens'
          ) : (
            <>
              {totalItems} {totalItems === 1 ? 'item' : 'itens'}
              {selectedCount > 0 && (
                <>
                  <span className="mx-1.5 text-slate-400">|</span>
                  <span className="font-medium text-[var(--ld-accent-solid)]">
                    {selectedCount}{' '}
                    {selectedCount === 1
                      ? 'item selecionado'
                      : 'itens selecionados'}
                    {selectedBytes > 0 ? `, ${formatBytes(selectedBytes)}` : ''}
                  </span>
                </>
              )}
            </>
          )}
        </span>
        {extraStatusLabel && (
          <span className="hidden md:inline text-slate-600 dark:text-slate-400 truncate">
            · {extraStatusLabel}
          </span>
        )}
        {typeAheadQuery && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-mono text-[11px] shrink-0"
            role="status"
          >
            Ir para: {typeAheadQuery}
          </span>
        )}
      </div>

      {/* Center (mockup): connection status */}
      {connectionLabel && (
        <div className="hidden md:flex items-center gap-1.5 shrink-0 text-slate-600 dark:text-slate-300">
          <Cloud className="w-3.5 h-3.5 text-[var(--ld-accent-solid)]" aria-hidden="true" />
          <span className="whitespace-nowrap">{connectionLabel}</span>
        </div>
      )}

      {/* Right (mockup): view toggles + zoom slider */}
      <div className="flex items-center gap-2 shrink-0 flex-1 justify-end">
        {/* Zoom slider */}
        <div
          className="hidden sm:flex items-center gap-0.5"
          title={`Tamanho das pastas e miniaturas: ${EXPLORER_ZOOM_LABELS[zoomLevel]} (também funciona com Ctrl + Scroll)`}
        >
          <button
            type="button"
            disabled={zoomLevel <= MIN_EXPLORER_ZOOM}
            onClick={() => onChangeZoomLevel(clampExplorerZoom(zoomLevel - 1))}
            className="w-5 h-5 rounded flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
            aria-label="Diminuir tamanho das pastas"
          >
            <Minus className="w-3 h-3" />
          </button>
          <input
            type="range"
            min={MIN_EXPLORER_ZOOM}
            max={MAX_EXPLORER_ZOOM}
            step={1}
            value={zoomLevel}
            onChange={(e) =>
              onChangeZoomLevel(clampExplorerZoom(Number(e.target.value)))
            }
            className="w-20 accent-blue-600 cursor-pointer"
            aria-label={`Zoom: ${EXPLORER_ZOOM_LABELS[zoomLevel]}`}
          />
          <button
            type="button"
            disabled={zoomLevel >= MAX_EXPLORER_ZOOM}
            onClick={() => onChangeZoomLevel(clampExplorerZoom(zoomLevel + 1))}
            className="w-5 h-5 rounded flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
            aria-label="Aumentar tamanho das pastas"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>

        {/* View mode quick buttons */}
        <div
          className="flex items-center gap-0.5"
          role="group"
          aria-label="Modo de visualização"
        >
          <button
            type="button"
            onClick={() => onChangeViewMode('list')}
            aria-pressed={viewMode === 'list'}
            title="Visualização em Lista"
            className={`w-6 h-5 rounded flex items-center justify-center transition-colors ${
              viewMode === 'list'
                ? 'bg-slate-200/90 dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-white/[0.06]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('grid')}
            aria-pressed={viewMode === 'grid'}
            title="Visualização em Grade"
            className={`w-6 h-5 rounded flex items-center justify-center transition-colors ${
              viewMode === 'grid'
                ? 'bg-slate-200/90 dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-white/[0.06]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          {allowColumnsView && (
            <button
              type="button"
              onClick={() => onChangeViewMode('columns')}
              aria-pressed={viewMode === 'columns'}
              title="Visualização em Colunas (Miller Columns)"
              className={`w-6 h-5 rounded flex items-center justify-center transition-colors ${
                viewMode === 'columns'
                  ? 'bg-slate-200/90 dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

      </div>
    </footer>
  );
}
