/**
 * Makes the picture of a scanned or photographed page good to read: finds how far it is tilted, turns
 * it, and makes the paper white again under shadows. Plain arithmetic on pixels, three bytes each
 * (red, green, blue), so it runs the same in every browser and in the tests.
 */
export interface Picture {
  readonly width: number;
  readonly height: number;
  /** Red, green and blue, one after the other, no gaps. */
  readonly rgb: Uint8ClampedArray;
}

const lightness = (rgb: Uint8ClampedArray, i: number): number => (77 * (rgb[i] ?? 255) + 150 * (rgb[i + 1] ?? 255) + 29 * (rgb[i + 2] ?? 255)) >> 8;

export interface GrayPicture { readonly width: number; readonly height: number; readonly gray: Uint8ClampedArray }

/** A smaller picture in gray, each dot the average of a square. */
export function shrinkToGray(picture: Picture, longest: number): GrayPicture {
  const step = Math.max(1, Math.floor(Math.max(picture.width, picture.height) / longest));
  const width = Math.max(1, Math.floor(picture.width / step));
  const height = Math.max(1, Math.floor(picture.height / step));
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = 0; dy < step; dy += 1) {
        let i = ((y * step + dy) * picture.width + x * step) * 3;
        for (let dx = 0; dx < step; dx += 1, i += 3) sum += lightness(picture.rgb, i);
      }
      gray[y * width + x] = sum / (step * step);
    }
  }
  return { width, height, gray };
}

/**
 * How bright the bare paper is in each part of the page. A shadow makes it darker little by little, so
 * the brightest dots of a small area tell; a dark photograph has no paper in it and takes the value
 * from around it.
 */
function paperMap(gray: Uint8ClampedArray, width: number, height: number, cells: number): { readonly cols: number; readonly rows: number; readonly paper: Float32Array } {
  const size = Math.max(4, Math.round(Math.max(width, height) / cells));
  const cols = Math.max(1, Math.ceil(width / size));
  const rows = Math.max(1, Math.ceil(height / size));
  let paper = new Float32Array(cols * rows);
  const counts = new Uint32Array(256);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      counts.fill(0);
      let n = 0;
      for (let y = r * size; y < Math.min(height, (r + 1) * size); y += 1) {
        for (let x = c * size; x < Math.min(width, (c + 1) * size); x += 1) { const v = gray[y * width + x] ?? 255; counts[v] = (counts[v] ?? 0) + 1; n += 1; }
      }
      // The brightest tenth, so single white specks do not count.
      let left = n * 0.1;
      let v = 255;
      while (v > 0 && left > (counts[v] ?? 0)) { left -= counts[v] ?? 0; v -= 1; }
      paper[r * cols + c] = v;
    }
  }
  const brightest = paper.reduce((a, b) => Math.max(a, b), 1);
  // Areas far darker than the paper are pictures or a dark table edge.
  const unknown = Array.from(paper, (v) => v < brightest * 0.45);
  if (unknown.includes(true)) {
    const filled = Float32Array.from(paper);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (unknown[r * cols + c] !== true) continue;
        let sum = 0;
        let weight = 0;
        for (let k = 0; k < paper.length; k += 1) {
          if (unknown[k] === true) continue;
          const w = 1 / ((Math.floor(k / cols) - r) ** 2 + ((k % cols) - c) ** 2);
          sum += (paper[k] ?? 0) * w;
          weight += w;
        }
        filled[r * cols + c] = weight > 0 ? sum / weight : brightest;
      }
    }
    paper = filled;
  }
  // Smooth, so that the edges of the areas do not show.
  const smooth = new Float32Array(paper.length);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      let sum = 0;
      let n = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (r + dr < 0 || r + dr >= rows || c + dc < 0 || c + dc >= cols) continue;
          sum += paper[(r + dr) * cols + c + dc] ?? 0;
          n += 1;
        }
      }
      smooth[r * cols + c] = sum / n;
    }
  }
  return { cols, rows, paper: smooth };
}

/** Marks what is clearly darker than the paper around it. */
export function findInk(picture: GrayPicture): Uint8Array {
  const { width, height, gray } = picture;
  const { cols, rows, paper } = paperMap(gray, width, height, 24);
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const r = Math.min(rows - 1, Math.floor((y / height) * rows));
    for (let x = 0; x < width; x += 1) {
      const p = paper[r * cols + Math.min(cols - 1, Math.floor((x / width) * cols))] ?? 255;
      if ((gray[y * width + x] ?? 255) < p * 0.72) ink[y * width + x] = 1;
    }
  }
  return ink;
}

/** Share of the page that carries ink, leaving out the outer edge, where scanners draw dark lines. */
export function inkShare(ink: Uint8Array, width: number, height: number): number {
  const [mx, my] = [Math.round(width * 0.04), Math.round(height * 0.04)];
  let dark = 0;
  for (let y = my; y < height - my; y += 1) for (let x = mx; x < width - mx; x += 1) dark += ink[y * width + x] ?? 0;
  return dark / Math.max(1, (width - 2 * mx) * (height - 2 * my));
}

/** How sharply rows of text stand apart when the page is read at this angle (degrees). */
function rowSharpness(points: Int16Array, width: number, height: number, degrees: number, sideways: boolean): number {
  const slope = Math.tan((degrees * Math.PI) / 180);
  const across = sideways ? height : width;
  const along = sideways ? width : height;
  const reach = Math.ceil(Math.abs(slope) * across);
  const bins = new Float32Array(along + 2 * reach + 2);
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    const at = sideways ? x + slope * y + reach : y - slope * x + reach;
    const low = Math.floor(at);
    const part = at - low;
    if (low < 0 || low + 1 >= bins.length) continue;
    bins[low] = (bins[low] ?? 0) + 1 - part;
    bins[low + 1] = (bins[low + 1] ?? 0) + part;
  }
  let score = 0;
  for (let i = 1; i < bins.length; i += 1) score += ((bins[i] ?? 0) - (bins[i - 1] ?? 0)) ** 2;
  return score;
}

export interface PageTilt {
  /** The lines run from top to bottom: the page lies on its side. */
  readonly sideways: boolean;
  /** Degrees the lines fall to the right, between -12 and 12. 0 when it cannot be told. */
  readonly degrees: number;
}

const MOST_TILT = 12;

export function findTilt(ink: Uint8Array, width: number, height: number): PageTilt {
  const found: number[] = [];
  const [mx, my] = [Math.round(width * 0.04), Math.round(height * 0.04)];
  for (let y = my; y < height - my; y += 1) for (let x = mx; x < width - mx; x += 1) if (ink[y * width + x] === 1) found.push(x, y);
  if (found.length < 400) return { sideways: false, degrees: 0 };
  // Enough dots for a sure answer, few enough to be quick.
  const every = Math.max(1, Math.floor(found.length / 2 / 60_000));
  const points = new Int16Array(Math.floor(found.length / 2 / every) * 2);
  for (let i = 0; i < points.length / 2; i += 1) { points[2 * i] = found[2 * i * every] ?? 0; points[2 * i + 1] = found[2 * i * every + 1] ?? 0; }

  const best = (sideways: boolean): { readonly degrees: number; readonly score: number; readonly usual: number } => {
    const scores: { readonly degrees: number; readonly score: number }[] = [];
    for (let d = -MOST_TILT; d <= MOST_TILT; d += 0.5) scores.push({ degrees: d, score: rowSharpness(points, width, height, d, sideways) });
    const coarse = scores.reduce((a, b) => (b.score > a.score ? b : a));
    let fine = coarse;
    for (let d = coarse.degrees - 0.4; d <= coarse.degrees + 0.41; d += 0.1) {
      const score = rowSharpness(points, width, height, d, sideways);
      if (score > fine.score) fine = { degrees: d, score };
    }
    const sorted = scores.map((s) => s.score).sort((a, b) => a - b);
    return { ...fine, usual: sorted[Math.floor(sorted.length / 2)] ?? 1 };
  };
  const upright = best(false);
  const turned = best(true);
  const sideways = turned.score / Math.max(1, turned.usual) > 1.3 && turned.score > upright.score * 1.6;
  const chosen = sideways ? turned : upright;
  // Without clear rows (a photograph, a drawing) the angle would be a guess.
  const sure = chosen.score > chosen.usual * 1.25;
  return { sideways, degrees: sure ? Math.round(chosen.degrees * 10) / 10 : 0 };
}

/** Turns the picture a quarter or half round, clockwise. */
export function turnQuarters(picture: Picture, quarters: number): Picture {
  const q = ((quarters % 4) + 4) % 4;
  if (q === 0) return picture;
  const { width, height, rgb } = picture;
  const [w, h] = q === 2 ? [width, height] : [height, width];
  const out = new Uint8ClampedArray(rgb.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [sx, sy] = q === 1 ? [y, height - 1 - x] : q === 2 ? [width - 1 - x, height - 1 - y] : [width - 1 - y, x];
      const from = (sy * width + sx) * 3;
      const to = (y * w + x) * 3;
      out[to] = rgb[from] ?? 255; out[to + 1] = rgb[from + 1] ?? 255; out[to + 2] = rgb[from + 2] ?? 255;
    }
  }
  return { width: w, height: h, rgb: out };
}

/** Turns the picture by a few degrees around its middle, the same size, white where nothing was. */
export function straighten(picture: Picture, degrees: number): Picture {
  if (Math.abs(degrees) < 0.15) return picture;
  const { width, height, rgb } = picture;
  const out = new Uint8ClampedArray(rgb.length).fill(255);
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
  for (let y = 0; y < height; y += 1) {
    let sx = cx - cx * cos - (y - cy) * sin;
    let sy = cy - cx * sin + (y - cy) * cos;
    let to = y * width * 3;
    for (let x = 0; x < width; x += 1, sx += cos, sy += sin, to += 3) {
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const a = (y0 * width + x0) * 3;
      const b = a + width * 3;
      for (let k = 0; k < 3; k += 1) {
        const top = (rgb[a + k] ?? 255) * (1 - fx) + (rgb[a + 3 + k] ?? 255) * fx;
        const low = (rgb[b + k] ?? 255) * (1 - fx) + (rgb[b + 3 + k] ?? 255) * fx;
        out[to + k] = top * (1 - fy) + low * fy + 0.5;
      }
    }
  }
  return { width, height, rgb: out };
}

/** White paper, dark letters, and colours kept: each part is measured against the paper around it. */
export function whitenPaper(picture: Picture): Picture {
  const { width, height, rgb } = picture;
  const small = shrinkToGray(picture, 700);
  const { cols, rows, paper } = paperMap(small.gray, small.width, small.height, 26);
  // From "just below the paper's brightness" to white, and a little darker at the dark end.
  const curve = new Uint8ClampedArray(512);
  for (let v = 0; v < 512; v += 1) {
    const t = v / 255;
    curve[v] = t >= 0.9 ? 255 : Math.max(0, 255 * (t < 0.12 ? t * 0.4 : 0.048 + ((t - 0.12) / 0.78) ** 1.08 * 0.952));
  }
  const out = new Uint8ClampedArray(rgb.length);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(rows - 1, Math.max(0, ((y + 0.5) / height) * rows - 0.5));
    const r0 = Math.floor(gy);
    const r1 = Math.min(rows - 1, r0 + 1);
    const fy = gy - r0;
    let to = y * width * 3;
    for (let x = 0; x < width; x += 1, to += 3) {
      const gx = Math.min(cols - 1, Math.max(0, ((x + 0.5) / width) * cols - 0.5));
      const c0 = Math.floor(gx);
      const c1 = Math.min(cols - 1, c0 + 1);
      const fx = gx - c0;
      const p = ((paper[r0 * cols + c0] ?? 255) * (1 - fx) + (paper[r0 * cols + c1] ?? 255) * fx) * (1 - fy) + ((paper[r1 * cols + c0] ?? 255) * (1 - fx) + (paper[r1 * cols + c1] ?? 255) * fx) * fy;
      const gain = 255 / Math.max(40, p);
      out[to] = curve[Math.min(511, Math.round((rgb[to] ?? 255) * gain))] ?? 255;
      out[to + 1] = curve[Math.min(511, Math.round((rgb[to + 1] ?? 255) * gain))] ?? 255;
      out[to + 2] = curve[Math.min(511, Math.round((rgb[to + 2] ?? 255) * gain))] ?? 255;
    }
  }
  return { width, height, rgb: out };
}

/** Whether anything on the page has a colour of its own: a stamp, a logo, a pen that is not black. */
export function hasColour(picture: Picture): boolean {
  const { rgb } = picture;
  let coloured = 0;
  let seen = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3 * 7) {
    const [r, g, b] = [rgb[i] ?? 0, rgb[i + 1] ?? 0, rgb[i + 2] ?? 0];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 48) coloured += 1;
    seen += 1;
  }
  return coloured / Math.max(1, seen) > 0.0002;
}

export function toGray(picture: Picture): Uint8ClampedArray {
  const out = new Uint8ClampedArray(picture.width * picture.height);
  for (let i = 0, p = 0; p < out.length; i += 3, p += 1) out[p] = lightness(picture.rgb, i);
  return out;
}
