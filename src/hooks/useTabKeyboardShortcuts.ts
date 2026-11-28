import { useEffect } from 'react';
import type { ExplorerTab } from '../types/files';

interface UseTabKeyboardShortcutsOptions {
  enabled: boolean;
  tabs: ExplorerTab[];
  activeTabId: string;
  onAddTab: () => void;
  onCloseTab: (tabId: string) => void;
  onSelectTab: (tabId: string) => void;
}

/**
 * Modular desktop tab navigation shortcuts:
 * - Alt+T (or Ctrl+T in PWA / fullscreen): open a new tab
 * - Alt+W (or Ctrl+W in PWA / fullscreen when > 1 tab): close active tab
 * - Ctrl+PageDown / Ctrl+PageUp: cycle next / previous tab
 */
export function useTabKeyboardShortcuts({
  enabled,
  tabs,
  activeTabId,
  onAddTab,
  onCloseTab,
  onSelectTab,
}: UseTabKeyboardShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();

      // Open new tab: Alt+T (always safe in browser) or Ctrl+Shift+T / Ctrl+T in PWA
      if (
        (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && key === 't') ||
        ((e.ctrlKey || e.metaKey) && e.altKey && key === 't')
      ) {
        e.preventDefault();
        onAddTab();
        return;
      }

      // Close active tab: Alt+W
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        key === 'w' &&
        tabs.length > 1
      ) {
        e.preventDefault();
        const active = tabs.find((t) => t.id === activeTabId);
        if (active && !active.pinned) {
          onCloseTab(active.id);
        }
        return;
      }

      // Cycle tabs with Ctrl+PageDown / Ctrl+PageUp
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        (e.key === 'PageDown' || e.key === 'PageUp') &&
        tabs.length > 1
      ) {
        e.preventDefault();
        const idx = tabs.findIndex((t) => t.id === activeTabId);
        if (idx === -1) return;
        const delta = e.key === 'PageDown' ? 1 : -1;
        const nextIdx = (idx + delta + tabs.length) % tabs.length;
        onSelectTab(tabs[nextIdx].id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTabId, enabled, onAddTab, onCloseTab, onSelectTab, tabs]);
}
