import {
  Columns3,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  Minus,
  PanelRight,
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
  totalBytes: number;
  selectedCount: number;
  selectedBytes: number;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  allowColumnsView?: boolean;
  zoomLevel: ExplorerZoomLevel;
  onChangeZoomLevel: (level: ExplorerZoomLevel) => void;
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
  typeAheadQuery?: string;
  folderSizesCalculating?: boolean;
  onCalculateFolderSizes?: () => void;
  folderSizesCalculated?: boolean;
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
  totalBytes,
  selectedCount,
  selectedBytes,
  viewMode,
  onChangeViewMode,
  allowColumnsView = false,
  zoomLevel,
  onChangeZoomLevel,
  detailsOpen,
  onToggleDetails,
  typeAheadQuery,
  folderSizesCalculating = false,
  onCalculateFolderSizes,
  folderSizesCalculated = false,
  extraStatusLabel,
  emptyLabel,
}: ExplorerStatusBarProps) {
  const totalItems = folderCount + fileCount;

  return (
    <footer
      aria-label="Barra de status do explorador"
      className="ld-bar-status h-7 px-3 border-t ld-tab-strip flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-400 shrink-0 select-none"
    >
      {/* Left: real item counts, selection summary, optional type-ahead jump cue */}
      <div className="flex items-center gap-2 min-w-0 overflow-hidden tabular-nums">
        {selectedCount > 0 ? (
          <span className="truncate">
            {totalItems} {totalItems === 1 ? 'item' : 'itens'}
            <span className="mx-1.5 text-slate-400">|</span>
            <span className="font-medium text-[var(--ld-accent-solid)]">
              {selectedCount} {selectedCount === 1 ? 'item selecionado' : 'itens selecionados'}
              {selectedBytes > 0 ? `, ${formatBytes(selectedBytes)}` : ''}
            </span>
          </span>
        ) : (
          <span className="truncate">
            {totalItems === 0 ? (
              emptyLabel ?? 'Pasta vazia'
            ) : (
              <>
                {folderCount > 0 && (
                  <>
                    {folderCount} {folderCount === 1 ? 'pasta' : 'pastas'}
                  </>
                )}
                {folderCount > 0 && fileCount > 0 && ' · '}
                {fileCount > 0 && (
                  <>
                    {fileCount} {fileCount === 1 ? 'arquivo' : 'arquivos'}
                  </>
                )}
                {totalBytes > 0 && ` · ${formatBytes(totalBytes)}`}
              </>
            )}
          </span>
        )}

        {extraStatusLabel && (
          <span className="hidden md:inline text-slate-600 dark:text-slate-400 truncate">
            · {extraStatusLabel}
          </span>
        )}

        {folderCount > 0 && onCalculateFolderSizes && (
          <button
            type="button"
            onClick={onCalculateFolderSizes}
            disabled={folderSizesCalculating}
            className="hidden lg:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-60 transition-colors shrink-0"
            title="Calcular o tamanho real de todas as pastas visíveis em segundo plano"
          >
            {folderSizesCalculating ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-blue-600 dark:text-blue-400" />
                <span>Calculando tamanhos...</span>
              </>
            ) : (
              <>
                <HardDrive className="w-3 h-3" />
                <span>{folderSizesCalculated ? 'Recalcular tamanhos' : 'Calcular tamanhos'}</span>
              </>
            )}
          </button>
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

      {/* Right: compact view switcher + zoom stepper + details toggle */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Zoom stepper */}
        <div
          className="hidden sm:flex items-center gap-0.5 border-r border-slate-200/80 dark:border-white/[0.08] pr-2"
          title="Tamanho das pastas e miniaturas (também funciona com Ctrl + Scroll)"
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
          <span className="hidden md:inline px-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums min-w-[4.5rem] text-center">
            {EXPLORER_ZOOM_LABELS[zoomLevel]}
          </span>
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

        {onToggleDetails && (
          <button
            type="button"
            onClick={onToggleDetails}
            aria-pressed={Boolean(detailsOpen)}
            title={detailsOpen ? 'Ocultar painel de detalhes' : 'Mostrar painel de detalhes'}
            className={`w-6 h-5 rounded flex items-center justify-center transition-colors border-l border-slate-200/80 dark:border-white/[0.08] pl-1.5 ${
              detailsOpen
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </footer>
  );
}
