import { useEffect, useRef } from 'react';
import type { NormalizedCropRect } from '../utils/imageEnhancer';

export type CropAspectPresetId = 'free' | 'original' | '1:1' | '4:3' | '16:9' | '4:5' | 'a4';

export const CROP_ASPECT_PRESETS: Array<{
  id: CropAspectPresetId;
  label: string;
  /** Width / Height ratio, null means freeform, -1 means keep image's natural aspect */
  ratio: number | null;
}> = [
  { id: 'free', label: 'Livre', ratio: null },
  { id: 'original', label: 'Original', ratio: -1 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: 'a4', label: 'A4', ratio: 210 / 297 },
];

export function fitCropToAspect(
  aspectRatio: number,
  imageAspect: number
): NormalizedCropRect {
  // Normalized rect ratio in image coordinates: (w * imgW) / (h * imgH) = aspectRatio
  // => w / h = aspectRatio / imageAspect
  const normRatio = aspectRatio / Math.max(0.01, imageAspect);
  let w = 1;
  let h = 1;
  if (normRatio >= 1) {
    w = 1;
    h = 1 / normRatio;
  } else {
    h = 1;
    w = normRatio;
  }
  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    width: w,
    height: h,
  };
}

interface PhotoCropOverlayProps {
  crop: NormalizedCropRect;
  /** Width / Height of the oriented image frame */
  imageAspect: number;
  /** Target aspect ratio (W/H) if locked, or null for freeform */
  lockedAspect: number | null;
  onChange: (next: NormalizedCropRect) => void;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

const MIN_SIZE = 0.08;

export function PhotoCropOverlay({
  crop,
  imageAspect,
  lockedAspect,
  onChange,
}: PhotoCropOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: NormalizedCropRect;
    boxW: number;
    boxH: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = (e.clientX - drag.startX) / Math.max(1, drag.boxW);
      const dy = (e.clientY - drag.startY) / Math.max(1, drag.boxH);
      const s = drag.startCrop;
      let { x, y, width, height } = s;

      if (drag.handle === 'move') {
        x = Math.max(0, Math.min(1 - width, s.x + dx));
        y = Math.max(0, Math.min(1 - height, s.y + dy));
        onChange({ x, y, width, height });
        return;
      }

      let left = s.x;
      let right = s.x + s.width;
      let top = s.y;
      let bottom = s.y + s.height;

      if (drag.handle.includes('w')) {
        left = Math.max(0, Math.min(right - MIN_SIZE, s.x + dx));
      }
      if (drag.handle.includes('e')) {
        right = Math.min(1, Math.max(left + MIN_SIZE, s.x + s.width + dx));
      }
      if (drag.handle.includes('n')) {
        top = Math.max(0, Math.min(bottom - MIN_SIZE, s.y + dy));
      }
      if (drag.handle.includes('s')) {
        bottom = Math.min(1, Math.max(top + MIN_SIZE, s.y + s.height + dy));
      }

      width = right - left;
      height = bottom - top;

      if (lockedAspect && lockedAspect > 0) {
        const normRatio = lockedAspect / Math.max(0.01, imageAspect);
        if (drag.handle === 'n' || drag.handle === 's') {
          const targetW = height * normRatio;
          const cx = (left + right) / 2;
          left = Math.max(0, cx - targetW / 2);
          right = Math.min(1, left + targetW);
          width = right - left;
          height = width / normRatio;
          if (drag.handle === 'n') top = Math.max(0, bottom - height);
          else bottom = Math.min(1, top + height);
        } else {
          const targetH = width / normRatio;
          if (drag.handle.includes('n')) {
            top = bottom - targetH;
            if (top < 0) {
              top = 0;
              height = bottom - top;
              width = height * normRatio;
              if (drag.handle.includes('w')) left = right - width;
              else right = left + width;
            }
          } else {
            bottom = top + targetH;
            if (bottom > 1) {
              bottom = 1;
              height = bottom - top;
              width = height * normRatio;
              if (drag.handle.includes('w')) left = right - width;
              else right = left + width;
            }
          }
        }
        width = Math.max(MIN_SIZE, Math.min(1 - left, right - left));
        height = Math.max(MIN_SIZE, Math.min(1 - top, bottom - top));
      }

      onChange({
        x: Math.max(0, Math.min(1 - width, left)),
        y: Math.max(0, Math.min(1 - height, top)),
        width,
        height,
      });
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [imageAspect, lockedAspect, onChange]);

  const startDrag = (handle: DragHandle) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: crop,
      boxW: rect.width,
      boxH: rect.height,
    };
  };

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-20 select-none touch-none"
    >
      {/* Dimmed outer mask (4 bands around crop rect) */}
      <div
        className="absolute left-0 right-0 top-0 bg-black/60 pointer-events-none"
        style={{ height: `${crop.y * 100}%` }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-black/60 pointer-events-none"
        style={{ top: `${(crop.y + crop.height) * 100}%` }}
      />
      <div
        className="absolute left-0 bg-black/60 pointer-events-none"
        style={{
          top: `${crop.y * 100}%`,
          height: `${crop.height * 100}%`,
          width: `${crop.x * 100}%`,
        }}
      />
      <div
        className="absolute right-0 bg-black/60 pointer-events-none"
        style={{
          top: `${crop.y * 100}%`,
          height: `${crop.height * 100}%`,
          left: `${(crop.x + crop.width) * 100}%`,
        }}
      />

      {/* Active Crop Frame */}
      <div
        onPointerDown={startDrag('move')}
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.width * 100}%`,
          height: `${crop.height * 100}%`,
        }}
        className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] cursor-move"
      >
        {/* Rule-of-thirds grid */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
        </div>

        {/* Corner Handles */}
        <div
          onPointerDown={startDrag('nw')}
          className="absolute -left-2 -top-2 w-4 h-4 rounded-sm bg-white border border-slate-900 shadow cursor-nwse-resize"
        />
        <div
          onPointerDown={startDrag('ne')}
          className="absolute -right-2 -top-2 w-4 h-4 rounded-sm bg-white border border-slate-900 shadow cursor-nesw-resize"
        />
        <div
          onPointerDown={startDrag('sw')}
          className="absolute -left-2 -bottom-2 w-4 h-4 rounded-sm bg-white border border-slate-900 shadow cursor-nesw-resize"
        />
        <div
          onPointerDown={startDrag('se')}
          className="absolute -right-2 -bottom-2 w-4 h-4 rounded-sm bg-white border border-slate-900 shadow cursor-nwse-resize"
        />

        {/* Edge Handles */}
        <div
          onPointerDown={startDrag('n')}
          className="absolute left-1/2 -translate-x-1/2 -top-1.5 w-8 h-2.5 rounded-full bg-white/95 border border-slate-900 shadow cursor-ns-resize"
        />
        <div
          onPointerDown={startDrag('s')}
          className="absolute left-1/2 -translate-x-1/2 -bottom-1.5 w-8 h-2.5 rounded-full bg-white/95 border border-slate-900 shadow cursor-ns-resize"
        />
        <div
          onPointerDown={startDrag('w')}
          className="absolute top-1/2 -translate-y-1/2 -left-1.5 h-8 w-2.5 rounded-full bg-white/95 border border-slate-900 shadow cursor-ew-resize"
        />
        <div
          onPointerDown={startDrag('e')}
          className="absolute top-1/2 -translate-y-1/2 -right-1.5 h-8 w-2.5 rounded-full bg-white/95 border border-slate-900 shadow cursor-ew-resize"
        />
      </div>
    </div>
  );
}
