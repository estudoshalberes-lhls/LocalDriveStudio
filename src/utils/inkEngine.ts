import type {
  KeepDrawingPage,
  KeepDrawingPaperPattern,
  KeepDrawingPoint,
  KeepDrawingStroke,
} from '../types/files';

export type InkStabilizerLevel = 'low' | 'medium' | 'high';

export interface StabilizerState {
  lastRawX: number;
  lastRawY: number;
  smoothX: number;
  smoothY: number;
  smoothP: number;
  lastTime: number;
  velocity: number;
  initialized: boolean;
}

const STABILIZER_CONFIG: Record<
  InkStabilizerLevel,
  {
    /** Minimum smoothing alpha when moving slowly (lower = smoother, less jitter) */
    minAlpha: number;
    /** Maximum smoothing alpha when moving quickly (higher = lower latency) */
    maxAlpha: number;
    /** Minimum Euclidean distance in canvas units before emitting a new point */
    minDist: number;
    /** Number of post-stroke Chaikin/Laplacian refinement passes */
    polishPasses: number;
  }
> = {
  low: {
    minAlpha: 0.48,
    maxAlpha: 0.88,
    minDist: 1.1,
    polishPasses: 1,
  },
  medium: {
    minAlpha: 0.28,
    maxAlpha: 0.78,
    minDist: 1.4,
    polishPasses: 2,
  },
  high: {
    minAlpha: 0.16,
    maxAlpha: 0.64,
    minDist: 1.8,
    polishPasses: 3,
  },
};

export function createStabilizerState(): StabilizerState {
  return {
    lastRawX: 0,
    lastRawY: 0,
    smoothX: 0,
    smoothY: 0,
    smoothP: 0.5,
    lastTime: 0,
    velocity: 0,
    initialized: false,
  };
}

/**
 * Adaptive velocity-aware real-time stabilizer (inspired by the 1-Euro Filter).
 * - At low speeds (careful letter formation): applies stronger smoothing to remove hand micro-tremors & crooked wobbles.
 * - At high speeds (fast cursive loops & crossbars): raises responsiveness so there is zero lag or corner cutting.
 */
export function filterInkPoint(
  state: StabilizerState,
  rawX: number,
  rawY: number,
  rawP: number,
  timestampMs: number,
  level: InkStabilizerLevel
): KeepDrawingPoint | null {
  const cfg = STABILIZER_CONFIG[level];
  const clampedP = Math.max(0.08, Math.min(1, Number.isFinite(rawP) ? rawP : 0.5));

  if (!state.initialized) {
    state.initialized = true;
    state.lastRawX = rawX;
    state.lastRawY = rawY;
    state.smoothX = rawX;
    state.smoothY = rawY;
    state.smoothP = clampedP;
    state.lastTime = timestampMs;
    state.velocity = 0;
    return { x: rawX, y: rawY, p: clampedP };
  }

  const dt = Math.max(1, timestampMs - state.lastTime);
  const rawDist = Math.hypot(rawX - state.lastRawX, rawY - state.lastRawY);
  const instVelocity = rawDist / dt; // px per ms
  state.velocity = state.velocity * 0.65 + instVelocity * 0.35;

  // Map speed (0 .. 1.6 px/ms) to adaptive smoothing alpha
  const speedRatio = Math.min(1, state.velocity / 1.45);
  const alpha = cfg.minAlpha + (cfg.maxAlpha - cfg.minAlpha) * speedRatio;

  const nextX = state.smoothX + (rawX - state.smoothX) * alpha;
  const nextY = state.smoothY + (rawY - state.smoothY) * alpha;
  const nextP = state.smoothP + (clampedP - state.smoothP) * 0.32;

  state.lastRawX = rawX;
  state.lastRawY = rawY;
  state.lastTime = timestampMs;

  const smoothDist = Math.hypot(nextX - state.smoothX, nextY - state.smoothY);
  if (smoothDist < cfg.minDist) {
    return null;
  }

  state.smoothX = nextX;
  state.smoothY = nextY;
  state.smoothP = nextP;

  return { x: nextX, y: nextY, p: nextP };
}

/**
 * Post-stroke gentle smoothing pass that removes micro-kinks and straightens crooked jitter
 * while anchoring start/end points and preserving tight cursive loops (e, a, o, p, r).
 */
export function polishStrokePoints(
  points: KeepDrawingPoint[],
  level: InkStabilizerLevel
): KeepDrawingPoint[] {
  if (points.length <= 3) return points;
  const { polishPasses } = STABILIZER_CONFIG[level];

  // Step 1: Light Gaussian-weighted smoothing (preserves sharp cusps when angle is tight)
  let current = points.map((pt) => ({ ...pt }));
  for (let pass = 0; pass < polishPasses; pass++) {
    const next: KeepDrawingPoint[] = [current[0]];
    for (let i = 1; i < current.length - 1; i++) {
      const prev = current[i - 1];
      const curr = current[i];
      const after = current[i + 1];

      // Measure turn sharpness — keep intentional sharp corners (e.g. apex of 'A', 'M', 'r') intact
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = after.x - curr.x;
      const v2y = after.y - curr.y;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);

      let weight = 0.25;
      if (len1 > 0.001 && len2 > 0.001) {
        const cosAngle = (v1x * v2x + v1y * v2y) / (len1 * len2);
        // Tight reversal (cos < -0.25): preserve corner cleanly
        if (cosAngle < -0.25) {
          weight = 0.06;
        }
      }

      const centerW = 1 - weight * 2;
      next.push({
        x: prev.x * weight + curr.x * centerW + after.x * weight,
        y: prev.y * weight + curr.y * centerW + after.y * weight,
        p: prev.p * 0.2 + curr.p * 0.6 + after.p * 0.2,
      });
    }
    next.push(current[current.length - 1]);
    current = next;
  }

  // Step 2: Light point simplification to keep disk JSON super compact without losing curvature
  const simplified: KeepDrawingPoint[] = [current[0]];
  for (let i = 1; i < current.length - 1; i++) {
    const last = simplified[simplified.length - 1];
    const curr = current[i];
    const next = current[i + 1];
    const dist = Math.hypot(curr.x - last.x, curr.y - last.y);
    if (dist < 1.0) continue;

    // Perpendicular deviation from chord last->next
    const dx = next.x - last.x;
    const dy = next.y - last.y;
    const chord = Math.hypot(dx, dy);
    if (chord > 0.01) {
      const dev =
        Math.abs(dy * curr.x - dx * curr.y + next.x * last.y - next.y * last.x) /
        chord;
      if (dev < 0.16 && dist < 5.5) continue;
    }
    simplified.push(curr);
  }
  simplified.push(current[current.length - 1]);
  return simplified;
}

/**
 * Computes variable-width calligraphic ink ribbon outline points (perfect-freehand style)
 * for ultra-smooth, continuous, non-jagged pen & marker strokes.
 */
function buildInkOutlinePolygon(
  points: KeepDrawingPoint[],
  baseSize: number,
  isMarker: boolean
): { left: { x: number; y: number }[]; right: { x: number; y: number }[] } {
  const n = points.length;
  const left: { x: number; y: number }[] = [];
  const right: { x: number; y: number }[] = [];

  // Compute cumulative arc length for gentle start/end tapering
  const cumLen: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    cumLen[i] =
      cumLen[i - 1] +
      Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  const totalLen = cumLen[n - 1] || 1;
  const taperStartLen = Math.min(baseSize * 2.2, totalLen * 0.18);
  const taperEndLen = Math.min(baseSize * 2.8, totalLen * 0.22);

  // Detect if genuine stylus pressure varies across the stroke
  let minP = 1;
  let maxP = 0;
  for (let i = 0; i < n; i++) {
    if (points[i].p < minP) minP = points[i].p;
    if (points[i].p > maxP) maxP = points[i].p;
  }
  const hasRealPressure = maxP - minP > 0.05;

  let prevNx = 0;
  let prevNy = 1;
  let smoothRadius = baseSize * 0.5;

  for (let i = 0; i < n; i++) {
    const prev = points[Math.max(0, i - 1)];
    const curr = points[i];
    const next = points[Math.min(n - 1, i + 1)];

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len > 0.0001) {
      tx /= len;
      ty /= len;
      prevNx = -ty;
      prevNy = tx;
    }

    // Pressure / velocity modulation
    const segLen =
      i > 0
        ? Math.hypot(curr.x - prev.x, curr.y - prev.y)
        : 0;
    let pressureFactor: number;
    if (hasRealPressure) {
      // Genuine stylus pressure curve (soft S-curve for expressive nib control)
      const pNorm = Math.pow(Math.max(0.1, Math.min(1, curr.p)), 0.75);
      pressureFactor = isMarker ? 0.72 + pNorm * 0.42 : 0.42 + pNorm * 0.82;
    } else {
      // Natural velocity-based ink thinning for mouse / non-pressure input
      const velThin = Math.max(0, Math.min(1, segLen / 18));
      pressureFactor = isMarker ? 0.94 - velThin * 0.14 : 0.96 - velThin * 0.28;
    }

    // Gentle calligraphic start & end taper
    let taper = 1;
    if (!isMarker && totalLen > baseSize * 1.5) {
      if (cumLen[i] < taperStartLen) {
        const t = cumLen[i] / Math.max(0.001, taperStartLen);
        taper = Math.min(taper, 0.58 + 0.42 * Math.sin((t * Math.PI) / 2));
      }
      const distToEnd = totalLen - cumLen[i];
      if (distToEnd < taperEndLen) {
        const t = distToEnd / Math.max(0.001, taperEndLen);
        taper = Math.min(taper, 0.42 + 0.58 * Math.sin((t * Math.PI) / 2));
      }
    }

    const targetRadius = Math.max(0.45, (baseSize * 0.5) * pressureFactor * taper);
    smoothRadius = i === 0 ? targetRadius : smoothRadius * 0.55 + targetRadius * 0.45;

    left.push({
      x: curr.x + prevNx * smoothRadius,
      y: curr.y + prevNy * smoothRadius,
    });
    right.push({
      x: curr.x - prevNx * smoothRadius,
      y: curr.y - prevNy * smoothRadius,
    });
  }

  return { left, right };
}

/**
 * Renders a single KeepDrawingStroke onto a CanvasRenderingContext2D with buttery-smooth
 * quadratic Bezier curves and pressure-sensitive ink geometry.
 */
export function renderInkStroke(
  ctx: CanvasRenderingContext2D,
  stroke: KeepDrawingStroke,
  options?: { selected?: boolean }
): void {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();

  if (stroke.tool === 'highlighter') {
    // Highlighter: translucent multiply stroke so black/blue ink underneath remains crisp
    ctx.globalAlpha = stroke.opacity;
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    if (pts.length === 1) {
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
    } else {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) * 0.5;
        const midY = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();

    if (options?.selected) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Pen & Marker: variable-width filled calligraphic ribbon with midpoint quadratic curves
  ctx.globalAlpha = stroke.opacity;
  ctx.fillStyle = stroke.color;

  if (pts.length === 1) {
    const r = Math.max(0.75, stroke.size * 0.5 * Math.max(0.45, pts[0].p));
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (pts.length === 2) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = Math.max(1, stroke.size * (0.65 + pts[1].p * 0.35));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const { left, right } = buildInkOutlinePolygon(
    pts,
    stroke.size,
    stroke.tool === 'marker'
  );

  // Build closed contour: left edge forward → rounded end cap → right edge backward → rounded start cap
  const outline: { x: number; y: number }[] = [];
  for (let i = 0; i < left.length; i++) outline.push(left[i]);

  // Smooth rounded endcap
  const endPt = pts[pts.length - 1];
  const endL = left[left.length - 1];
  const endR = right[right.length - 1];
  const endRadius = Math.hypot(endL.x - endR.x, endL.y - endR.y) * 0.5;
  const endAngleStart = Math.atan2(endL.y - endPt.y, endL.x - endPt.x);
  for (let step = 1; step <= 4; step++) {
    const a = endAngleStart - (Math.PI * step) / 5;
    outline.push({
      x: endPt.x + Math.cos(a) * endRadius,
      y: endPt.y + Math.sin(a) * endRadius,
    });
  }

  for (let i = right.length - 1; i >= 0; i--) outline.push(right[i]);

  // Smooth rounded startcap
  const startPt = pts[0];
  const startL = left[0];
  const startR = right[0];
  const startRadius = Math.hypot(startL.x - startR.x, startL.y - startR.y) * 0.5;
  const startAngleStart = Math.atan2(startR.y - startPt.y, startR.x - startPt.x);
  for (let step = 1; step <= 4; step++) {
    const a = startAngleStart - (Math.PI * step) / 5;
    outline.push({
      x: startPt.x + Math.cos(a) * startRadius,
      y: startPt.y + Math.sin(a) * startRadius,
    });
  }

  if (outline.length >= 3) {
    ctx.beginPath();
    const firstMidX = (outline[outline.length - 1].x + outline[0].x) * 0.5;
    const firstMidY = (outline[outline.length - 1].y + outline[0].y) * 0.5;
    ctx.moveTo(firstMidX, firstMidY);
    for (let i = 0; i < outline.length; i++) {
      const curr = outline[i];
      const next = outline[(i + 1) % outline.length];
      const midX = (curr.x + next.x) * 0.5;
      const midY = (curr.y + next.y) * 0.5;
      ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
    }
    ctx.closePath();
    ctx.fill();

    if (options?.selected) {
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Renders the crisp Google Keep notebook paper background (ruled, grid, dots, or blank).
 */
export function renderPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pattern: KeepDrawingPaperPattern
): void {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  if (pattern === 'ruled') {
    // Classic Google Keep soft blue horizontal notebook lines
    const lineSpacing = 34;
    ctx.strokeStyle = '#cde2f7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = lineSpacing; y < height; y += lineSpacing) {
      const crispY = Math.round(y) + 0.5;
      ctx.moveTo(0, crispY);
      ctx.lineTo(width, crispY);
    }
    ctx.stroke();
  } else if (pattern === 'grid') {
    const step = 30;
    ctx.strokeStyle = '#dbeafe';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      const crispX = Math.round(x) + 0.5;
      ctx.moveTo(crispX, 0);
      ctx.lineTo(crispX, height);
    }
    for (let y = step; y < height; y += step) {
      const crispY = Math.round(y) + 0.5;
      ctx.moveTo(0, crispY);
      ctx.lineTo(width, crispY);
    }
    ctx.stroke();
  } else if (pattern === 'dots') {
    const step = 28;
    ctx.fillStyle = '#bfd4ec';
    for (let y = step; y < height; y += step) {
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

/**
 * Renders an entire KeepDrawingPage (paper + strokes, with highlighters first or in order)
 * onto a canvas context at the given logical size.
 */
export function renderKeepDrawingPage(
  ctx: CanvasRenderingContext2D,
  page: KeepDrawingPage,
  selectedStrokeIds?: Set<string>
): void {
  renderPaperBackground(ctx, page.width, page.height, page.paper);
  for (const stroke of page.strokes) {
    renderInkStroke(ctx, stroke, {
      selected: selectedStrokeIds?.has(stroke.id),
    });
  }
}

/**
 * Generates a crisp PNG data URL thumbnail for a KeepDrawingPage to display on Keep note cards.
 */
export function renderKeepDrawingThumbnail(
  page: KeepDrawingPage,
  maxWidth = 520
): string {
  if (typeof document === 'undefined') return '';
  const scale = Math.min(1, maxWidth / Math.max(1, page.width));
  const outW = Math.max(160, Math.round(page.width * scale));
  const outH = Math.max(100, Math.round(page.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(scale, scale);
  renderKeepDrawingPage(ctx, page);
  return canvas.toDataURL('image/png');
}

/**
 * Exports a full-resolution 2x PNG Blob of a KeepDrawingPage.
 */
export async function exportKeepDrawingPagePng(
  page: KeepDrawingPage,
  pixelScale = 2
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(page.width * pixelScale);
  canvas.height = Math.round(page.height * pixelScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para exportar o desenho.');
  }
  ctx.scale(pixelScale, pixelScale);
  renderKeepDrawingPage(ctx, page);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Falha ao gerar PNG do desenho.'));
    }, 'image/png');
  });
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

export function isPointNearStroke(
  stroke: KeepDrawingStroke,
  x: number,
  y: number,
  radius: number
): boolean {
  const hitR = radius + stroke.size * 0.5;
  const hitRSq = hitR * hitR;
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    const dx = x - pts[0].x;
    const dy = y - pts[0].y;
    return dx * dx + dy * dy <= hitRSq;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (
      pointToSegmentDistSq(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <=
      hitRSq
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Partial area eraser: removes only the points inside the eraser circle and splits
 * the remaining stroke cleanly into sub-strokes (so you can erase just one letter!).
 */
export function splitStrokeByEraser(
  stroke: KeepDrawingStroke,
  x: number,
  y: number,
  radius: number
): KeepDrawingStroke[] | null {
  const hitR = radius + stroke.size * 0.35;
  const hitRSq = hitR * hitR;
  let touched = false;
  const segments: KeepDrawingPoint[][] = [];
  let currentSeg: KeepDrawingPoint[] = [];

  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    const dx = pt.x - x;
    const dy = pt.y - y;
    const inside = dx * dx + dy * dy <= hitRSq;
    if (inside) {
      touched = true;
      if (currentSeg.length >= 2) {
        segments.push(currentSeg);
      }
      currentSeg = [];
    } else {
      currentSeg.push(pt);
    }
  }
  if (currentSeg.length >= 2) {
    segments.push(currentSeg);
  }

  if (!touched) return null;
  if (segments.length === 0) return [];

  return segments.map((pts, idx) => ({
    ...stroke,
    id: `${stroke.id}-seg-${idx}-${Date.now()}`,
    points: pts,
  }));
}

export function getStrokesBounds(
  strokes: KeepDrawingStroke[]
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (strokes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const st of strokes) {
    const pad = st.size * 0.6;
    for (const pt of st.points) {
      if (pt.x - pad < minX) minX = pt.x - pad;
      if (pt.y - pad < minY) minY = pt.y - pad;
      if (pt.x + pad > maxX) maxX = pt.x + pad;
      if (pt.y + pad > maxY) maxY = pt.y + pad;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

export function strokeIntersectsRect(
  stroke: KeepDrawingStroke,
  rect: { x: number; y: number; w: number; h: number }
): boolean {
  const x1 = Math.min(rect.x, rect.x + rect.w);
  const x2 = Math.max(rect.x, rect.x + rect.w);
  const y1 = Math.min(rect.y, rect.y + rect.h);
  const y2 = Math.max(rect.y, rect.y + rect.h);
  for (const pt of stroke.points) {
    if (pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2) {
      return true;
    }
  }
  return false;
}
