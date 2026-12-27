import { areaOf, crop, touches, type Box } from './boxes';

/**
 * The pictures and drawings of a page: where they stand, and a way to draw some of them alone.
 * MuPDF draws the page through callbacks; the callbacks pass on only what was asked for.
 */

type Matrix = readonly number[];
interface Freed { destroy(): void }
interface MuPath extends Freed { walk(walker: unknown): void }
interface MuImage extends Freed { getWidth(): number; getHeight(): number }
interface MuText extends Freed { walk(walker: { showGlyph(): void }): void }
interface MuPixmap extends Freed {
  clear(value?: number): void;
  getWidth(): number;
  getHeight(): number;
  getStride(): number;
  getNumberOfComponents(): number;
  getPixels(): Uint8ClampedArray;
  asPNG(): Uint8Array;
  asJPEG(quality: number): Uint8Array;
}
type Callbacks = Readonly<Record<string, (...args: never[]) => unknown>>;
interface MuDevice extends Freed {
  close(): void;
  fillPath(...args: unknown[]): void;
  strokePath(...args: unknown[]): void;
  clipPath(...args: unknown[]): void;
  clipStrokePath(...args: unknown[]): void;
  fillText(...args: unknown[]): void;
  strokeText(...args: unknown[]): void;
  clipText(...args: unknown[]): void;
  clipStrokeText(...args: unknown[]): void;
  fillShade(...args: unknown[]): void;
  fillImage(...args: unknown[]): void;
  fillImageMask(...args: unknown[]): void;
  clipImageMask(...args: unknown[]): void;
  popClip(): void;
  beginMask(...args: unknown[]): void;
  endMask(): void;
  beginGroup(...args: unknown[]): void;
  endGroup(): void;
  beginTile(...args: unknown[]): number;
  endTile(): void;
}
interface MuDisplayList extends Freed { run(device: MuDevice, matrix: Matrix): void }
export interface MuArtPage extends Freed {
  getBounds(): readonly number[];
  toDisplayList(annotations?: boolean): MuDisplayList;
}
export interface MuArtRuntime {
  readonly Device: new (callbacks: Callbacks) => MuDevice;
  readonly DrawDevice: new (matrix: Matrix, pixmap: MuPixmap) => MuDevice;
  readonly Pixmap: new (colorspace: unknown, box: readonly number[], alpha: boolean) => MuPixmap;
  readonly ColorSpace: { readonly DeviceRGB: unknown };
}

export interface PlacedPicture {
  /** Which picture of the page it is, in the order the page draws them. */
  readonly index: number;
  readonly box: Box;
  /** Dots of the picture for each point of the page. */
  readonly detail: number;
  /** Nothing else is drawn over it or mixed with it, so it can be lifted off the page. */
  readonly free: boolean;
  /** Drawn half see-through: a shadow or a watermark. */
  readonly faint: boolean;
}
export interface DrawnShape {
  readonly box: Box;
  /** A curve or a slanted line: tables and frames have none. */
  readonly bent: boolean;
  readonly filled: boolean;
  readonly white: boolean;
}
export interface PageArt {
  readonly width: number;
  readonly height: number;
  readonly pictures: readonly PlacedPicture[];
  readonly shapes: readonly DrawnShape[];
  /** Letters people see, and letters behind a scan that only a search finds. */
  readonly seenLetters: number;
  readonly hiddenLetters: number;
}
export interface EncodedPicture { readonly bytes: Uint8Array; readonly kind: 'png' | 'jpeg'; readonly width: number; readonly height: number }

interface Clip { readonly box: Box; readonly blended: boolean; readonly alpha: number }

const MOST_SHAPES = 20_000;
const MOST_DOTS = 4_000_000;
/** A see-through photo cannot be packed as JPEG, so it is kept smaller. */
const MOST_CLEAR_DOTS = 1_200_000;
const times = (m: Matrix, n: Matrix): Matrix => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [A = 1, B = 0, C = 0, D = 1, E = 0, F = 0] = n;
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
};
const placeOf = (m: Matrix, points: readonly (readonly [number, number])[]): Box => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const xs = points.map(([x, y]) => a * x + c * y + e);
  const ys = points.map(([x, y]) => b * x + d * y + f);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const UNIT = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;

/** MuPDF hands over a shading without counting it, so it must not be given back twice. */
export function letGoOfShade(shade: Freed): void {
  const kind = shade.constructor as unknown as { readonly _finalizer?: { unregister(token: object): void } };
  kind._finalizer?.unregister(shade);
  (shade as unknown as { pointer: number }).pointer = 0;
}

function readPath(path: MuPath, m: Matrix): { readonly box: Box; readonly bent: boolean } | null {
  const points: [number, number][] = [];
  let bent = false;
  let last: readonly [number, number] | null = null;
  const [a = 1, b = 0, c = 0, d = 1] = m;
  path.walk({
    moveTo: (x: number, y: number) => { points.push([x, y]); last = [x, y]; },
    lineTo: (x: number, y: number) => {
      if (last !== null) {
        const [dx, dy] = [x - last[0], y - last[1]];
        if (Math.abs(a * dx + c * dy) > 1 && Math.abs(b * dx + d * dy) > 1) bent = true;
      }
      points.push([x, y]);
      last = [x, y];
    },
    curveTo: (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => { bent = true; points.push([x1, y1], [x2, y2], [x3, y3]); last = [x3, y3]; },
    closePath: () => undefined,
  });
  return points.length < 2 ? null : { box: placeOf(m, points.length > 5000 ? points.filter((_, i) => i % 7 === 0) : points), bent };
}

export class PageArtist {
  private readonly list: MuDisplayList;
  private readonly origin: Matrix;
  readonly width: number;
  readonly height: number;

  constructor(private readonly mupdf: MuArtRuntime, page: MuArtPage) {
    const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
    this.width = Math.max(1, x1 - x0);
    this.height = Math.max(1, y1 - y0);
    this.origin = [1, 0, 0, 1, -x0, -y0];
    this.list = page.toDisplayList(true);
  }

  destroy(): void {
    this.list.destroy();
  }

  read(): PageArt {
    const whole: Box = { x0: 0, y0: 0, x1: this.width, y1: this.height };
    const clips: Clip[] = [];
    let mixed = 0;
    let inMask = 0;
    let picture = -1;
    let order = 0;
    let seenLetters = 0;
    let hiddenLetters = 0;
    const pictures: (PlacedPicture & { readonly order: number })[] = [];
    const shapes: (DrawnShape & { readonly order: number })[] = [];

    const clip = (): Clip => clips.at(-1) ?? { box: whole, blended: false, alpha: 1 };
    const addClip = (box: Box | null): void => {
      const now = clip();
      clips.push(box === null ? now : { ...now, box: crop(now.box, box) });
    };
    const addShape = (box: Box, bent: boolean, filled: boolean, white: boolean): void => {
      order += 1;
      const seen = crop(box, clip().box);
      if (inMask > 0 || seen.x1 < seen.x0 || seen.y1 < seen.y0 || shapes.length >= MOST_SHAPES) return;
      shapes.push({ box: seen, bent, filled, white, order });
    };
    const addPicture = (image: MuImage, m: Matrix, alpha: number, mask: boolean): void => {
      picture += 1;
      order += 1;
      if (inMask > 0) return;
      const full = placeOf(m, UNIT);
      const seen = crop(full, clip().box);
      const [a = 1, b = 0, c = 0, d = 1] = m;
      if (seen.x1 - seen.x0 < 1 || seen.y1 - seen.y0 < 1) return;
      const detail = Math.max(image.getWidth() / Math.max(0.1, Math.hypot(a, b)), image.getHeight() / Math.max(0.1, Math.hypot(c, d)));
      pictures.push({ index: picture, box: seen, detail, free: !clip().blended && mixed === 0 && !mask && clip().alpha * alpha > 0.6, faint: clip().alpha * alpha <= 0.6, order });
    };
    const isWhite = (color: readonly number[], n: number): boolean => (n === 4 ? color.every((v) => v < 0.02) : color.every((v) => v > 0.98));
    const onPath = (path: MuPath, m: Matrix, filled: boolean, color: readonly number[]): void => {
      const found = readPath(path, m);
      path.destroy();
      if (found !== null) addShape(found.box, found.bent, filled, isWhite(color, color.length));
    };
    const onClipPath = (path: MuPath, m: Matrix): void => {
      const found = readPath(path, m);
      path.destroy();
      addClip(found?.box ?? { x0: 0, y0: 0, x1: 0, y1: 0 });
    };
    const countLetters = (text: MuText): number => {
      let n = 0;
      text.walk({ showGlyph: () => { n += 1; } });
      text.destroy();
      return n;
    };

    const device = new this.mupdf.Device({
      fillPath: (path: MuPath, _evenOdd: boolean, m: Matrix, cs: Freed, color: readonly number[]) => { cs.destroy(); onPath(path, m, true, color); },
      strokePath: (path: MuPath, stroke: Freed, m: Matrix, cs: Freed, color: readonly number[]) => { cs.destroy(); stroke.destroy(); onPath(path, m, false, color); },
      clipPath: (path: MuPath, _evenOdd: boolean, m: Matrix) => { onClipPath(path, m); },
      clipStrokePath: (path: MuPath, stroke: Freed) => { path.destroy(); stroke.destroy(); addClip(null); },
      fillText: (text: MuText, _m: Matrix, cs: Freed) => { cs.destroy(); seenLetters += countLetters(text); },
      strokeText: (text: MuText, stroke: Freed, _m: Matrix, cs: Freed) => { cs.destroy(); stroke.destroy(); seenLetters += countLetters(text); },
      clipText: (text: MuText) => { seenLetters += countLetters(text); addClip(null); },
      clipStrokeText: (text: MuText, stroke: Freed) => { stroke.destroy(); seenLetters += countLetters(text); addClip(null); },
      ignoreText: (text: MuText) => { hiddenLetters += countLetters(text); },
      fillShade: (shade: Freed) => { letGoOfShade(shade); addShape(clip().box, false, true, false); },
      fillImage: (image: MuImage, m: Matrix, alpha: number) => { addPicture(image, m, alpha, false); image.destroy(); },
      fillImageMask: (image: MuImage, m: Matrix, cs: Freed, _color: readonly number[], alpha: number) => { cs.destroy(); addPicture(image, m, alpha, true); image.destroy(); },
      clipImageMask: (image: MuImage, m: Matrix) => { image.destroy(); addClip(placeOf(m, UNIT)); },
      popClip: () => { clips.pop(); },
      beginMask: (_box: Matrix, _luminosity: boolean, cs: Freed) => { cs.destroy(); inMask += 1; },
      endMask: () => { inMask -= 1; addClip(null); },
      beginGroup: (_box: Matrix, cs: Freed, _isolated: boolean, _knockout: boolean, blend: string, alpha: number) => {
        cs.destroy();
        clips.push({ ...clip(), blended: clip().blended || blend !== 'Normal', alpha: clip().alpha * alpha });
      },
      endGroup: () => { clips.pop(); },
      beginTile: () => { mixed += 1; return 0; },
      endTile: () => { mixed -= 1; },
    });
    try {
      this.list.run(device, this.origin);
      device.close();
    } finally {
      device.destroy();
    }

    const placed = pictures.map(({ order: when, ...p }): PlacedPicture => {
      const inner = { x0: p.box.x0 + 0.5, y0: p.box.y0 + 0.5, x1: p.box.x1 - 0.5, y1: p.box.y1 - 0.5 };
      const covered = shapes.some((s) => s.order > when && touches(inner, s.box)) || pictures.some((o) => o.order > when && touches(inner, o.box));
      return { ...p, free: p.free && !covered };
    });
    return { width: this.width, height: this.height, pictures: placed, shapes: shapes.map(({ box, bent, filled, white }) => ({ box, bent, filled, white })), seenLetters, hiddenLetters };
  }

  /**
   * Draws a part of the page with only the things that `keep` lets through. Clips, masks and groups
   * always go along, because what is drawn inside them needs them.
   */
  private draw(area: Box, dots: { readonly w: number; readonly h: number }, clear: boolean, keep: { readonly text: boolean; readonly shapes: boolean; readonly picture: (index: number) => boolean }): MuPixmap {
    const pixmap = new this.mupdf.Pixmap(this.mupdf.ColorSpace.DeviceRGB, [0, 0, dots.w, dots.h], clear);
    if (clear) pixmap.clear();
    else pixmap.clear(255);
    const m = times(this.origin, [dots.w / (area.x1 - area.x0), 0, 0, dots.h / (area.y1 - area.y0), (-area.x0 * dots.w) / (area.x1 - area.x0), (-area.y0 * dots.h) / (area.y1 - area.y0)]);
    const out = new this.mupdf.DrawDevice([1, 0, 0, 1, 0, 0], pixmap);
    const pass = (name: keyof MuDevice, wanted: boolean) => (...args: unknown[]): unknown => {
      try {
        return wanted ? (out[name])(...args) : undefined;
      } finally {
        for (const arg of args) if (typeof arg === 'object' && arg !== null && 'destroy' in arg) (arg as Freed).destroy();
      }
    };
    let picture = -1;
    const passPicture = (name: 'fillImage' | 'fillImageMask') => (...args: unknown[]): unknown => {
      picture += 1;
      return pass(name, keep.picture(picture))(...args);
    };
    const device = new this.mupdf.Device({
      fillPath: pass('fillPath', keep.shapes),
      strokePath: pass('strokePath', keep.shapes),
      clipPath: pass('clipPath', true),
      clipStrokePath: pass('clipStrokePath', true),
      fillText: pass('fillText', keep.text),
      strokeText: pass('strokeText', keep.text),
      clipText: pass('clipText', true),
      clipStrokeText: pass('clipStrokeText', true),
      fillShade: (shade: Freed, ...rest: unknown[]) => { try { if (keep.shapes) out.fillShade(shade, ...rest); } finally { letGoOfShade(shade); } },
      fillImage: passPicture('fillImage'),
      fillImageMask: passPicture('fillImageMask'),
      clipImageMask: pass('clipImageMask', true),
      popClip: pass('popClip', true),
      beginMask: pass('beginMask', true),
      endMask: pass('endMask', true),
      beginGroup: pass('beginGroup', true),
      endGroup: pass('endGroup', true),
      beginTile: (...args: unknown[]) => out.beginTile(...args),
      endTile: pass('endTile', true),
    });
    try {
      this.list.run(device, m);
      device.close();
      out.close();
    } finally {
      device.destroy();
      out.destroy();
    }
    return pixmap;
  }

  private dotsFor(area: Box, detail: number): { readonly w: number; readonly h: number } {
    const [w, h] = [area.x1 - area.x0, area.y1 - area.y0];
    const scale = Math.min(detail, Math.sqrt(MOST_DOTS / Math.max(1, w * h)));
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
  }

  /** One picture alone, as large as it was stored (at most 300 dots per inch). */
  picture(p: PlacedPicture): EncodedPicture | null {
    const dots = this.dotsFor(p.box, Math.min(300 / 72, Math.max(1, p.detail)));
    const keep = { text: false, shapes: false, picture: (i: number) => i === p.index };
    return this.encode(p.box, dots, keep, true);
  }

  /** A part of the page as people see it, words included. */
  region(area: Box): EncodedPicture | null {
    return this.encode(area, this.dotsFor(area, 220 / 72), { text: true, shapes: true, picture: () => true }, false);
  }

  /** The page without its words and without the pictures that are placed by themselves. */
  background(lifted: ReadonlySet<number>): { readonly color: string } | EncodedPicture | null {
    const area: Box = { x0: 0, y0: 0, x1: this.width, y1: this.height };
    const dots = this.dotsFor(area, Math.min(3, 2000 / this.width));
    const pixmap = this.draw(area, dots, false, { text: false, shapes: true, picture: (i) => !lifted.has(i) });
    try {
      const looks = lookAt(pixmap);
      if (looks.oneColor !== null) return looks.oneColor === 'FFFFFF' ? null : { color: looks.oneColor };
      return save(pixmap, looks.photo, dots);
    } finally {
      pixmap.destroy();
    }
  }

  private encode(area: Box, dots: { readonly w: number; readonly h: number }, keep: Parameters<PageArtist['draw']>[3], mayBeClear: boolean): EncodedPicture | null {
    if (areaOf(area) < 1) return null;
    if (mayBeClear) {
      const pixmap = this.draw(area, dots, true, keep);
      try {
        const looks = lookAt(pixmap);
        if (looks.empty) return null;
        if (looks.clear) {
          const scale = Math.sqrt(MOST_CLEAR_DOTS / (dots.w * dots.h));
          return looks.photo && scale < 1
            ? this.encode(area, { w: Math.round(dots.w * scale), h: Math.round(dots.h * scale) }, keep, true)
            : save(pixmap, false, dots);
        }
      } finally {
        pixmap.destroy();
      }
    }
    const pixmap = this.draw(area, dots, false, keep);
    try {
      return save(pixmap, lookAt(pixmap).photo, dots);
    } finally {
      pixmap.destroy();
    }
  }
}

function save(pixmap: MuPixmap, photo: boolean, dots: { readonly w: number; readonly h: number }): EncodedPicture {
  // The bytes belong to MuPDF until they are copied.
  const bytes = (photo ? pixmap.asJPEG(88) : pixmap.asPNG()).slice();
  return { bytes, kind: photo ? 'jpeg' : 'png', width: dots.w, height: dots.h };
}

/** Whether a picture is a photo (many shades), one flat color, see-through in places, or empty. */
function lookAt(pixmap: MuPixmap): { readonly photo: boolean; readonly clear: boolean; readonly empty: boolean; readonly oneColor: string | null } {
  const px = pixmap.getPixels();
  const n = pixmap.getNumberOfComponents();
  const [w, h, stride] = [pixmap.getWidth(), pixmap.getHeight(), pixmap.getStride()];
  const colors = new Set<number>();
  let clearDots = 0;
  let emptyDots = 0;
  const every = Math.max(1, Math.floor(Math.sqrt((w * h) / 40_000)));
  // The outermost dots can be mixed with the white beside the page.
  const edge = Math.min(2, Math.floor(Math.min(w, h) / 3));
  const start = edge * stride + edge * n;
  const first = ((px[start] ?? 0) << 16) | ((px[start + 1] ?? 0) << 8) | (px[start + 2] ?? 0);
  let flat = true;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * stride + x * n;
      const color = ((px[at] ?? 0) << 16) | ((px[at + 1] ?? 0) << 8) | (px[at + 2] ?? 0);
      if (color !== first && x >= edge && y >= edge && x < w - edge && y < h - edge) flat = false;
      if (n === 4) {
        const alpha = px[at + 3] ?? 255;
        if (alpha < 250) clearDots += 1;
        if (alpha < 4) emptyDots += 1;
      }
      if (x % every === 0 && y % every === 0) colors.add(color);
    }
  }
  const hex = first.toString(16).toUpperCase().padStart(6, '0');
  return { photo: colors.size > 1500, clear: clearDots > w * h * 0.002, empty: emptyDots === w * h, oneColor: flat ? hex : null };
}
