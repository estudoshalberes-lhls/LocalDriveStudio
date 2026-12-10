import { useEffect, useRef } from 'react';

export type VisualizerStyle = 'bars' | 'wave' | 'off';

const VIS_STORAGE_KEY = 'ld-music-visualizer-style';

export function loadVisualizerStyle(): VisualizerStyle {
  try {
    const v = localStorage.getItem(VIS_STORAGE_KEY);
    if (v === 'bars' || v === 'wave' || v === 'off') return v;
  } catch {
    // ignore storage errors
  }
  return 'bars';
}

export function saveVisualizerStyle(style: VisualizerStyle) {
  try {
    localStorage.setItem(VIS_STORAGE_KEY, style);
  } catch {
    // ignore
  }
}

export interface AudioVisualizerCanvasProps {
  isPlaying: boolean;
  styleMode: VisualizerStyle;
  accentRgb: [number, number, number];
  getFrequencyBins?: () => Uint8Array | null;
  getTimeDomainBins?: () => Uint8Array | null;
  className?: string;
  height?: number;
}

/**
 * High-DPI real-time audio spectrum / smooth wave visualizer driven by a Web Audio
 * AnalyserNode. Falls back cleanly to a calm resting line when paused or when
 * prefers-reduced-motion is active.
 */
export function AudioVisualizerCanvas({
  isPlaying,
  styleMode,
  accentRgb,
  getFrequencyBins,
  getTimeDomainBins,
  className = 'w-full',
  height = 56,
}: AudioVisualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedRef = useRef<Float32Array>(new Float32Array(40));
  const peaksRef = useRef<Float32Array>(new Float32Array(40));
  const phaseRef = useRef<number>(0);

  const propsRef = useRef({
    isPlaying,
    styleMode,
    accentRgb,
    getFrequencyBins,
    getTimeDomainBins,
  });
  propsRef.current = {
    isPlaying,
    styleMode,
    accentRgb,
    getFrequencyBins,
    getTimeDomainBins,
  };

  useEffect(() => {
    if (styleMode === 'off') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;

    const draw = () => {
      const {
        isPlaying: playing,
        styleMode: mode,
        accentRgb: [r, g, b],
        getFrequencyBins: readFreq,
        getTimeDomainBins: readWave,
      } = propsRef.current;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(120, canvas.clientWidth || 320);
      const cssH = Math.max(32, canvas.clientHeight || height);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      phaseRef.current += playing ? 0.055 : 0.01;
      const smooth = smoothedRef.current;
      const peaks = peaksRef.current;

      if (mode === 'bars') {
        const barCount = smooth.length;
        const bins = playing ? readFreq?.() ?? null : null;
        let hasSignal = false;
        if (bins && bins.length > 0) {
          for (let i = 0; i < bins.length; i += 1) {
            if (bins[i] > 2) {
              hasSignal = true;
              break;
            }
          }
        }

        const gap = Math.max(2, Math.min(4, cssW / (barCount * 3.5)));
        const barW = Math.max(2, (cssW - gap * (barCount - 1)) / barCount);

        const grad = ctx.createLinearGradient(0, cssH, 0, 2);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.42)`);
        grad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, 0.92)`);
        grad.addColorStop(1, `rgba(255, 255, 255, 0.95)`);

        for (let i = 0; i < barCount; i += 1) {
          let target = 0.05;
          if (playing && !reducedMotion) {
            if (hasSignal && bins) {
              // Logarithmic-ish mapping so bass and vocal mids look rich & musical
              const startIdx = Math.floor(Math.pow(i / barCount, 1.45) * (bins.length * 0.72));
              const endIdx = Math.max(
                startIdx + 1,
                Math.floor(Math.pow((i + 1) / barCount, 1.45) * (bins.length * 0.72))
              );
              let sum = 0;
              let count = 0;
              for (let j = startIdx; j < Math.min(bins.length, endIdx); j += 1) {
                sum += bins[j];
                count += 1;
              }
              target = Math.min(1, Math.max(0.06, (count > 0 ? sum / count : 0) / 235));
            } else {
              // Gentle organic motion if AudioContext hasn't unlocked yet
              const p = phaseRef.current;
              target =
                0.18 +
                0.28 * Math.abs(Math.sin(p * 1.3 + i * 0.34)) *
                  (0.65 + 0.35 * Math.cos(p * 0.7 - i * 0.18));
            }
          }

          smooth[i] += (target - smooth[i]) * (target > smooth[i] ? 0.36 : 0.14);
          peaks[i] = Math.max(smooth[i], peaks[i] - 0.012);

          const h = Math.max(3, smooth[i] * (cssH - 6));
          const x = i * (barW + gap);
          const y = cssH - h;
          const radius = Math.min(barW / 2, 3);

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(x, y, barW, h, [radius, radius, 1, 1]);
          ctx.fill();

          // Subtle floating peak cap
          if (peaks[i] > 0.12) {
            const py = Math.max(1, cssH - peaks[i] * (cssH - 6) - 2);
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.85, peaks[i])})`;
            ctx.fillRect(x, py, barW, 1.5);
          }
        }
      } else if (mode === 'wave') {
        const wave = playing ? readWave?.() ?? null : null;
        let hasWave = false;
        if (wave && wave.length > 0) {
          for (let i = 0; i < wave.length; i += 4) {
            if (Math.abs(wave[i] - 128) > 2) {
              hasWave = true;
              break;
            }
          }
        }

        const samples = 64;
        const midY = cssH / 2;

        // Soft ambient glow fill beneath waveform
        const fillGrad = ctx.createLinearGradient(0, 0, cssW, 0);
        fillGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.08)`);
        fillGrad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, 0.32)`);
        fillGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.08)`);

        const strokeGrad = ctx.createLinearGradient(0, 0, cssW, 0);
        strokeGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.45)`);
        strokeGrad.addColorStop(0.5, `rgba(255, 255, 255, 0.95)`);
        strokeGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.45)`);

        const points: Array<[number, number]> = [];
        for (let i = 0; i <= samples; i += 1) {
          const t = i / samples;
          const envelope = Math.sin(t * Math.PI); // Taper cleanly at edges
          let amp = 0;
          if (playing && !reducedMotion) {
            if (hasWave && wave) {
              const idx = Math.min(wave.length - 1, Math.floor(t * (wave.length - 1)));
              amp = ((wave[idx] - 128) / 128) * (cssH * 0.44) * (0.45 + 0.55 * envelope);
            } else {
              const p = phaseRef.current;
              amp =
                (Math.sin(t * 14 + p * 2.1) * 0.6 + Math.cos(t * 23 - p * 1.4) * 0.4) *
                (cssH * 0.24) *
                envelope;
            }
          }
          points.push([t * cssW, midY + amp]);
        }

        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length - 1; i += 1) {
          const xc = (points[i][0] + points[i + 1][0]) / 2;
          const yc = (points[i][1] + points[i + 1][1]) / 2;
          ctx.quadraticCurveTo(points[i][0], points[i][1], xc, yc);
        }
        const last = points[points.length - 1];
        ctx.lineTo(last[0], last[1]);

        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.lineTo(cssW, cssH);
        ctx.lineTo(0, cssH);
        ctx.closePath();
        ctx.fillStyle = fillGrad;
        ctx.fill();
      }

      ctx.restore();
      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [styleMode, height, isPlaying, accentRgb]);

  if (styleMode === 'off') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block select-none pointer-events-none ${className}`}
      style={{ height }}
    />
  );
}
