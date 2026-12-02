import { useRef, type PointerEvent } from 'react';

export interface VideoGestureHandlers {
  /** Double tap on the left/right third. */
  onSeek: (deltaSec: number) => void;
  /** Double tap in the middle. */
  onTogglePlay: () => void;
  /** Vertical drag on the right half; delta is a fraction of full scale (−1..1). */
  onVolumeDelta: (delta: number) => void;
  /** Vertical drag on the left half. */
  onBrightnessDelta: (delta: number) => void;
  /** Pinch; absolute zoom factor relative to the start of the pinch. */
  onPinch: (factor: number, phase: 'start' | 'move' | 'end') => void;
  /** Single tap (shows the controls). */
  onTap: () => void;
}

/**
 * Touch gestures for the video stage, like phone video players:
 * double tap left/right = −10/+10 s, vertical swipe right = volume,
 * vertical swipe left = brightness, pinch = zoom. Mouse input is untouched.
 */
export function useVideoTouchGestures(h: VideoGestureHandlers) {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; lastY: number; side: 'left' | 'right'; mode: 'none' | 'v' | 'h'; height: number } | null>(null);
  const pinch = useRef<{ dist: number } | null>(null);
  const lastTap = useRef<{ t: number; zone: number } | null>(null);
  const tapTimer = useRef<number | null>(null);
  const moved = useRef(false);

  const zoneOf = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    return x < 0.33 ? 0 : x > 0.67 ? 2 : 1;
  };
  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) {
        drag.current = null;
        pinch.current = { dist: distance() };
        h.onPinch(1, 'start');
        return;
      }
      const r = e.currentTarget.getBoundingClientRect();
      moved.current = false;
      drag.current = {
        x: e.clientX,
        y: e.clientY,
        lastY: e.clientY,
        side: e.clientX - r.left < r.width / 2 ? 'left' : 'right',
        mode: 'none',
        height: r.height,
      };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch' || !pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && pointers.current.size === 2) {
        moved.current = true;
        h.onPinch(distance() / Math.max(1, pinch.current.dist), 'move');
        return;
      }
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (d.mode === 'none' && (Math.abs(dx) > 12 || Math.abs(dy) > 12)) {
        d.mode = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h';
        moved.current = true;
      }
      if (d.mode === 'v') {
        const delta = (d.lastY - e.clientY) / Math.max(120, d.height * 0.8);
        d.lastY = e.clientY;
        if (d.side === 'right') h.onVolumeDelta(delta);
        else h.onBrightnessDelta(delta);
      }
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') return;
      pointers.current.delete(e.pointerId);
      if (pinch.current) {
        if (pointers.current.size < 2) {
          pinch.current = null;
          h.onPinch(1, 'end');
        }
        return;
      }
      const wasDrag = moved.current;
      drag.current = null;
      if (wasDrag) return;
      const zone = zoneOf(e);
      const now = performance.now();
      const prev = lastTap.current;
      if (prev && now - prev.t < 300 && prev.zone === zone) {
        lastTap.current = null;
        if (tapTimer.current) window.clearTimeout(tapTimer.current);
        if (zone === 0) h.onSeek(-10);
        else if (zone === 2) h.onSeek(10);
        else h.onTogglePlay();
        return;
      }
      lastTap.current = { t: now, zone };
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      tapTimer.current = window.setTimeout(() => h.onTap(), 300);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      pointers.current.delete(e.pointerId);
      drag.current = null;
      if (pinch.current && pointers.current.size < 2) {
        pinch.current = null;
        h.onPinch(1, 'end');
      }
    },
  };
}
