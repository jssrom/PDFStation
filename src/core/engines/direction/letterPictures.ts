import type { Rect } from '../../inspection/pageCoverScan';

/**
 * Small pictures of letters, to compare what two fonts draw. What a file says about its letters is
 * sometimes wrong: a sign named "لا" can be drawn as "أ". Nobody sees that until the letter is written
 * in another font, so the pictures have to agree and not only the names.
 */

/** The sheet a letter is drawn on: its size, and where the letter begins on it. */
export const PICTURE = { em: 48, width: 144, height: 120, x: 40, y: 72 } as const;
const GRID = 14;

export interface LetterPicture {
  /** How dark every part of it is, stretched to the same square for all letters. */
  readonly grid: readonly number[];
  /** Where its ink is: left, bottom, right and top, for a letter of size 1 that stands on the line. */
  readonly ink: Rect;
}

export function pictureOf(pixels: Uint8ClampedArray, stride: number): LetterPicture | null {
  const { em, width, height } = PICTURE;
  const dark = (x: number, y: number): number => 255 - (pixels[y * stride + x] ?? 255);
  let [x0, y0, x1, y1]: Rect = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (dark(x, y) < 128) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) return null;
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  const cells = new Array<number>(GRID * GRID).fill(0);
  const put = (cx: number, cy: number, value: number): void => {
    if (cx >= 0 && cx < GRID && cy >= 0 && cy < GRID) cells[cy * GRID + cx] = (cells[cy * GRID + cx] ?? 0) + value;
  };
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const [gx, gy] = [((x - x0 + 0.5) / w) * GRID - 0.5, ((y - y0 + 0.5) / h) * GRID - 0.5];
      const [ix, iy] = [Math.floor(gx), Math.floor(gy)];
      const [rx, ry] = [gx - ix, gy - iy];
      const value = dark(x, y);
      put(ix, iy, value * (1 - rx) * (1 - ry));
      put(ix + 1, iy, value * rx * (1 - ry));
      put(ix, iy + 1, value * (1 - rx) * ry);
      put(ix + 1, iy + 1, value * rx * ry);
    }
  }
  // A little out of focus, so that a thicker or thinner pen counts for less than the form.
  const soft = cells.map((_, i) => {
    const [cx, cy] = [i % GRID, Math.floor(i / GRID)];
    let [sum, weight] = [0, 0];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (cx + dx < 0 || cx + dx >= GRID || cy + dy < 0 || cy + dy >= GRID) continue;
        const near = (2 - Math.abs(dx)) * (2 - Math.abs(dy));
        sum += (cells[(cy + dy) * GRID + cx + dx] ?? 0) * near;
        weight += near;
      }
    }
    return sum / weight;
  });
  const mean = soft.reduce((a, b) => a + b, 0) / soft.length;
  const length = Math.hypot(...soft.map((v) => v - mean));
  return {
    grid: soft.map((v) => (length === 0 ? 0 : (v - mean) / length)),
    ink: [(x0 - PICTURE.x) / em, (PICTURE.y - y1 - 1) / em, (x1 + 1 - PICTURE.x) / em, (PICTURE.y - y0) / em],
  };
}

const widthOf = (p: LetterPicture): number => p.ink[2] - p.ink[0];
const heightOf = (p: LetterPicture): number => p.ink[3] - p.ink[1];

/** 1: drawn in the same way. Two letters that have nothing in common come out below 0.3. */
export function likeness(a: LetterPicture, b: LetterPicture): number {
  const same = a.grid.reduce((n, v, i) => n + v * (b.grid[i] ?? 0), 0);
  const form = Math.abs(Math.log((widthOf(a) / heightOf(a)) / (widthOf(b) / heightOf(b))));
  const level = Math.abs(a.ink[1] + a.ink[3] - b.ink[1] - b.ink[3]) / 2;
  return same - 0.35 * form - 0.8 * level;
}

/** The very same drawing, as in Arial and Times New Roman, whose Arabic letters are one design. */
export const isSameDrawing = (a: LetterPicture, b: LetterPicture): boolean =>
  a.ink.every((v, i) => Math.abs(v - (b.ink[i] ?? 9)) < 0.03) && a.grid.reduce((n, v, i) => n + v * (b.grid[i] ?? 0), 0) > 0.985;
