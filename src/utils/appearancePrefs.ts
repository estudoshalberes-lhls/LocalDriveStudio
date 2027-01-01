export type AccentPreset = 'cobalt' | 'ember' | 'graphite' | 'emerald' | 'violet' | 'amber';
export type SurfaceStyle = 'glass' | 'solid' | 'oled';

export interface AppearancePrefs {
  accent: AccentPreset;
  surface: SurfaceStyle;
}

export interface AccentPresetOption {
  id: AccentPreset;
  label: string;
  swatchLight: string;
  swatchDark: string;
}

export const ACCENT_PRESET_OPTIONS: AccentPresetOption[] = [
  {
    id: 'cobalt',
    label: 'Cobalto',
    swatchLight: '#2f5bd3',
    swatchDark: '#6f8fe6',
  },
  {
    id: 'ember',
    label: 'Rusty Ember',
    swatchLight: '#d9532f',
    swatchDark: '#f97316',
  },
  {
    id: 'graphite',
    label: 'Grafite',
    swatchLight: '#334155',
    swatchDark: '#94a3b8',
  },
  {
    id: 'emerald',
    label: 'Esmeralda',
    swatchLight: '#0f8a5f',
    swatchDark: '#34d399',
  },
  {
    id: 'violet',
    label: 'Violeta',
    swatchLight: '#6344d4',
    swatchDark: '#a78bfa',
  },
  {
    id: 'amber',
    label: 'Âmbar',
    swatchLight: '#c26d12',
    swatchDark: '#f59e0b',
  },
];

const STORAGE_KEY = 'localdrive_appearance_prefs_v1';

const VALID_ACCENTS = new Set<AccentPreset>([
  'cobalt',
  'ember',
  'graphite',
  'emerald',
  'violet',
  'amber',
]);

const VALID_SURFACES = new Set<SurfaceStyle>(['glass', 'solid', 'oled']);

export const DEFAULT_APPEARANCE_PREFS: AppearancePrefs = {
  accent: 'cobalt',
  surface: 'glass',
};

export function loadAppearancePrefs(): AppearancePrefs {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE_PREFS;
    const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
    const accent =
      parsed.accent && VALID_ACCENTS.has(parsed.accent)
        ? parsed.accent
        : DEFAULT_APPEARANCE_PREFS.accent;
    const surface =
      parsed.surface && VALID_SURFACES.has(parsed.surface)
        ? parsed.surface
        : DEFAULT_APPEARANCE_PREFS.surface;
    return { accent, surface };
  } catch {
    return DEFAULT_APPEARANCE_PREFS;
  }
}

export function saveAppearancePrefs(prefs: AppearancePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota or private mode failures
  }
}

export function applyAppearancePrefs(prefs: AppearancePrefs): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-accent', prefs.accent);
  root.setAttribute('data-surface', prefs.surface);
  syncWindowBackground();
}

/** Background of the frame around the app, for the current theme/surface. */
export function windowBackgroundColor(): string {
  if (typeof document === 'undefined') return '#e8eaef';
  const root = document.documentElement;
  const dark = root.classList.contains('dark');
  if (!dark) return '#e8eaef';
  return root.getAttribute('data-surface') === 'oled' ? '#000000' : '#0b111e';
}

/**
 * Tells the installed program's window to paint its frame the same color as
 * the page, in both directions (dark->light and light->dark) and for every
 * surface. Without this the Electron window kept its fixed background and
 * showed a black (or light) border around the app after a theme switch.
 */
export function syncWindowBackground(): void {
  if (typeof window === 'undefined') return;
  const color = windowBackgroundColor();
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', color);
  const desktop = (
    window as unknown as {
      localDriveDesktop?: { desktop?: { setWindowBackground?: (c: string) => void } };
    }
  ).localDriveDesktop?.desktop;
  try {
    desktop?.setWindowBackground?.(color);
  } catch {
    // Web version: html/body already follow the theme via CSS.
  }
}
