import { useEffect } from 'react';

const RIPPLE_SELECTOR = [
  'button:not(:disabled)',
  '[role="menuitem"]:not([aria-disabled="true"])',
  '[role="menuitemradio"]:not([aria-disabled="true"])',
  '[role="menuitemcheckbox"]:not([aria-disabled="true"])',
  '[role="treeitem"]',
  '[data-entry-path]',
  '.ld-ripple',
].join(',');

const SKIP_SELECTOR = [
  '[data-no-ripple]',
  'input',
  'textarea',
  'select',
  'canvas',
  '.ProseMirror',
].join(',');

/**
 * Installs a lightweight, layout-safe tactile click ripple across interactive
 * UI controls using a transient GPU-composited overlay clipped to the target's
 * exact bounding box and border-radius. Never mutates React-managed DOM nodes.
 */
export function useClickRipple(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || reducedMotionQuery.matches) return;
      const rawTarget = e.target as HTMLElement | null;
      if (!rawTarget || rawTarget.closest(SKIP_SELECTOR)) return;

      const host = rawTarget.closest<HTMLElement>(RIPPLE_SELECTOR);
      if (!host) return;
      if (host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') {
        return;
      }

      const rect = host.getBoundingClientRect();
      // Skip tiny micro-buttons (like 16px checkboxes or close x icons) and giant full-screen wrappers
      if (rect.width < 26 || rect.height < 22 || rect.width > window.innerWidth * 0.92) {
        return;
      }

      const style = window.getComputedStyle(host);
      const isPrimary =
        host.classList.contains('ld-btn-primary') ||
        host.classList.contains('bg-blue-600');

      const overlay = document.createElement('span');
      overlay.className = 'ld-ripple-layer';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.left = `${rect.left}px`;
      overlay.style.top = `${rect.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
      overlay.style.borderRadius = style.borderRadius || '8px';

      const maxDim = Math.max(rect.width, rect.height);
      const diameter = Math.min(Math.max(maxDim * 1.35, 64), 340);
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      const wave = document.createElement('span');
      wave.className = isPrimary
        ? 'ld-ripple-wave ld-ripple-wave-light'
        : 'ld-ripple-wave';
      wave.style.width = `${diameter}px`;
      wave.style.height = `${diameter}px`;
      wave.style.left = `${localX - diameter / 2}px`;
      wave.style.top = `${localY - diameter / 2}px`;

      overlay.appendChild(wave);
      document.body.appendChild(overlay);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        overlay.remove();
      };

      wave.addEventListener('animationend', cleanup, { once: true });
      window.setTimeout(cleanup, 480);
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, []);
}
