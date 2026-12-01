import { useEffect } from 'react';
import type { ThemeMode } from '../types/files';

const THEME_META_COLORS: Record<ThemeMode, string> = {
  light: '#6994d6',
  dark: '#151b26',
  'black-blue': '#03050a',
};

/** Applies Tailwind v4 `.dark` / `.theme-black-blue` classes and the PWA theme-color. */
export function useThemeClasses(theme: ThemeMode) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark' || theme === 'black-blue');
    root.classList.toggle('theme-black-blue', theme === 'black-blue');
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEME_META_COLORS[theme]);
  }, [theme]);
}
