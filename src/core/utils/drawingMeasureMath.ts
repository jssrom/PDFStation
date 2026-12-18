export interface Point2D {
  readonly x: number; // normalized 0..1 of canvas width
  readonly y: number; // normalized 0..1 of canvas height
}

export type MeasureUnit = 'm' | 'cm' | 'mm' | 'ft';

export function computePixelDistance(
  a: Point2D,
  b: Point2D,
  canvasWidth: number,
  canvasHeight: number,
): number {
  const dx = (b.x - a.x) * canvasWidth;
  const dy = (b.y - a.y) * canvasHeight;
  return Math.hypot(dx, dy);
}

/**
 * Computes units-per-pixel given two calibration points and their known real-world distance.
 */
export function computeUnitsPerPixel(
  calA: Point2D,
  calB: Point2D,
  knownDistance: number,
  canvasWidth: number,
  canvasHeight: number,
): number {
  const px = computePixelDistance(calA, calB, canvasWidth, canvasHeight);
  if (px <= 0.5 || !Number.isFinite(knownDistance) || knownDistance <= 0) return 0;
  return knownDistance / px;
}

export function computePolylineLength(
  points: readonly Point2D[],
  unitsPerPixel: number,
  canvasWidth: number,
  canvasHeight: number,
): number {
  if (points.length < 2 || unitsPerPixel <= 0) return 0;
  let totalPx = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (prev !== undefined && curr !== undefined) {
      totalPx += computePixelDistance(prev, curr, canvasWidth, canvasHeight);
    }
  }
  return totalPx * unitsPerPixel;
}

/**
 * Computes enclosed polygon area in square units using the Shoelace formula.
 */
export function computePolygonArea(
  points: readonly Point2D[],
  unitsPerPixel: number,
  canvasWidth: number,
  canvasHeight: number,
): number {
  if (points.length < 3 || unitsPerPixel <= 0) return 0;
  let twiceAreaPx = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a === undefined || b === undefined) continue;
    const ax = a.x * canvasWidth;
    const ay = a.y * canvasHeight;
    const bx = b.x * canvasWidth;
    const by = b.y * canvasHeight;
    twiceAreaPx += ax * by - bx * ay;
  }
  const areaPx = Math.abs(twiceAreaPx) / 2;
  return areaPx * unitsPerPixel * unitsPerPixel;
}
