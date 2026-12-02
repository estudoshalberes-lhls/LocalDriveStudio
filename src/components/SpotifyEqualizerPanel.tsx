import { useCallback, useMemo, useRef, useState } from 'react';
import { RotateCcw, ShieldCheck, Sliders } from 'lucide-react';
import type { AudioEqPresetId, AudioEqSettings } from '../types/files';
import { EQ_BANDS, EQ_PRESETS } from './PersistentMediaPlayer';

interface SpotifyEqualizerPanelProps {
  eq: AudioEqSettings;
  onSetEnabled: (enabled: boolean) => void;
  onSetPreset: (preset: Exclude<AudioEqPresetId, 'custom'>) => void;
  onSetBandGain: (bandIndex: number, gainDb: number) => void;
  onSetPreamp: (gainDb: number) => void;
  onSetLimiter: (enabled: boolean) => void;
  onReset: () => void;
}

const DB_MIN = -12;
const DB_MAX = 12;

function formatDb(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return rounded > 0 ? `+${text}` : text;
}

function buildSmoothCurvePath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

interface VerticalFaderProps {
  value: number;
  label: string;
  sublabel?: string;
  disabled: boolean;
  accent?: 'green' | 'blue';
  onChange: (val: number) => void;
  onResetSingle: () => void;
}

function VerticalFader({
  value,
  label,
  sublabel,
  disabled,
  accent = 'green',
  onChange,
  onResetSingle,
}: VerticalFaderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updateFromClientY = useCallback(
    (clientY: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = 1 - (clientY - rect.top) / Math.max(1, rect.height);
      const clampedRatio = Math.max(0, Math.min(1, ratio));
      const rawDb = DB_MIN + clampedRatio * (DB_MAX - DB_MIN);
      const snapped = Math.abs(rawDb) < 0.35 ? 0 : Math.round(rawDb * 2) / 2;
      onChange(snapped);
    },
    [onChange]
  );

  const normalized = (value - DB_MIN) / (DB_MAX - DB_MIN); // 0 bottom .. 1 top
  const thumbBottomPct = normalized * 100;
  const zeroPct = 50;
  const fillBottomPct = Math.min(zeroPct, thumbBottomPct);
  const fillHeightPct = Math.abs(thumbBottomPct - zeroPct);
  const fillColor =
    accent === 'blue'
      ? 'bg-blue-600 dark:bg-blue-500'
      : 'bg-emerald-600 dark:bg-[var(--ld-player-accent)]';
  const textAccent =
    accent === 'blue'
      ? 'text-blue-600 dark:text-blue-400'
      : 'text-emerald-600 dark:text-[var(--ld-player-accent)]';

  return (
    <div
      className={`flex flex-col items-center gap-1.5 select-none ${
        disabled ? 'opacity-45' : ''
      }`}
    >
      <span
        className={`text-[11px] font-mono tabular-nums font-semibold h-4 leading-4 ${
          value !== 0 && !disabled
            ? textAccent
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {formatDb(value)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={`Equalizador ${label}`}
        aria-valuemin={DB_MIN}
        aria-valuemax={DB_MAX}
        aria-valuenow={value}
        onDoubleClick={onResetSingle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(Math.min(DB_MAX, value + 0.5));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(Math.max(DB_MIN, value - 0.5));
          } else if (e.key === 'Home') {
            e.preventDefault();
            onChange(0);
          }
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientY(e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateFromClientY(e.clientY);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        title={`${label}: ${formatDb(value)} dB (clique duplo para zerar)`}
        className="relative w-7 h-28 flex items-center justify-center cursor-ns-resize group/fader touch-none"
      >
        {/* Center zero tick */}
        <span className="absolute left-1 right-1 top-1/2 -translate-y-1/2 h-px bg-slate-300 dark:bg-white/15 pointer-events-none" />

        {/* Track groove */}
        <div className="relative w-1.5 h-full rounded-full bg-slate-200 dark:bg-white/15 overflow-visible">
          {/* Center-origin active fill */}
          <div
            className={`absolute left-0 right-0 rounded-full transition-colors ${
              disabled ? 'bg-slate-400 dark:bg-white/30' : fillColor
            }`}
            style={{
              bottom: `${fillBottomPct}%`,
              height: `${Math.max(fillHeightPct, 0)}%`,
            }}
          />
          {/* Thumb */}
          <div
            className={`absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.3)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.75)] border border-slate-300 dark:border-black/25 transition-transform group-hover/fader:scale-115 pointer-events-none ${
              disabled ? 'opacity-65' : ''
            }`}
            style={{ bottom: `${thumbBottomPct}%` }}
          />
        </div>
      </div>

      <div className="text-center leading-tight">
        <span className="block font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
          {label}
        </span>
        {sublabel && (
          <span className="block text-[11px] text-slate-400 dark:text-slate-500">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
}

export function SpotifyEqualizerPanel({
  eq,
  onSetEnabled,
  onSetPreset,
  onSetBandGain,
  onSetPreamp,
  onSetLimiter,
  onReset,
}: SpotifyEqualizerPanelProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draggingNode, setDraggingNode] = useState<number | null>(null);

  const bands = useMemo(
    () => Array.from({ length: EQ_BANDS.length }, (_, i) => eq.bands[i] ?? 0),
    [eq.bands]
  );
  const preamp = eq.preamp ?? 0;
  const limiterOn = eq.limiter !== false;

  // SVG interactive curve dimensions
  const svgW = 600;
  const svgH = 112;
  const padX = 24;
  const padY = 14;
  const usableW = svgW - padX * 2;
  const usableH = svgH - padY * 2;

  const points = useMemo(() => {
    return bands.map((db, idx) => {
      const x = padX + (idx / Math.max(1, bands.length - 1)) * usableW;
      const ratio = (DB_MAX - db) / (DB_MAX - DB_MIN);
      const y = padY + ratio * usableH;
      return { x, y, db };
    });
  }, [bands, usableH, usableW]);

  const curvePath = useMemo(() => buildSmoothCurvePath(points), [points]);
  const areaPath = useMemo(() => {
    if (points.length === 0) return '';
    const first = points[0];
    const last = points[points.length - 1];
    return `${curvePath} L ${last.x.toFixed(2)} ${(svgH - padY).toFixed(2)} L ${first.x.toFixed(2)} ${(svgH - padY).toFixed(2)} Z`;
  }, [curvePath, points]);

  const updateBandFromSvgPointer = useCallback(
    (clientX: number, clientY: number, lockedBandIdx: number | null) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * svgW;
      const relY = ((clientY - rect.top) / Math.max(1, rect.height)) * svgH;

      const idx =
        lockedBandIdx !== null
          ? lockedBandIdx
          : Math.max(
              0,
              Math.min(
                EQ_BANDS.length - 1,
                Math.round(((relX - padX) / usableW) * (EQ_BANDS.length - 1))
              )
            );
      const ratio = 1 - (relY - padY) / usableH;
      const clamped = Math.max(0, Math.min(1, ratio));
      const rawDb = DB_MIN + clamped * (DB_MAX - DB_MIN);
      const snapped = Math.abs(rawDb) < 0.35 ? 0 : Math.round(rawDb * 2) / 2;
      onSetBandGain(idx, snapped);
    },
    [onSetBandGain, usableH, usableW]
  );

  const presetKeys = Object.keys(EQ_PRESETS) as Exclude<
    AudioEqPresetId,
    'custom'
  >[];

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-md dark:shadow-xl">
      {/* Header: Power Switch + Limiter + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={eq.enabled}
            onClick={() => onSetEnabled(!eq.enabled)}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0 ${
              eq.enabled
                ? 'bg-[var(--ld-player-accent)]'
                : 'bg-slate-300 dark:bg-slate-700'
            }`}
            title={eq.enabled ? 'Desativar equalizador' : 'Ativar equalizador'}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                eq.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sliders className="w-3.5 h-3.5 text-emerald-600 dark:text-[var(--ld-player-accent)]" />
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                Equalizador gráfico · 10 bandas
              </span>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {eq.enabled
                  ? eq.preset === 'custom'
                    ? 'Personalizado'
                    : EQ_PRESETS[eq.preset].label
                  : 'Desativado'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSetLimiter(!limiterOn)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors whitespace-nowrap ${
              limiterOn && eq.enabled
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-[var(--ld-player-accent)]'
                : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="Suaviza picos para evitar distorção ao aumentar graves ou pré-amp"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Anti-distorção</span>
          </button>

          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            title="Zerar todas as bandas e pré-amp para 0 dB"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Zerar</span>
          </button>
        </div>
      </div>

      {/* Curated Presets Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {presetKeys.map((presetKey) => {
          const isSelected = eq.preset === presetKey && eq.enabled;
          return (
            <button
              key={presetKey}
              type="button"
              onClick={() => onSetPreset(presetKey)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap ${
                isSelected
                  ? 'bg-[var(--ld-player-accent)] text-slate-950 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {EQ_PRESETS[presetKey].label}
            </button>
          );
        })}
      </div>

      {/* Interactive Smooth Frequency Curve */}
      <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-2 relative overflow-hidden">
        <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-mono text-slate-400 dark:text-slate-500">
          <span>+12 dB</span>
          <span className="text-slate-500 dark:text-slate-400">
            Arraste os pontos na curva ou nos controles abaixo · Clique duplo zera
          </span>
          <span>0 dB</span>
        </div>

        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className={`w-full h-24 sm:h-28 select-none touch-none cursor-crosshair text-slate-400 dark:text-slate-600 ${
            !eq.enabled ? 'opacity-45' : ''
          }`}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            const rect = e.currentTarget.getBoundingClientRect();
            const relX =
              ((e.clientX - rect.left) / Math.max(1, rect.width)) * svgW;
            const nearestIdx = Math.max(
              0,
              Math.min(
                EQ_BANDS.length - 1,
                Math.round(((relX - padX) / usableW) * (EQ_BANDS.length - 1))
              )
            );
            setDraggingNode(nearestIdx);
            updateBandFromSvgPointer(e.clientX, e.clientY, nearestIdx);
          }}
          onPointerMove={(e) => {
            if (draggingNode === null) return;
            updateBandFromSvgPointer(e.clientX, e.clientY, draggingNode);
          }}
          onPointerUp={(e) => {
            setDraggingNode(null);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerCancel={() => setDraggingNode(null)}
          role="img"
          aria-label="Curva interativa do equalizador de 10 bandas"
        >
          <defs>
            <linearGradient id="spotifyEqAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ld-player-accent)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--ld-player-accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal reference lines (+6, 0, -6 dB) */}
          {[0.25, 0.5, 0.75].map((frac, i) => {
            const y = padY + frac * usableH;
            return (
              <line
                key={i}
                x1={padX}
                y1={y}
                x2={svgW - padX}
                y2={y}
                stroke="currentColor"
                strokeOpacity={frac === 0.5 ? 0.55 : 0.22}
                strokeDasharray={frac === 0.5 ? '4 4' : undefined}
                strokeWidth={1}
              />
            );
          })}

          {/* Vertical frequency guides */}
          {points.map((pt, idx) => (
            <line
              key={`v-${idx}`}
              x1={pt.x}
              y1={padY}
              x2={pt.x}
              y2={svgH - padY}
              stroke="currentColor"
              strokeOpacity={0.18}
              strokeWidth={1}
            />
          ))}

          {/* Filled curve area */}
          <path d={areaPath} fill="url(#spotifyEqAreaGrad)" />

          {/* Smooth response stroke */}
          <path
            d={curvePath}
            fill="none"
            stroke={eq.enabled ? 'var(--ld-player-accent)' : '#737373'}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Interactive band control nodes */}
          {points.map((pt, idx) => {
            const active = draggingNode === idx;
            return (
              <g
                key={`node-${idx}`}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onSetBandGain(idx, 0);
                }}
              >
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={active ? 8 : 6}
                  fill="var(--ld-player-accent)"
                  opacity={active ? 0.35 : 0.16}
                />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={active ? 4.8 : 3.8}
                  fill="#ffffff"
                  stroke={eq.enabled ? 'var(--ld-player-accent)' : '#737373'}
                  strokeWidth={2}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Pre-Amp + 10 Vertical ISO Faders */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[540px] flex items-end justify-between gap-2 px-1">
          {/* Pre-Amp Stage */}
          <div className="pr-3 mr-1 border-r border-slate-200 dark:border-slate-800 shrink-0">
            <VerticalFader
              value={preamp}
              label="Pré"
              sublabel="Ganho"
              disabled={!eq.enabled}
              accent="blue"
              onChange={onSetPreamp}
              onResetSingle={() => onSetPreamp(0)}
            />
          </div>

          {/* 10 Frequency Bands */}
          <div className="flex-1 grid grid-cols-10 gap-1">
            {EQ_BANDS.map((band, idx) => (
              <VerticalFader
                key={band.freq}
                value={bands[idx] ?? 0}
                label={band.label}
                sublabel={
                  idx === 0
                    ? 'Sub'
                    : idx === 2
                      ? 'Graves'
                      : idx === 5
                        ? 'Médios'
                        : idx === 9
                          ? 'Agudos'
                          : undefined
                }
                disabled={!eq.enabled}
                onChange={(val) => onSetBandGain(idx, val)}
                onResetSingle={() => onSetBandGain(idx, 0)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
