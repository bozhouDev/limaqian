export interface StrokePoint {
  x: number;
  y: number;
  t: number;
  w: number;
}

export interface Stroke {
  color: string;
  points: StrokePoint[];
}

export interface TrimmedSignature {
  dataUrl: string;
  width: number;
  height: number;
}

const MIN_STROKE_WIDTH = 1.6;
const MAX_STROKE_WIDTH = 5.4;
const VELOCITY_FILTER = 0.72;

export function computeStrokeWidth(
  prevPoint: StrokePoint | null,
  x: number,
  y: number,
  t: number,
  prevVelocity: { value: number }
): number {
  if (!prevPoint) {
    prevVelocity.value = 0;
    return (MIN_STROKE_WIDTH + MAX_STROKE_WIDTH) * 0.56;
  }
  const dx = x - prevPoint.x;
  const dy = y - prevPoint.y;
  const dt = Math.max(t - prevPoint.t, 1);
  const dist = Math.hypot(dx, dy);
  const rawVelocity = dist / dt; // px / ms
  const velocity = VELOCITY_FILTER * rawVelocity + (1 - VELOCITY_FILTER) * prevVelocity.value;
  prevVelocity.value = velocity;

  // Faster stroke -> thinner crisp ink, slower stroke -> richer ink
  const clamped = Math.min(Math.max(velocity, 0.08), 2.4);
  const ratio = (clamped - 0.08) / (2.4 - 0.08);
  const target = MAX_STROKE_WIDTH - ratio * (MAX_STROKE_WIDTH - MIN_STROKE_WIDTH);
  return prevPoint.w * 0.45 + target * 0.55;
}

/**
 * Draw a single variable-width smooth quadratic Bezier stroke onto a 2D context.
 */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke): void {
  const { points, color } = stroke;
  if (points.length === 0) return;

  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    const p = points[0];
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(p.w * 0.52, 1.4), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (points.length === 2) {
    const [p0, p1] = points;
    ctx.beginPath();
    ctx.lineWidth = (p0.w + p1.w) * 0.5;
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    return;
  }

  // Subdivide quadratic Bezier curves between midpoints with smoothly interpolated width
  for (let i = 1; i < points.length; i++) {
    const p0 = i === 1 ? points[0] : {
      x: (points[i - 2].x + points[i - 1].x) / 2,
      y: (points[i - 2].y + points[i - 1].y) / 2,
      w: (points[i - 2].w + points[i - 1].w) / 2,
    };
    const ctrl = points[i - 1];
    const p2 = i === points.length - 1 ? points[i] : {
      x: (points[i - 1].x + points[i].x) / 2,
      y: (points[i - 1].y + points[i].y) / 2,
      w: (points[i - 1].w + points[i].w) / 2,
    };

    const dist = Math.hypot(p2.x - p0.x, p2.y - p0.y) + Math.hypot(ctrl.x - p0.x, ctrl.y - p0.y);
    const steps = Math.max(Math.ceil(dist / 2.2), 3);

    let prevX = p0.x;
    let prevY = p0.y;
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      const inv = 1 - u;
      const x = inv * inv * p0.x + 2 * inv * u * ctrl.x + u * u * p2.x;
      const y = inv * inv * p0.y + 2 * inv * u * ctrl.y + u * u * p2.y;
      const w = p0.w + (p2.w - p0.w) * u;

      ctx.beginPath();
      ctx.lineWidth = w;
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(x, y);
      ctx.stroke();

      prevX = x;
      prevY = y;
    }
  }
}

export function renderAllStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  logicalWidth: number,
  logicalHeight: number,
  scale: number
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(logicalWidth * scale), Math.round(logicalHeight * scale));
  ctx.scale(scale, scale);
  for (const stroke of strokes) {
    drawStroke(ctx, stroke);
  }
  ctx.restore();
}

/**
 * Render strokes at high DPI (>=3x scale for >=300 DPI crispness) and Auto-Trim
 * transparent borders to tight ink bounding box + small safety padding.
 */
export function exportTrimmedSignature(
  strokes: Stroke[],
  logicalWidth: number,
  logicalHeight: number
): TrimmedSignature | null {
  if (strokes.length === 0 || logicalWidth <= 0 || logicalHeight <= 0) {
    return null;
  }

  // Ensure crisp high-resolution export (~300+ DPI equivalent) while bounding max canvas pixels safely
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2;
  const targetScale = Math.min(Math.max(dpr, 3), 4);
  const maxDim = 2400;
  const scale = Math.min(targetScale, maxDim / Math.max(logicalWidth, logicalHeight));

  const fullW = Math.max(1, Math.round(logicalWidth * scale));
  const fullH = Math.max(1, Math.round(logicalHeight * scale));

  const offscreen = document.createElement('canvas');
  offscreen.width = fullW;
  offscreen.height = fullH;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  renderAllStrokes(ctx, strokes, logicalWidth, logicalHeight, scale);

  const imgData = ctx.getImageData(0, 0, fullW, fullH);
  const data = imgData.data;

  let minX = fullW;
  let minY = fullH;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < fullH; y++) {
    const rowOffset = y * fullW * 4;
    for (let x = 0; x < fullW; x++) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  // Tight safety padding (6-8 logical px scaled)
  const pad = Math.round(7 * scale);
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(fullW, maxX + 1 + pad);
  const cropBottom = Math.min(fullH, maxY + 1 + pad);

  const cropW = Math.max(1, cropRight - cropX);
  const cropH = Math.max(1, cropBottom - cropY);

  const trimmed = document.createElement('canvas');
  trimmed.width = cropW;
  trimmed.height = cropH;
  const tCtx = trimmed.getContext('2d');
  if (!tCtx) return null;

  tCtx.drawImage(offscreen, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  return {
    dataUrl: trimmed.toDataURL('image/png'),
    width: cropW,
    height: cropH,
  };
}
