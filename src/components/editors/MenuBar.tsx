import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';

export interface MenuBarItem {
  label: string;
  onSelect: () => void;
  shortcut?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Shows a check mark and uses menuitemcheckbox semantics. */
  checked?: boolean;
}

export type MenuBarEntry = MenuBarItem | 'separator';

export interface MenuBarMenu {
  label: string;
  items: MenuBarEntry[];
}

interface MenuBarProps {
  menus: MenuBarMenu[];
  ariaLabel: string;
  /** Extra controls rendered at the end of the bar (e.g. a mobile toggle). */
  trailing?: ReactNode;
}

/**
 * Document-style menu bar (Arquivo, Editar, Ver, ...) following the WAI-ARIA
 * menubar pattern: Left/Right between menus, Down/Enter opens, Up/Down move
 * inside, Enter runs, Escape closes and returns focus to the menu button.
 */
export function MenuBar({ menus, ariaLabel, trailing }: MenuBarProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [activeItem, setActiveItem] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const enabledIndexes = (menuIdx: number) =>
    menus[menuIdx].items
      .map((it, i) => (it !== 'separator' && !it.disabled ? i : -1))
      .filter((i) => i >= 0);

  useEffect(() => {
    if (openIdx === null) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpenIdx(null);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [openIdx]);

  useEffect(() => {
    if (openIdx === null) return;
    requestAnimationFrame(() => itemRefs.current[activeItem]?.focus());
  }, [openIdx, activeItem]);

  const open = (idx: number, focusLast = false) => {
    const enabled = enabledIndexes(idx);
    setActiveItem(focusLast ? enabled[enabled.length - 1] ?? 0 : enabled[0] ?? 0);
    setOpenIdx(idx);
  };

  const close = (returnFocus = true) => {
    const idx = openIdx;
    setOpenIdx(null);
    if (returnFocus && idx !== null) buttonRefs.current[idx]?.focus();
  };

  const onBarKey = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const n = menus.length;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + n) % n;
      if (openIdx !== null) open(next);
      else buttonRefs.current[next]?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open(idx);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      open(idx, true);
    }
  };

  const onItemKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (openIdx === null) return;
    const enabled = enabledIndexes(openIdx);
    const pos = enabled.indexOf(activeItem);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveItem(enabled[(pos + 1) % enabled.length]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveItem(enabled[(pos - 1 + enabled.length) % enabled.length]);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveItem(enabled[0]);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveItem(enabled[enabled.length - 1]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const n = menus.length;
      open((openIdx + (e.key === 'ArrowRight' ? 1 : -1) + n) % n);
    } else if (e.key === 'Tab') {
      setOpenIdx(null);
    }
  };

  return (
    <div ref={rootRef} className="flex items-center gap-0.5 min-w-0">
      <div role="menubar" aria-label={ariaLabel} className="flex items-center gap-0.5 min-w-0 overflow-x-auto no-scrollbar">
        {menus.map((menu, idx) => (
          <button
            key={menu.label}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={openIdx === idx}
            tabIndex={idx === 0 ? 0 : -1}
            onClick={() => (openIdx === idx ? close(false) : open(idx))}
            onMouseEnter={() => openIdx !== null && openIdx !== idx && open(idx)}
            onKeyDown={(e) => onBarKey(e, idx)}
            className={`shrink-0 px-2 py-1 rounded-md text-[13px] text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 ${
              openIdx === idx ? 'bg-slate-200/80 dark:bg-slate-800' : ''
            }`}
          >
            {menu.label}
          </button>
        ))}
      </div>
      {trailing}

      {openIdx !== null && (
        <MenuPopup
          anchor={buttonRefs.current[openIdx]}
          label={menus[openIdx].label}
          items={menus[openIdx].items}
          activeItem={activeItem}
          setActiveItem={setActiveItem}
          itemRefs={itemRefs}
          onItemKey={onItemKey}
          onRun={(item) => {
            close();
            item.onSelect();
          }}
        />
      )}
    </div>
  );
}

function MenuPopup({
  anchor,
  label,
  items,
  activeItem,
  setActiveItem,
  itemRefs,
  onItemKey,
  onRun,
}: {
  anchor: HTMLButtonElement | null;
  label: string;
  items: MenuBarEntry[];
  activeItem: number;
  setActiveItem: (i: number) => void;
  itemRefs: React.MutableRefObject<(HTMLButtonElement | null)[]>;
  onItemKey: (e: KeyboardEvent<HTMLButtonElement>) => void;
  onRun: (item: MenuBarItem) => void;
}) {
  // Fixed positioning so the popup is never clipped by scrolling toolbars.
  const rect = anchor?.getBoundingClientRect();
  const left = rect ? Math.max(8, Math.min(rect.left, window.innerWidth - 288)) : 8;
  const top = rect ? rect.bottom + 4 : 48;
  return (
    <div
      role="menu"
      aria-label={label}
      style={{ left, top, maxHeight: `calc(100vh - ${top + 12}px)` }}
      className="fixed z-[80] w-72 overflow-y-auto py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl"
    >
      {items.map((item, i) =>
        item === 'separator' ? (
          <div key={`sep-${i}`} role="separator" className="my-1 border-t border-slate-100 dark:border-slate-800" />
        ) : (
          <button
            key={item.label}
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked === undefined ? undefined : item.checked}
            aria-disabled={item.disabled || undefined}
            tabIndex={i === activeItem ? 0 : -1}
            onMouseMove={() => !item.disabled && i !== activeItem && setActiveItem(i)}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !item.disabled) {
                e.preventDefault();
                onRun(item);
                return;
              }
              onItemKey(e);
            }}
            onClick={() => !item.disabled && onRun(item)}
            className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left text-[13px] ${
              item.disabled
                ? 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-slate-100 dark:focus:bg-slate-800'
            }`}
          >
            <span className="w-4 h-4 shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400">
              {item.checked ? <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" /> : item.icon}
            </span>
            <span className="flex-1 truncate">{item.label}</span>
            {item.shortcut && <kbd className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{item.shortcut}</kbd>}
          </button>
        )
      )}
    </div>
  );
}
