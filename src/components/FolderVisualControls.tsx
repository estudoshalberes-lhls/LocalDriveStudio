import { Check, Minus, Palette, Plus } from 'lucide-react';
import {
  DEFAULT_EXPLORER_ZOOM,
  EXPLORER_ZOOM_LABELS,
  FOLDER_COLOR_PRESETS,
  MAX_EXPLORER_ZOOM,
  MIN_EXPLORER_ZOOM,
  clampExplorerZoom,
  type ExplorerZoomLevel,
  type FolderColorId,
} from '../utils/folderVisuals';

export function ExplorerZoomHud({
  visible,
  zoomLevel,
  onChangeZoom,
}: {
  visible: boolean;
  zoomLevel: ExplorerZoomLevel;
  onChangeZoom: (next: ExplorerZoomLevel) => void;
}) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[85] flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-xl text-xs text-slate-700 dark:text-slate-200 select-none"
    >
      <button
        type="button"
        disabled={zoomLevel <= MIN_EXPLORER_ZOOM}
        onClick={() => onChangeZoom(clampExplorerZoom(zoomLevel - 1))}
        className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
        aria-label="Diminuir tamanho das pastas"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <div className="min-w-[104px] text-center">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {EXPLORER_ZOOM_LABELS[zoomLevel]}
        </span>
        <span className="ml-1.5 text-[11px] text-slate-400 tabular-nums">
          {zoomLevel}/5
        </span>
      </div>
      <button
        type="button"
        disabled={zoomLevel >= MAX_EXPLORER_ZOOM}
        onClick={() => onChangeZoom(clampExplorerZoom(zoomLevel + 1))}
        className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
        aria-label="Aumentar tamanho das pastas"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
      {zoomLevel !== DEFAULT_EXPLORER_ZOOM && (
        <button
          type="button"
          onClick={() => onChangeZoom(DEFAULT_EXPLORER_ZOOM)}
          className="ml-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
        >
          Padrão
        </button>
      )}
    </div>
  );
}

export function FolderColorMenuSection({
  currentColor,
  onSelectColor,
}: {
  currentColor?: FolderColorId | null;
  onSelectColor: (colorId: FolderColorId) => void;
}) {
  const activeId: FolderColorId = currentColor || 'amber';

  return (
    <div className="px-3 py-2">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
        <Palette className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Cor da pasta</span>
      </div>
      <div className="flex items-center justify-between gap-1.5">
        {FOLDER_COLOR_PRESETS.map((preset) => {
          const isActive = activeId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectColor(preset.id)}
              title={preset.label}
              aria-label={`Cor da pasta: ${preset.label}`}
              aria-pressed={isActive}
              style={{ backgroundColor: preset.swatch }}
              className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 ${
                isActive
                  ? 'ring-2 ring-slate-900 dark:ring-white ring-offset-1 dark:ring-offset-slate-900 scale-105'
                  : 'opacity-85 hover:opacity-100'
              }`}
            >
              {isActive && (
                <Check className="w-3 h-3 text-white stroke-[3]" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
