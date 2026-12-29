import { useCallback, useEffect, useRef, useState } from 'react';

export type FolderColorId =
  | 'amber'
  | 'blue'
  | 'emerald'
  | 'rose'
  | 'violet'
  | 'cyan'
  | 'orange'
  | 'slate';

export interface FolderColorPreset {
  id: FolderColorId;
  label: string;
  /** Solid swatch dot color for pickers. */
  swatch: string;
  /** SVG stroke + fill classes for lucide Folder icon. */
  iconClass: string;
  /** Soft icon-container background & border classes. */
  tileClass: string;
  /** Subtle card tint/border accent when custom colored. */
  cardAccentClass: string;
}

export const FOLDER_COLOR_PRESETS: readonly FolderColorPreset[] = [
  {
    id: 'amber',
    label: 'Âmbar (Padrão)',
    swatch: '#f59e0b',
    iconClass:
      'text-[#c98a12] dark:text-[#e0a81e] fill-[#f7c948] dark:fill-[#f7c948]',
    tileClass:
      'bg-amber-50/95 dark:bg-amber-500/15 border-amber-200/70 dark:border-amber-400/20',
    cardAccentClass:
      'hover:border-amber-300/80 dark:hover:border-amber-500/40',
  },
  {
    id: 'blue',
    label: 'Azul',
    swatch: '#2563eb',
    iconClass:
      'text-blue-600 dark:text-blue-400 fill-blue-200/90 dark:fill-blue-400/25',
    tileClass:
      'bg-blue-50/95 dark:bg-blue-500/15 border-blue-200/75 dark:border-blue-400/25',
    cardAccentClass:
      'border-blue-200/70 dark:border-blue-500/30 bg-blue-50/25 dark:bg-blue-950/20 hover:border-blue-300 dark:hover:border-blue-400/50',
  },
  {
    id: 'emerald',
    label: 'Verde',
    swatch: '#059669',
    iconClass:
      'text-emerald-600 dark:text-emerald-400 fill-emerald-200/90 dark:fill-emerald-400/25',
    tileClass:
      'bg-emerald-50/95 dark:bg-emerald-500/15 border-emerald-200/75 dark:border-emerald-400/25',
    cardAccentClass:
      'border-emerald-200/70 dark:border-emerald-500/30 bg-emerald-50/25 dark:bg-emerald-950/20 hover:border-emerald-300 dark:hover:border-emerald-400/50',
  },
  {
    id: 'rose',
    label: 'Vermelho',
    swatch: '#e11d48',
    iconClass:
      'text-rose-600 dark:text-rose-400 fill-rose-200/90 dark:fill-rose-400/25',
    tileClass:
      'bg-rose-50/95 dark:bg-rose-500/15 border-rose-200/75 dark:border-rose-400/25',
    cardAccentClass:
      'border-rose-200/70 dark:border-rose-500/30 bg-rose-50/25 dark:bg-rose-950/20 hover:border-rose-300 dark:hover:border-rose-400/50',
  },
  {
    id: 'violet',
    label: 'Roxo',
    swatch: '#7c3aed',
    iconClass:
      'text-violet-600 dark:text-violet-400 fill-violet-200/90 dark:fill-violet-400/25',
    tileClass:
      'bg-violet-50/95 dark:bg-violet-500/15 border-violet-200/75 dark:border-violet-400/25',
    cardAccentClass:
      'border-violet-200/70 dark:border-violet-500/30 bg-violet-50/25 dark:bg-violet-950/20 hover:border-violet-300 dark:hover:border-violet-400/50',
  },
  {
    id: 'cyan',
    label: 'Ciano',
    swatch: '#0891b2',
    iconClass:
      'text-cyan-600 dark:text-cyan-400 fill-cyan-200/90 dark:fill-cyan-400/25',
    tileClass:
      'bg-cyan-50/95 dark:bg-cyan-500/15 border-cyan-200/75 dark:border-cyan-400/25',
    cardAccentClass:
      'border-cyan-200/70 dark:border-cyan-500/30 bg-cyan-50/25 dark:bg-cyan-950/20 hover:border-cyan-300 dark:hover:border-cyan-400/50',
  },
  {
    id: 'orange',
    label: 'Laranja',
    swatch: '#ea580c',
    iconClass:
      'text-orange-600 dark:text-orange-400 fill-orange-200/90 dark:fill-orange-400/25',
    tileClass:
      'bg-orange-50/95 dark:bg-orange-500/15 border-orange-200/75 dark:border-orange-400/25',
    cardAccentClass:
      'border-orange-200/70 dark:border-orange-500/30 bg-orange-50/25 dark:bg-orange-950/20 hover:border-orange-300 dark:hover:border-orange-400/50',
  },
  {
    id: 'slate',
    label: 'Grafite',
    swatch: '#64748b',
    iconClass:
      'text-slate-600 dark:text-slate-300 fill-slate-200/90 dark:fill-slate-600/40',
    tileClass:
      'bg-slate-100/95 dark:bg-slate-700/40 border-slate-200/80 dark:border-slate-600/40',
    cardAccentClass:
      'border-slate-300/75 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/30 hover:border-slate-400/70 dark:hover:border-slate-600',
  },
] as const;

const FOLDER_COLOR_BY_ID: Record<FolderColorId, FolderColorPreset> =
  FOLDER_COLOR_PRESETS.reduce(
    (acc, preset) => {
      acc[preset.id] = preset;
      return acc;
    },
    {} as Record<FolderColorId, FolderColorPreset>
  );

export function getFolderColorPreset(
  colorId?: FolderColorId | string | null
): FolderColorPreset {
  if (colorId && colorId in FOLDER_COLOR_BY_ID) {
    return FOLDER_COLOR_BY_ID[colorId as FolderColorId];
  }
  return FOLDER_COLOR_BY_ID.amber;
}

const FOLDER_COLORS_STORAGE_KEY = 'localdrive:folder-colors:v1';
const FOLDER_COLORS_EVENT = 'localdrive:folder-colors-changed';

export function readFolderColorMap(): Record<string, FolderColorId> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FOLDER_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, FolderColorId> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v in FOLDER_COLOR_BY_ID) {
        clean[k] = v as FolderColorId;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveFolderColor(
  storageKey: string,
  colorId: FolderColorId | null
): Record<string, FolderColorId> {
  const current = readFolderColorMap();
  if (!colorId || colorId === 'amber') {
    delete current[storageKey];
  } else {
    current[storageKey] = colorId;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        FOLDER_COLORS_STORAGE_KEY,
        JSON.stringify(current)
      );
      window.dispatchEvent(new CustomEvent(FOLDER_COLORS_EVENT));
    } catch {
      // ignore storage quota failures
    }
  }
  return current;
}

export function makeLocalFolderColorKey(
  workspaceKey: string | undefined,
  path: string
): string {
  return `hd:${workspaceKey || 'default'}::${path}`;
}

export function makeDriveFolderColorKey(fileId: string): string {
  return `gdrive:${fileId}`;
}

export function useFolderColors() {
  const [colors, setColors] = useState<Record<string, FolderColorId>>(() =>
    readFolderColorMap()
  );

  useEffect(() => {
    const sync = () => setColors(readFolderColorMap());
    window.addEventListener(FOLDER_COLORS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FOLDER_COLORS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setColor = useCallback(
    (key: string, colorId: FolderColorId | null) => {
      setColors(saveFolderColor(key, colorId));
    },
    []
  );

  return { folderColors: colors, setFolderColor: setColor };
}

/* -------------------------------------------------------------------------- */
/* Explorer Zoom Level (1..5) + Ctrl+Scroll Wheel Control                     */
/* -------------------------------------------------------------------------- */

export type ExplorerZoomLevel = 1 | 2 | 3 | 4 | 5;

export const MIN_EXPLORER_ZOOM: ExplorerZoomLevel = 1;
export const MAX_EXPLORER_ZOOM: ExplorerZoomLevel = 5;
export const DEFAULT_EXPLORER_ZOOM: ExplorerZoomLevel = 3;

export const EXPLORER_ZOOM_LABELS: Record<ExplorerZoomLevel, string> = {
  1: 'Muito pequeno',
  2: 'Pequeno',
  3: 'Médio',
  4: 'Grande',
  5: 'Extra grande',
};

const EXPLORER_ZOOM_STORAGE_KEY = 'localdrive:explorer-zoom-level:v1';
const EXPLORER_ZOOM_EVENT = 'localdrive:explorer-zoom-changed';

export function clampExplorerZoom(value: number): ExplorerZoomLevel {
  if (value <= 1) return 1;
  if (value >= 5) return 5;
  return Math.round(value) as ExplorerZoomLevel;
}

export function readStoredExplorerZoom(): ExplorerZoomLevel {
  if (typeof window === 'undefined') return DEFAULT_EXPLORER_ZOOM;
  try {
    // Mockup layout migration: medium icons on first open of the new layout.
    if (window.localStorage.getItem('localdrive:layout-mockup:v2') !== '1') {
      return 3;
    }
    const raw = window.localStorage.getItem(EXPLORER_ZOOM_STORAGE_KEY);
    if (!raw) return DEFAULT_EXPLORER_ZOOM;
    const num = Number(raw);
    if (!Number.isFinite(num)) return DEFAULT_EXPLORER_ZOOM;
    return clampExplorerZoom(num);
  } catch {
    return DEFAULT_EXPLORER_ZOOM;
  }
}

export function writeStoredExplorerZoom(level: ExplorerZoomLevel): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EXPLORER_ZOOM_STORAGE_KEY, String(level));
    window.dispatchEvent(new CustomEvent(EXPLORER_ZOOM_EVENT, { detail: level }));
  } catch {
    // ignore storage errors
  }
}

/**
 * Computes responsive grid column count for a given container width and zoom level.
 * Higher zoom = larger cards = fewer columns.
 */
export function computeZoomGridCols(
  width: number,
  zoom: ExplorerZoomLevel
): number {
  const safeWidth = Math.max(240, width);
  // Target card min-width per zoom level
  const minCardWidth: Record<ExplorerZoomLevel, number> = {
    1: 162,
    2: 196,
    3: 235,
    4: 295,
    5: 375,
  };
  const maxCols: Record<ExplorerZoomLevel, number> = {
    1: 7,
    2: 6,
    3: 5,
    4: 4,
    5: 3,
  };
  const computed = Math.floor(safeWidth / minCardWidth[zoom]);
  // A single column leaves huge empty cards: two fit from 400px, except zoomed in.
  const minCols = safeWidth >= 400 && zoom <= 3 ? 2 : 1;
  return Math.max(minCols, Math.min(maxCols[zoom], computed));
}

/**
 * Tailwind grid-cols classes for non-virtualized responsive grids (like Google Drive).
 */
export function getResponsiveGridColsClass(zoom: ExplorerZoomLevel): string {
  switch (zoom) {
    case 1:
      return 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7';
    case 2:
      return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6';
    case 3:
      return 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';
    case 4:
      return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';
    case 5:
      return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3';
  }
}

/**
 * Shared hook that persists explorer zoom level (1..5), keeps views in sync,
 * handles Ctrl/Meta + mouse wheel inside the given viewport ref, and exposes
 * a transient zoom HUD state.
 */
export function useExplorerZoom(
  containerRef: React.RefObject<HTMLElement | null>,
  enabled = true
) {
  const [zoomLevel, setZoomLevelState] = useState<ExplorerZoomLevel>(() =>
    readStoredExplorerZoom()
  );
  const [hudVisible, setHudVisible] = useState(false);
  const hudTimerRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);
  const lastStepAtRef = useRef(0);

  const flashHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = window.setTimeout(() => {
      setHudVisible(false);
      hudTimerRef.current = null;
    }, 1500);
  }, []);

  const setZoomLevel = useCallback(
    (next: ExplorerZoomLevel | ((prev: ExplorerZoomLevel) => ExplorerZoomLevel), showHud = false) => {
      setZoomLevelState((prev) => {
        const resolved = clampExplorerZoom(
          typeof next === 'function' ? next(prev) : next
        );
        if (resolved !== prev) {
          writeStoredExplorerZoom(resolved);
        }
        return resolved;
      });
      if (showHud) flashHud();
    },
    [flashHud]
  );

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<number>).detail;
      if (typeof detail === 'number') {
        setZoomLevelState(clampExplorerZoom(detail));
      } else {
        setZoomLevelState(readStoredExplorerZoom());
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === EXPLORER_ZOOM_STORAGE_KEY) {
        setZoomLevelState(readStoredExplorerZoom());
      }
    };
    window.addEventListener(EXPLORER_ZOOM_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EXPLORER_ZOOM_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      // Prevent browser page zoom when holding Ctrl + Scroll over the file area
      e.preventDefault();
      e.stopPropagation();

      if (e.deltaY === 0) return;

      const now = performance.now();
      // Reset accumulated delta if user paused or reversed direction
      if (
        now - lastStepAtRef.current > 450 ||
        (wheelAccumRef.current !== 0 &&
          Math.sign(wheelAccumRef.current) !== Math.sign(e.deltaY))
      ) {
        wheelAccumRef.current = 0;
      }

      wheelAccumRef.current += e.deltaY;

      // Mouse wheel notch is typically ~100px; trackpad pinch/scroll emits smaller deltas.
      // Threshold of 36px + 110ms cooldown makes both mouse wheels and trackpads feel crisp.
      const threshold = Math.abs(e.deltaY) >= 50 ? 30 : 48;
      if (Math.abs(wheelAccumRef.current) < threshold) {
        return;
      }
      if (now - lastStepAtRef.current < 110) {
        wheelAccumRef.current = 0;
        return;
      }

      const direction = wheelAccumRef.current < 0 ? 1 : -1; // scroll up = larger
      wheelAccumRef.current = 0;
      lastStepAtRef.current = now;

      setZoomLevel((prev) => clampExplorerZoom(prev + direction), true);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [containerRef, enabled, setZoomLevel]);

  return {
    zoomLevel,
    setZoomLevel,
    hudVisible,
    zoomLabel: EXPLORER_ZOOM_LABELS[zoomLevel],
  };
}
