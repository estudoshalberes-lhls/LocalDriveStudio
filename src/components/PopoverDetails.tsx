import { useEffect, useRef, type DetailsHTMLAttributes, type ReactNode } from 'react';

/**
 * A <details> popover menu with the dismissal behaviour native <details>
 * does not provide (reported bug: menus stayed open forever):
 * - clicking/tapping outside closes it;
 * - Escape closes it and returns focus to the summary;
 * - opening one closes every other PopoverDetails on the page;
 * - choosing an action (button) or a select option inside closes it,
 *   unless the control opts out with data-keep-popover-open (nested menu
 *   triggers, sibling navigation, multi-toggle controls).
 */
export function PopoverDetails({
  children,
  ...props
}: DetailsHTMLAttributes<HTMLDetailsElement> & { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const close = () => {
      if (el.open) el.open = false;
    };

    const onToggle = () => {
      if (!el.open) return;
      document
        .querySelectorAll<HTMLDetailsElement>('details[data-ld-popover][open]')
        .forEach((other) => {
          if (other !== el) other.open = false;
        });
    };

    const onPointerDown = (e: PointerEvent) => {
      if (el.open && !el.contains(e.target as Node)) close();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && el.open) {
        close();
        el.querySelector<HTMLElement>(':scope > summary')?.focus();
      }
    };

    const onClick = (e: MouseEvent) => {
      if (!el.open) return;
      const target = e.target as HTMLElement;
      if (target.closest(':scope > summary')) return;
      const control = target.closest<HTMLElement>(
        'button, [role="menuitem"], [role="option"]'
      );
      if (!control || !el.contains(control)) return;
      if (
        control.hasAttribute('data-keep-popover-open') ||
        control.getAttribute('aria-haspopup') === 'menu' ||
        control.hasAttribute('aria-expanded')
      ) {
        return;
      }
      // Let the control's own onClick run first, then dismiss.
      window.setTimeout(close, 0);
    };

    const onChange = (e: Event) => {
      const target = e.target as HTMLElement;
      if (
        el.open &&
        target.tagName === 'SELECT' &&
        !target.hasAttribute('data-keep-popover-open')
      ) {
        window.setTimeout(close, 0);
      }
    };

    el.addEventListener('toggle', onToggle);
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('toggle', onToggle);
      el.removeEventListener('click', onClick);
      el.removeEventListener('change', onChange);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <details ref={ref} data-ld-popover="" {...props}>
      {children}
    </details>
  );
}
