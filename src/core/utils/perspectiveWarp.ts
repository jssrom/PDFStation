export interface NormalizedCorner {
  readonly x: number; // 0..1
  readonly y: number; // 0..1
}

export type FourCorners = readonly [NormalizedCorner, NormalizedCorner, NormalizedCorner, NormalizedCorner]; // TL, TR, BR, BL

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinear8(A: number[][], b: number[]): readonly number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i] ?? 0]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col]?.[col] ?? 0);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(M[r]?.[col] ?? 0);
      if (v > maxVal) { maxVal = v; pivotRow = r; }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow] ?? [];
      M[pivotRow] = tmp ?? [];
    }
    const piv = M[col]?.[col] ?? 1;
    for (let j = col; j <= n; j += 1) {
      const row = M[col];
      if (row !== undefined) row[j] = (row[j] ?? 0) / piv;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r]?.[col] ?? 0;
      const row = M[r];
      const pivRow = M[col];
      if (row === undefined || pivRow === undefined) continue;
      for (let j = col; j <= n; j += 1) {
        row[j] = (row[j] ?? 0) - factor * (pivRow[j] ?? 0);
      }
    }
  }
  return M.map((row) => row[n] ?? 0);
}

/**
 * Computes projective homography H mapping destination rectangle (0..dstW, 0..dstH)
 * back to source image pixel coordinates defined by 4 corners (TL, TR, BR, BL).
 */
export function computeInverseHomography(
  srcCornersPx: FourCorners,
  dstW: number,
  dstH: number,
): readonly [number, number, number, number, number, number, number, number, number] | null {
  const dstPts: FourCorners = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const dp = dstPts[i];
    const sp = srcCornersPx[i];
    if (dp === undefined || sp === undefined) return null;
    A.push([dp.x, dp.y, 1, 0, 0, 0, -sp.x * dp.x, -sp.x * dp.y]);
    b.push(sp.x);
    A.push([0, 0, 0, dp.x, dp.y, 1, -sp.y * dp.x, -sp.y * dp.y]);
    b.push(sp.y);
  }

  const h = solveLinear8(A, b);
  if (h === null) return null;
  return [
    h[0] ?? 1, h[1] ?? 0, h[2] ?? 0,
    h[3] ?? 0, h[4] ?? 1, h[5] ?? 0,
    h[6] ?? 0, h[7] ?? 0, 1,
  ];
}

/**
 * Pure bilinear projective warp from source RGBA image to rectified dstW x dstH RGBA buffer.
 */
export function warpPerspectiveRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  cornersNorm: FourCorners,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  const srcCornersPx: FourCorners = [
    { x: cornersNorm[0].x * srcW, y: cornersNorm[0].y * srcH },
    { x: cornersNorm[1].x * srcW, y: cornersNorm[1].y * srcH },
    { x: cornersNorm[2].x * srcW, y: cornersNorm[2].y * srcH },
    { x: cornersNorm[3].x * srcW, y: cornersNorm[3].y * srcH },
  ];
  const H = computeInverseHomography(srcCornersPx, dstW, dstH);
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  out.fill(255);
  if (H === null) return out;

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  for (let y = 0; y < dstH; y += 1) {
    for (let x = 0; x < dstW; x += 1) {
      const denom = h6 * x + h7 * y + h8;
      if (Math.abs(denom) < 1e-8) continue;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= srcW - 1 || y0 >= srcH - 1) continue;

      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;
      const di = (y * dstW + x) * 4;

      out[di] = Math.round((srcRgba[i00] ?? 255) * w00 + (srcRgba[i10] ?? 255) * w10 + (srcRgba[i01] ?? 255) * w01 + (srcRgba[i11] ?? 255) * w11);
      out[di + 1] = Math.round((srcRgba[i00 + 1] ?? 255) * w00 + (srcRgba[i10 + 1] ?? 255) * w10 + (srcRgba[i01 + 1] ?? 255) * w01 + (srcRgba[i11 + 1] ?? 255) * w11);
      out[di + 2] = Math.round((srcRgba[i00 + 2] ?? 255) * w00 + (srcRgba[i10 + 2] ?? 255) * w10 + (srcRgba[i01 + 2] ?? 255) * w01 + (srcRgba[i11 + 2] ?? 255) * w11);
      out[di + 3] = 255;
    }
  }
  return out;
}
