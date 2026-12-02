import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';

/**
 * Touch gestures for a play queue: drag a row by its handle to reorder, and
 * swipe a row to the left to remove it. Mouse keeps using native drag and
 * drop; these handlers only react to touch and pen pointers.
 */
export function useQueueTouchGestures({
  onReorder,
  onRemove,
}: {
  onReorder: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const [swipe, setSwipe] = useState<{ index: number; dx: number } | null>(null);
  const swipeStart = useRef<{ index: number; x: number; y: number; locked: 'x' | 'y' | null } | null>(null);
  const suppressClick = useRef(false);

  const SWIPE_REMOVE_PX = 96;

  const capture = (e: PointerEvent<HTMLElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer already released (or synthetic); the gesture still works.
    }
  };

  const handleProps = (index: number) => ({
    'data-queue-handle': true,
    style: { touchAction: 'none' } as CSSProperties,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      capture(e);
      setDrag({ from: index, over: index });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!drag) return;
      const row = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-queue-index]');
      if (row) {
        const over = Number(row.dataset.queueIndex);
        if (Number.isInteger(over) && over !== drag.over) setDrag({ ...drag, over });
        // Keep the list scrolling while dragging near its edges.
        const scroller = row.closest<HTMLElement>('[data-queue-scroll]');
        if (scroller) {
          const r = scroller.getBoundingClientRect();
          if (e.clientY < r.top + 36) scroller.scrollTop -= 12;
          else if (e.clientY > r.bottom - 36) scroller.scrollTop += 12;
        }
      }
    },
    onPointerUp: () => {
      if (drag && drag.from !== drag.over) onReorder(drag.from, drag.over);
      setDrag(null);
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 50);
    },
    onPointerCancel: () => setDrag(null),
  });

  const rowProps = (index: number) => {
    const dx = swipe?.index === index ? swipe.dx : 0;
    return {
      'data-queue-index': index,
      style: {
        touchAction: 'pan-y',
        transform: dx ? `translateX(${dx}px)` : undefined,
        transition: dx ? 'none' : 'transform 160ms ease',
        opacity: dx ? Math.max(0.35, 1 + dx / 220) : undefined,
      } as CSSProperties,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType !== 'touch' || drag) return;
        if ((e.target as HTMLElement).closest('[data-queue-handle]')) return;
        swipeStart.current = { index, x: e.clientX, y: e.clientY, locked: null };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const s = swipeStart.current;
        if (!s || s.index !== index) return;
        const mx = e.clientX - s.x;
        const my = e.clientY - s.y;
        if (!s.locked && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
          s.locked = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
          if (s.locked === 'x') capture(e);
        }
        if (s.locked === 'x') setSwipe({ index, dx: Math.min(0, mx) });
      },
      onPointerUp: () => {
        const s = swipeStart.current;
        swipeStart.current = null;
        if (s?.locked === 'x') {
          suppressClick.current = true;
          window.setTimeout(() => (suppressClick.current = false), 50);
          if (swipe && swipe.index === index && swipe.dx < -SWIPE_REMOVE_PX) onRemove(index);
        }
        setSwipe(null);
      },
      onPointerCancel: () => {
        swipeStart.current = null;
        setSwipe(null);
      },
    };
  };

  return {
    handleProps,
    rowProps,
    /** Index being dragged and where it would land (for the drop indicator). */
    touchDrag: drag,
    /** True right after a gesture, so the row's click does not also fire. */
    shouldSuppressClick: () => suppressClick.current,
  };
}
