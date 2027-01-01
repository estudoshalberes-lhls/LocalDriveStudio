import { useEffect } from 'react';
import type { ThemeMode } from '../types/files';
import { syncWindowBackground } from '../utils/appearancePrefs';

const THEME_META_COLORS: Record<ThemeMode, string> = {
  light: '#f6f8f8',
  dark: '#0e1318',
};

/**
 * Accepts any stored value; the former "black-blue" theme was folded into
 * "dark", so old preferences keep a dark interface.
 */
export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === 'dark' || value === 'black-blue' ? 'dark' : 'light';
}

/** Applies Tailwind v4 `.dark` class and the PWA theme-color. */
export function useThemeClasses(theme: ThemeMode) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.remove('theme-black-blue');
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEME_META_COLORS[theme]);
    syncWindowBackground();
  }, [theme]);
}
