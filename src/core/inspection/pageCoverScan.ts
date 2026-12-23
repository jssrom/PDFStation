import { muPdfLineItems, type MuPdfCharBox } from '../engines/arabic/muPdfLineItems';
import { reconstructLinesByCoordinates } from '../engines/campus/arabicTextFixer';
import type { RedactionCoverLook } from '../types.redaction';

/**
 * Finds the letters of a page that a person cannot see: under a box, a picture or pen strokes, in
 * the paper's own colour, invisible (the text layer of a scan), or outside the page.
 *
 * Two readings are combined. The drawing order says what was painted over what, which also catches
 * a box with a label on it. The finished picture of the page says what can really be seen, which
 * catches pen strokes, rounded boxes, and black text on a black highlight.
 */

export type Matrix = readonly number[];
export type Rect = readonly [number, number, number, number];

interface MuPath { walk(walker: unknown): void; destroy(): void }
interface MuText { walk(walker: unknown): void; destroy(): void }
interface MuStroke { getLineWidth(): number; destroy(): void }
interface MuPixmap { getWidth(): number; getHeight(): number; getStride(): number; getPixels(): Uint8ClampedArray; clear(value: number): void; destroy(): void }
interface MuDevice { close(): void; destroy(): void; [method: string]: unknown }
interface MuStructuredText { walk(walker: unknown): void; destroy(): void }
export interface MuScanPage {
  getBounds(): readonly number[];
  run(device: unknown, matrix: Matrix): void;
  runPageContents(device: unknown, matrix: Matrix): void;
  runPageAnnots(device: unknown, matrix: Matrix): void;
  runPageWidgets(device: unknown, matrix: Matrix): void;
  toPixmap(matrix: Matrix, colorspace: unknown, alpha?: boolean, showExtras?: boolean): MuPixmap;
  toStructuredText(options: string): MuStructuredText;
  destroy(): void;
}
export interface MuScanRuntime {
  readonly Device: new (callbacks: object) => MuDevice;
  readonly DrawDevice: new (matrix: Matrix, pixmap: MuPixmap) => MuDevice;
  readonly Pixmap: new (colorspace: unknown, bbox: Rect, alpha: boolean) => MuPixmap;
  readonly ColorSpace: { readonly DeviceRGB: unknown };
  readonly Matrix: { scale(sx: number, sy: number): Matrix; concat(a: Matrix, b: Matrix): Matrix };
}

interface Cover {
  readonly id: number;
  readonly seq: number;
  readonly rect: Rect;
  /** A plain, solid, unclipped rectangle: whatever is inside it was painted over completely. */
  readonly solid: boolean;
  readonly look: RedactionCoverLook;
  readonly wholePage: boolean;
  /** Drawn as a comment or a stamp on top of the page, which anyone can delete. */
  readonly isAnnotation: boolean;
}

export interface Glyph {
  readonly x: number;
  readonly y: number;
  readonly code: number;
  /** A point in the middle of its height, above where it stands. */
  readonly middle: readonly [number, number];
  /** False for the second letter of a shape that stands for two, which is not drawn on its own. */
  readonly drawn: boolean;
  readonly seq: number;
  readonly invisible: boolean;
  used: boolean;
}

export type HiddenReason = 'covered' | 'invisible' | 'outside';

/** Letters hidden in one place, in page points from the top left. */
export interface HiddenText {
  readonly reason: HiddenReason;
  readonly rect: Rect;
  readonly text: string;
  readonly letters: number;
  readonly look: RedactionCoverLook | null;
  /** Some of it still shows through, so a black box is needed when removing. */
  readonly showsThrough: boolean;
  /** The hidden letters line by line: deleting just these leaves the words around them alone. */
  readonly parts: readonly Rect[];
  /** Something readable is written on the cover, such as "removed". */
  readonly hasLabel: boolean;
  /** The cover is a comment or a stamp, so it goes when comments go. */
  readonly byAnnotation: boolean;
}

export interface CoveredPicture {
  readonly rect: Rect;
  readonly look: 'black' | 'white';
}

export interface PageCoverScan {
  readonly width: number;
  readonly height: number;
  readonly hidden: readonly HiddenText[];
  readonly coveredPictures: readonly CoveredPicture[];
  readonly visibleText: string;
  readonly visibleLetters: number;
  /** The page is mostly one picture (a scan or a photo). */
  readonly isPicture: boolean;
  /** There is a picture on it that is large enough for words. */
  readonly hasPicture: boolean;
}

const LETTER_RX = /[\p{L}\p{N}]/gu;
const MARK_RX = /\p{M}/u;
const SKIPPED_CHAR_RX = /[\s\p{Cf}\p{Cc}]/u;
export const countLetters = (text: string): number => (text.match(LETTER_RX) ?? []).length;

export const areaOf = (r: Rect): number => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
export const intersect = (a: Rect, b: Rect): Rect => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
export const union = (a: Rect, b: Rect): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
export const shareInside = (inner: Rect, outer: Rect): number => {
  const area = areaOf(inner);
  if (area > 0) return areaOf(intersect(inner, outer)) / area;
  // A dot or a vowel mark can have no size: its middle decides.
  const x = (inner[0] + inner[2]) / 2;
  const y = (inner[1] + inner[3]) / 2;
  return x >= outer[0] && x <= outer[2] && y >= outer[1] && y <= outer[3] ? 1 : 0;
};

function transformPoint(m: Matrix, x: number, y: number): readonly [number, number] {
  return [(m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0), (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0)];
}

function boundsOf(points: readonly (readonly [number, number])[]): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

/** The shapes of a path; "plain" means an upright rectangle. */
function readShapes(path: MuPath, ctm: Matrix): { readonly rect: Rect; readonly plain: boolean; readonly straight: boolean }[] {
  const shapes: { rect: Rect; plain: boolean; straight: boolean }[] = [];
  let points: (readonly [number, number])[] = [];
  let curved = false;
  const finish = (): void => {
    if (points.length >= 2) {
      const rect = boundsOf(points);
      const onEdge = (v: number, a: number, b: number): boolean => Math.abs(v - a) < 0.05 || Math.abs(v - b) < 0.05;
      const plain = !curved && points.length >= 4 && points.length <= 6 && points.every(([x, y]) => onEdge(x, rect[0], rect[2]) && onEdge(y, rect[1], rect[3]));
      // Table lines and underlines run straight along the page and say nothing by themselves.
      const straight = !curved && (rect[2] - rect[0] < 1 || rect[3] - rect[1] < 1);
      shapes.push({ rect, plain, straight });
    }
    points = [];
    curved = false;
  };
  path.walk({
    moveTo: (x: number, y: number) => { finish(); points.push(transformPoint(ctm, x, y)); },
    lineTo: (x: number, y: number) => { points.push(transformPoint(ctm, x, y)); },
    curveTo: (...c: number[]) => {
      curved = true;
      for (let i = 0; i + 1 < c.length; i += 2) points.push(transformPoint(ctm, c[i] ?? 0, c[i + 1] ?? 0));
    },
    closePath: () => { /* the shape ends at the next moveTo */ },
  });
  finish();
  return shapes;
}

function lookOfColour(color: readonly number[]): RedactionCoverLook {
  // Grey, RGB or CMYK, each 0–1.
  const [a = 0, b = 0, c = 0, k = 0] = color;
  const light = color.length === 4 ? (1 - Math.min(1, a * 0.3 + b * 0.59 + c * 0.11)) * (1 - k) : color.length === 3 ? a * 0.3 + b * 0.59 + c * 0.11 : a;
  return light < 0.3 ? 'black' : light > 0.93 ? 'white' : 'colour';
}

export interface Drawing {
  readonly covers: readonly Cover[];
  readonly glyphs: readonly Glyph[];
  readonly pictures: readonly Rect[];
  /** Curves and slanted lines: a signature, a logo, or letters turned into shapes. */
  readonly art: readonly Rect[];
}

/** Reads the page in the order it is painted. */
export function readDrawingOrder(mupdf: MuScanRuntime, page: MuScanPage, toPage: Matrix, paper: Rect): Drawing {
  const covers: Cover[] = [];
  const glyphs: Glyph[] = [];
  const pictures: Rect[] = [];
  const art: Rect[] = [];
  const clips: { readonly rect: Rect; readonly plain: boolean }[] = [];
  const blends: boolean[] = [];
  let seq = 0;
  let masks = 0;
  let tiles = 0;
  let inAnnotations = false;
  const clip = (): { readonly rect: Rect; readonly plain: boolean } => clips.at(-1) ?? { rect: paper, plain: true };
  const pushClip = (rect: Rect, plain: boolean): void => {
    const now = clip();
    clips.push({ rect: intersect(now.rect, rect), plain: now.plain && plain });
  };
  const paperArea = Math.max(1, areaOf(paper));
  const addCover = (shape: Rect, plain: boolean, look: RedactionCoverLook, alpha: number): void => {
    // Patterns and soft masks are drawn elsewhere first; only the finished picture can judge them.
    if (tiles > 0 || masks > 0 || alpha < 0.5) return;
    const now = clip();
    const rect = intersect(shape, now.rect);
    if (rect[2] - rect[0] < 3 || rect[3] - rect[1] < 3) return;
    // Even 98% black leaves a trace that a brighter picture brings back, so "solid" means solid.
    const solid = plain && now.plain && alpha >= 0.998 && !blends.includes(false);
    covers.push({ id: covers.length, seq, rect, solid, look, wholePage: areaOf(rect) / paperArea > 0.8, isAnnotation: inAnnotations });
  };
  const addText = (text: MuText, ctm: Matrix, invisible: boolean): void => {
    seq += 1;
    text.walk({
      showGlyph: (font: { destroy(): void }, trm: Matrix, gid: number, code: number) => {
        const [x, y] = transformPoint(ctm, trm[4] ?? 0, trm[5] ?? 0);
        const middle = transformPoint(ctm, (trm[4] ?? 0) + (trm[2] ?? 0) * 0.3, (trm[5] ?? 0) + (trm[3] ?? 0) * 0.3);
        glyphs.push({ x, y, code, middle, drawn: gid >= 0, seq, invisible, used: false });
        font.destroy();
      },
    });
    text.destroy();
  };
  const imageRect = (ctm: Matrix): { readonly rect: Rect; readonly plain: boolean } => {
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x = 0, y = 0]) => transformPoint(ctm, x, y));
    const upright = (Math.abs(ctm[1] ?? 0) < 0.01 && Math.abs(ctm[2] ?? 0) < 0.01) || (Math.abs(ctm[0] ?? 0) < 0.01 && Math.abs(ctm[3] ?? 0) < 0.01);
    return { rect: boundsOf(corners), plain: upright };
  };

  // fillShade is left out on purpose: MuPDF.js frees that object twice when a script receives it.
  const device = new mupdf.Device({
    fillPath: (path: MuPath, _evenOdd: boolean, ctm: Matrix, _cs: unknown, color: readonly number[], alpha: number) => {
      seq += 1;
      const shapes = readShapes(path, ctm);
      path.destroy();
      if (shapes.length === 0) return;
      if (!inAnnotations) for (const s of shapes) if (!s.plain && !s.straight) art.push(intersect(s.rect, clip().rect));
      const look = lookOfColour(color);
      // A frame is one box inside another: its middle is not painted.
      const nested = shapes.length > 1 && shapes.length < 60 && shapes.some((a) => shapes.some((b) => a !== b && shareInside(a.rect, b.rect) > 0.99));
      if (shapes.length >= 60 || nested) {
        addCover(shapes.map((s) => s.rect).reduce(union), false, look, alpha);
        return;
      }
      for (const shape of shapes) addCover(shape.rect, shape.plain, look, alpha);
    },
    strokePath: (path: MuPath, stroke: MuStroke, ctm: Matrix, _cs: unknown, color: readonly number[], alpha: number) => {
      seq += 1;
      const width = stroke.getLineWidth() * Math.sqrt(Math.abs((ctm[0] ?? 1) * (ctm[3] ?? 1) - (ctm[1] ?? 0) * (ctm[2] ?? 0)));
      const shapes = readShapes(path, ctm);
      if (!inAnnotations) for (const s of shapes) if (!s.plain && !s.straight) art.push(intersect(s.rect, clip().rect));
      if (width >= 4) {
        for (const shape of shapes) {
          const [x0, y0, x1, y1] = shape.rect;
          addCover([x0 - width / 2, y0 - width / 2, x1 + width / 2, y1 + width / 2], false, lookOfColour(color), alpha);
        }
      }
      path.destroy();
      stroke.destroy();
    },
    fillImage: (image: { destroy(): void }, ctm: Matrix, alpha: number) => {
      seq += 1;
      const { rect, plain } = imageRect(ctm);
      image.destroy();
      pictures.push(intersect(rect, clip().rect));
      addCover(rect, plain, 'picture', alpha);
    },
    fillImageMask: (image: { destroy(): void }, ctm: Matrix) => {
      seq += 1;
      image.destroy();
      pictures.push(intersect(imageRect(ctm).rect, clip().rect));
    },
    clipPath: (path: MuPath, _evenOdd: boolean, ctm: Matrix) => {
      const shapes = readShapes(path, ctm);
      path.destroy();
      const only = shapes.length === 1 ? shapes[0] : undefined;
      pushClip(only?.rect ?? (shapes.length > 0 ? shapes.map((s) => s.rect).reduce(union) : [0, 0, 0, 0]), only?.plain ?? false);
    },
    clipStrokePath: (path: MuPath, stroke: MuStroke) => { path.destroy(); stroke.destroy(); pushClip(paper, false); },
    clipText: (text: MuText, ctm: Matrix) => { addText(text, ctm, false); pushClip(paper, false); },
    clipStrokeText: (text: MuText, stroke: MuStroke, ctm: Matrix) => { stroke.destroy(); addText(text, ctm, false); pushClip(paper, false); },
    clipImageMask: (image: { destroy(): void }) => { image.destroy(); pushClip(paper, false); },
    popClip: () => { clips.pop(); },
    fillText: (text: MuText, ctm: Matrix, _cs: unknown, _color: unknown, alpha: number) => { addText(text, ctm, alpha < 0.02); },
    strokeText: (text: MuText, stroke: MuStroke, ctm: Matrix, _cs: unknown, _color: unknown, alpha: number) => { stroke.destroy(); addText(text, ctm, alpha < 0.02); },
    ignoreText: (text: MuText, ctm: Matrix) => { addText(text, ctm, true); },
    beginMask: () => { masks += 1; },
    // The mask's own drawing ends here; what it masks follows, inside a clip.
    endMask: () => { masks = Math.max(0, masks - 1); pushClip(paper, false); },
    beginGroup: (_area: Rect, _cs: unknown, _isolated: boolean, _knockout: boolean, blend: string, alpha: number) => { blends.push(blend === 'Normal' && alpha >= 0.98); },
    endGroup: () => { blends.pop(); },
    beginTile: () => { tiles += 1; return 0; },
    endTile: () => { tiles = Math.max(0, tiles - 1); },
  });
  try {
    page.runPageContents(device, toPage);
    inAnnotations = true;
    page.runPageAnnots(device, toPage);
    page.runPageWidgets(device, toPage);
    device.close();
  } finally {
    device.destroy();
  }
  return { covers, glyphs, pictures, art };
}

/** Looks up what a letter's place on the finished page looks like. */
export class PagePicture {
  readonly width: number;
  readonly height: number;
  private readonly px: Uint8ClampedArray;
  private readonly stride: number;

  constructor(pixmap: MuPixmap, private readonly scale: number) {
    this.width = pixmap.getWidth();
    this.height = pixmap.getHeight();
    this.stride = pixmap.getStride();
    this.px = pixmap.getPixels().slice();
  }

  /** How many dots differ clearly from another picture of the same size, leaving some areas out. */
  countDifferent(other: PagePicture, except: readonly Rect[]): number {
    let changed = 0;
    for (let y = 0; y < this.height; y += 1) {
      const row = except.filter((r) => y >= r[1] && y <= r[3]);
      for (let x = 0; x < this.width; x += 1) {
        if (row.some((r) => x >= r[0] && x <= r[2])) continue;
        const a = y * this.stride + x * 3;
        const b = y * other.stride + x * 3;
        if (Math.abs((this.px[a] ?? 0) - (other.px[b] ?? 0)) > 48 || Math.abs((this.px[a + 1] ?? 0) - (other.px[b + 1] ?? 0)) > 48 || Math.abs((this.px[a + 2] ?? 0) - (other.px[b + 2] ?? 0)) > 48) changed += 1;
      }
    }
    return changed;
  }

  stats(rect: Rect): { readonly low: number; readonly high: number; readonly range: number } | null {
    const x0 = Math.max(0, Math.floor(rect[0] * this.scale));
    const y0 = Math.max(0, Math.floor(rect[1] * this.scale));
    const x1 = Math.min(this.width, Math.max(x0 + 1, Math.ceil(rect[2] * this.scale)));
    const y1 = Math.min(this.height, Math.max(y0 + 1, Math.ceil(rect[3] * this.scale)));
    if (x1 <= x0 || y1 <= y0) return null;
    const lo = [255, 255, 255];
    const hi = [0, 0, 0];
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const at = y * this.stride + x * 3;
        for (let c = 0; c < 3; c += 1) {
          const v = this.px[at + c] ?? 255;
          if (v < (lo[c] ?? 0)) lo[c] = v;
          if (v > (hi[c] ?? 0)) hi[c] = v;
        }
      }
    }
    return { low: Math.min(...lo), high: Math.max(...hi), range: Math.max(...hi.map((v, c) => v - (lo[c] ?? 0))) };
  }
}

export interface PageChar extends MuPdfCharBox {
  readonly rect: Rect;
  /** Where the letter starts on the page, to find the same letter in the drawing order. */
  readonly start: readonly [number, number];
  readonly blank: boolean;
  readonly tiny: boolean;
}

interface CharState {
  readonly reason: HiddenReason;
  readonly cover: Cover | null;
  readonly dark: boolean;
  readonly showsThrough: boolean;
  /** Judged by the finished picture alone, so the whole word has to agree. */
  readonly byPicture: boolean;
}

export function readLines(page: MuScanPage, origin: readonly [number, number]): PageChar[][] {
  const lines: PageChar[][] = [];
  let line: PageChar[] = [];
  // Letters are put in reading order along the line they stand on, which may run up or down the page.
  let along: readonly [number, number] = [1, 0];
  const st = page.toStructuredText('inhibit-spaces,preserve-whitespace,clip=no');
  try {
    st.walk({
      beginLine: (_box: unknown, _wmode: number, direction: readonly number[]) => { line = []; along = [direction[0] ?? 1, direction[1] ?? 0]; },
      onChar: (c: string, at: readonly number[], font: { getName(): string; destroy(): void }, size: number, quad: readonly number[]) => {
        const corners = [0, 2, 4, 6].map((i) => [(quad[i] ?? 0) - origin[0], (quad[i + 1] ?? 0) - origin[1]] as const);
        const rect = boundsOf(corners);
        const start = [(at[0] ?? 0) - origin[0], (at[1] ?? 0) - origin[1]] as const;
        const places = corners.map(([x, y]) => x * along[0] + y * along[1]);
        line.push({
          c, size, rect, start, x0: Math.min(...places), x1: Math.max(...places), baseline: start[1] * along[0] - start[0] * along[1], font: '',
          blank: SKIPPED_CHAR_RX.test(c),
          tiny: rect[2] - rect[0] < 0.5 || rect[3] - rect[1] < 0.5 || MARK_RX.test(c),
        });
        font.destroy();
      },
      endLine: () => { if (line.length > 0) lines.push(line); line = []; },
    });
  } finally {
    st.destroy();
  }
  return lines;
}

class GlyphIndex {
  private readonly cells = new Map<string, Glyph[]>();

  constructor(glyphs: readonly Glyph[]) {
    for (const g of glyphs) {
      const key = `${String(Math.round(g.x))}:${String(Math.round(g.y))}`;
      const cell = this.cells.get(key);
      if (cell === undefined) this.cells.set(key, [g]);
      else cell.push(g);
    }
  }

  /** The drawn glyph behind a letter. Letters drawn twice in one place are handed out in order. */
  take(char: PageChar): Glyph | null {
    const [x, y] = char.start;
    const code = char.c.codePointAt(0);
    let best: Glyph | null = null;
    let bestScore = Infinity;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const g of this.cells.get(`${String(Math.round(x) + dx)}:${String(Math.round(y) + dy)}`) ?? []) {
          const far = Math.hypot(g.x - x, g.y - y);
          if (far > 0.8) continue;
          const score = far + (g.code === code ? 0 : 1) + (g.used ? 0.5 : 0);
          if (score < bestScore) { bestScore = score; best = g; }
        }
      }
    }
    if (best !== null) best.used = true;
    return best;
  }
}

/** The middle of a letter's box: enough of it hidden means the letter cannot be read. */
export function coreOf(r: Rect): Rect {
  const w = r[2] - r[0];
  const h = r[3] - r[1];
  return [r[0] + w * 0.15, r[1] + h * 0.25, r[2] - w * 0.15, r[3] - h * 0.25];
}

function judgeChar(char: PageChar, glyph: Glyph | null, covers: readonly Cover[], picture: PagePicture, paper: Rect): CharState | null {
  const core = coreOf(char.rect);
  if (shareInside(core, paper) < 0.1) return { reason: 'outside', cover: null, dark: false, showsThrough: false, byPicture: false };

  if (glyph !== null) {
    let top: Cover | null = null;
    for (const cover of covers) {
      if (cover.solid && cover.seq > glyph.seq && shareInside(core, cover.rect) >= 0.6) top = cover;
    }
    if (top !== null) return { reason: top.wholePage ? 'invisible' : 'covered', cover: top.wholePage ? null : top, dark: top.look === 'black', showsThrough: false, byPicture: false };
  }

  const seen = picture.stats(intersect(char.rect, paper));
  // A box or a highlight is often lower than the letter's own box, so its middle band is read too.
  const [x0, y0, x1, y1] = char.rect;
  const band = picture.stats(intersect([x0, y0 + (y1 - y0) * 0.3, x1, y1 - (y1 - y0) * 0.3], paper));
  if (seen === null || band === null) return null;
  // Dark text on a dark banner is hard to read, not hidden. Only something painted over the letter
  // (or a picture behind an invisible letter) may leave a trace of it.
  const paintedOver = glyph === null || glyph.invisible || covers.some((c) => c.seq > glyph.seq && !c.wholePage && shareInside(core, c.rect) >= 0.5);
  const dark = band.high <= 64 && (paintedOver || band.range <= 6);
  const inside = (): Cover | null => {
    let found: Cover | null = null;
    for (const cover of covers) if (!cover.wholePage && shareInside(core, cover.rect) >= 0.6) found = cover;
    return found;
  };
  const flat = seen.range <= 4 || (band.range <= 4 && inside() !== null);
  if (glyph?.invisible === true) {
    const cover = flat || dark ? inside() : null;
    if (dark || cover !== null) return { reason: 'covered', cover, dark, showsThrough: band.range > 3, byPicture: true };
    return { reason: 'invisible', cover: null, dark: false, showsThrough: false, byPicture: false };
  }
  if (!flat && !dark) return null;
  const cover = inside();
  const paperColour = band.low >= 245;
  if (cover === null && !dark && paperColour) return { reason: 'invisible', cover: null, dark: false, showsThrough: false, byPicture: true };
  return { reason: 'covered', cover, dark, showsThrough: band.range > 3, byPicture: true };
}

/** A single dot or a thin letter can look empty, so letters judged by the picture need their word to agree. */
function settleWord(word: readonly { readonly char: PageChar; state: CharState | null }[]): void {
  const measured = word.filter((e) => !e.char.tiny);
  const agreeing = measured.filter((e) => e.state?.byPicture === true);
  if (agreeing.length > 0) {
    const darkRun = longestRun(measured.map((e) => e.state?.byPicture === true && e.state.dark));
    const enough = agreeing.length >= measured.length * 0.8 || darkRun >= 2;
    if (!enough) for (const e of word) if (e.state?.byPicture === true) e.state = null;
  }
  // Dots and vowel marks have no size of their own: they follow the letter beside them.
  word.forEach((e, i) => {
    if (!e.char.tiny) return;
    const before = word.slice(0, i).reverse().find((o) => !o.char.tiny);
    const after = word.slice(i + 1).find((o) => !o.char.tiny);
    e.state = (before ?? after)?.state ?? (e.state?.byPicture === true ? null : e.state);
  });
}

/** The places of some letters of a line, joined where they stand side by side. */
function runsOf(line: readonly { readonly char: PageChar }[], hidden: readonly { readonly char: PageChar }[]): Rect[] {
  const wanted = new Set(hidden.map((e) => e.char));
  const out: Rect[] = [];
  let joined = false;
  for (const { char } of line) {
    if (!wanted.has(char)) { joined = joined && char.blank; continue; }
    if (char.blank) continue;
    const last = out.at(-1);
    if (joined && last !== undefined) out[out.length - 1] = union(last, char.rect);
    else out.push(char.rect);
    joined = true;
  }
  return out;
}

function longestRun(flags: readonly boolean[]): number {
  let best = 0;
  let now = 0;
  for (const f of flags) { now = f ? now + 1 : 0; best = Math.max(best, now); }
  return best;
}

/** Dark or white patches that lie over a scan or a photo which still has something under them. */
function findCoveredPictures(
  mupdf: MuScanRuntime, page: MuScanPage, final: PagePicture, scale: number, toPage: Matrix, paper: Rect,
  pictures: readonly Rect[], visible: readonly Rect[], covers: readonly Cover[],
): readonly CoveredPicture[] {
  const paperArea = Math.max(1, areaOf(paper));
  const big = pictures.filter((r) => areaOf(r) / paperArea >= 0.1);
  if (big.length === 0) return [];
  const scanLike = big.some((r) => areaOf(r) / paperArea >= 0.8);

  // The page again, with its pictures only.
  const under = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, final.width, final.height], false);
  under.clear(255);
  const draw = new mupdf.DrawDevice([1, 0, 0, 1, 0, 0], under);
  const forward = (name: string) => (...args: unknown[]): unknown => (draw[name] as (...a: unknown[]) => unknown).call(draw, ...args);
  let masks = 0;
  const inMaskOnly = (name: string) => (...args: unknown[]): void => { if (masks > 0) forward(name)(...args); };
  const device = new mupdf.Device({
    fillPath: inMaskOnly('fillPath'), strokePath: inMaskOnly('strokePath'), fillText: inMaskOnly('fillText'),
    fillImage: (image: unknown, ctm: Matrix, alpha: number) => {
      const area = Math.abs((ctm[0] ?? 0) * (ctm[3] ?? 0) - (ctm[1] ?? 0) * (ctm[2] ?? 0)) / (final.width * final.height);
      // A small picture placed on a scan may be the cover itself.
      if (masks > 0 || !scanLike || area >= 0.2) forward('fillImage')(image, ctm, alpha);
    },
    fillImageMask: forward('fillImageMask'), clipPath: forward('clipPath'), clipStrokePath: forward('clipStrokePath'),
    clipText: forward('clipText'), clipStrokeText: forward('clipStrokeText'), clipImageMask: forward('clipImageMask'), popClip: forward('popClip'),
    beginMask: (area: Rect, luminosity: boolean, colorspace: unknown, color: readonly number[]) => {
      masks += 1;
      // Most masks name no background colour, and MuPDF.js refuses to pass "none" on.
      const named = color.length > 0;
      forward('beginMask')(area, luminosity, named ? colorspace : mupdf.ColorSpace.DeviceRGB, named ? color : [0, 0, 0]);
    },
    endMask: () => { masks -= 1; forward('endMask')(); },
    beginGroup: forward('beginGroup'), endGroup: forward('endGroup'),
  });
  try {
    page.runPageContents(device, mupdf.Matrix.concat(toPage, mupdf.Matrix.scale(scale, scale)));
    device.close();
    draw.close();
    const below = new PagePicture(under, scale);
    // Patches are found in steps of a few points; the shape that was drawn there gives the exact edges.
    return patchesOver(final, below, paper, big, visible, scanLike).map((patch) => {
      const drawn = covers.filter((c) => !c.wholePage && c.look !== 'picture' && shareInside(patch.rect, c.rect) > 0.9 && areaOf(c.rect) < areaOf(patch.rect) * 8);
      return { ...patch, rect: drawn.map((c) => c.rect).reduce(union, patch.rect) };
    });
  } finally {
    device.destroy();
    draw.destroy();
    under.destroy();
  }
}

const CELL_PT = 4;

function patchesOver(final: PagePicture, below: PagePicture, paper: Rect, pictures: readonly Rect[], visible: readonly Rect[], scanLike: boolean): readonly CoveredPicture[] {
  const cols = Math.floor((paper[2] - paper[0]) / CELL_PT);
  const rows = Math.floor((paper[3] - paper[1]) / CELL_PT);
  const cells = new Uint8Array(cols * rows); // 1 = dark patch, 2 = white patch
  const hasInk = new Uint8Array(cols * rows);
  const cellRect = (cx: number, cy: number): Rect => [cx * CELL_PT, cy * CELL_PT, (cx + 1) * CELL_PT, (cy + 1) * CELL_PT];
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const rect = cellRect(cx, cy);
      if (!pictures.some((p) => shareInside(rect, p) > 0.99)) continue;
      const top = final.stats(rect);
      const under = below.stats(rect);
      if (top === null || under === null) continue;
      const at = cy * cols + cx;
      if (top.high <= 64 && top.range <= 24 && under.high > 110) cells[at] = 1;
      // White paint over white paper hides nothing, so a white cell counts only next to covered ink.
      else if (scanLike && top.low >= 250 && (under.low < 250)) cells[at] = 2;
      if (cells[at] !== 0 && under.range > 60) hasInk[at] = 1;
    }
  }
  const out: CoveredPicture[] = [];
  const seen = new Uint8Array(cols * rows);
  for (let start = 0; start < cells.length; start += 1) {
    const kind = cells[start] ?? 0;
    if (kind === 0 || seen[start] === 1) continue;
    const queue = [start];
    seen[start] = 1;
    let rect: Rect | null = null;
    let size = 0;
    let ink = 0;
    while (queue.length > 0) {
      const at = queue.pop() ?? 0;
      const cx = at % cols;
      const cy = Math.floor(at / cols);
      size += 1;
      ink += hasInk[at] ?? 0;
      rect = rect === null ? cellRect(cx, cy) : union(rect, cellRect(cx, cy));
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx;
        const ny = cy + dy;
        const next = ny * cols + nx;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || cells[next] !== kind || seen[next] === 1) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    if (rect === null || size < 6 || ink < 2 || size * CELL_PT * CELL_PT > areaOf(paper) * 0.5) continue;
    const box = rect;
    // Text written on the patch means a card or a banner, not a redaction.
    if (visible.some((v) => shareInside(v, box) > 0.5)) continue;
    out.push({ rect: box, look: kind === 1 ? 'black' : 'white' });
  }
  return out;
}

const MAX_SIDE_PX = 3200;

export function scanPageCovers(mupdf: MuScanRuntime, page: MuScanPage): PageCoverScan {
  const [bx0 = 0, by0 = 0, bx1 = 1, by1 = 1] = page.getBounds();
  const width = Math.max(1, bx1 - bx0);
  const height = Math.max(1, by1 - by0);
  const paper: Rect = [0, 0, width, height];
  const toPage: Matrix = [1, 0, 0, 1, -bx0, -by0];

  const drawing = readDrawingOrder(mupdf, page, toPage, paper);
  const lines = readLines(page, [bx0, by0]);

  const scale = Math.min(2, MAX_SIDE_PX / Math.max(width, height));
  const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  let picture: PagePicture;
  try {
    picture = new PagePicture(pixmap, scale);
  } finally {
    pixmap.destroy();
  }

  const index = new GlyphIndex(drawing.glyphs);
  const groups: { reason: HiddenReason; cover: Cover | null; rect: Rect; look: RedactionCoverLook | null; showsThrough: boolean; items: MuPdfCharBox[][]; parts: Rect[] }[] = [];
  const visibleLines: MuPdfCharBox[][] = [];
  const visibleRects: Rect[] = [];

  for (const line of lines) {
    const entries = line.map((char) => ({ char, state: char.blank ? null : judgeChar(char, index.take(char), drawing.covers, picture, paper) }));
    let word: typeof entries = [];
    for (const e of entries) {
      if (e.char.blank) { settleWord(word); word = []; } else word.push(e);
    }
    settleWord(word);

    const visible = entries.filter((e) => e.state === null).map((e) => e.char);
    if (visible.some((c) => !c.blank)) {
      visibleLines.push(visible);
      for (const c of visible) if (!c.blank && !c.tiny) visibleRects.push(c.rect);
    }

    const byGroup = new Map<string, typeof entries>();
    entries.forEach((e, i) => {
      // A space belongs to the hidden words around it.
      const state = e.state ?? (e.char.blank ? (entries.slice(0, i).reverse().find((o) => !o.char.blank)?.state ?? null) : null);
      if (state === null) return;
      const key = `${state.reason}:${String(state.cover?.id ?? '-')}`;
      const list = byGroup.get(key) ?? [];
      list.push({ char: e.char, state });
      byGroup.set(key, list);
    });
    for (const list of byGroup.values()) {
      const state = list[0]?.state;
      if (state === null || state === undefined) continue;
      const solidChars = list.filter((e) => !e.char.blank);
      if (solidChars.length === 0) continue;
      const rect = solidChars.map((e) => e.char.rect).reduce(union);
      const size = Math.max(...solidChars.map((e) => e.char.size));
      const showsThrough = solidChars.some((e) => e.state?.showsThrough === true);
      const home = groups.find((g) =>
        g.reason === state.reason &&
        (state.reason !== 'covered' ||
          (state.cover !== null ? g.cover?.id === state.cover.id
            : g.cover === null && rect[1] - g.rect[3] < size && g.rect[1] - rect[3] < size && rect[0] < g.rect[2] + size && rect[2] > g.rect[0] - size)));
      const chars = list.map((e) => e.char);
      if (home === undefined) {
        groups.push({ reason: state.reason, cover: state.cover, rect, look: state.reason === 'covered' ? (state.cover?.look ?? (state.dark ? 'black' : 'colour')) : null, showsThrough, items: [chars], parts: runsOf(entries, list) });
      } else {
        home.rect = union(home.rect, rect);
        home.showsThrough ||= showsThrough;
        home.items.push(chars);
        home.parts.push(...runsOf(entries, list));
      }
    }
  }

  const hidden = groups
    .map((g): HiddenText => {
      const text = readingText(g.items, height);
      // The whole box, so that removing it leaves nothing of a letter at the edges.
      const rect = g.cover !== null ? intersect(union(g.cover.solid ? g.cover.rect : g.rect, g.rect), paper) : g.rect;
      const { cover } = g;
      const whole = cover?.solid === true;
      return {
        reason: g.reason, rect, text, letters: countLetters(text), look: g.look, showsThrough: g.showsThrough,
        parts: whole ? [rect] : g.parts,
        hasLabel: visibleRects.some((v) => (whole ? [rect] : g.parts).some((p) => shareInside(coreOf(v), p) > 0.3)),
        byAnnotation: cover?.isAnnotation === true || (cover === null && g.reason === 'covered' && drawing.covers.some((c) => c.isAnnotation && shareInside(g.rect, c.rect) > 0.5)),
      };
    })
    .filter((h) => h.letters >= (h.reason === 'covered' ? 1 : 3));

  const visibleText = readingText(visibleLines, height);
  const paperArea = areaOf(paper);
  const pictureArea = Math.max(0, ...drawing.pictures.map((r) => areaOf(r) / paperArea));
  const coveredPictures = findCoveredPictures(mupdf, page, picture, scale, toPage, paper, drawing.pictures, visibleRects, drawing.covers);
  return { width, height, hidden, coveredPictures, visibleText, visibleLetters: countLetters(visibleText), isPicture: pictureArea >= 0.8, hasPicture: pictureArea >= 0.06 };
}

export function readingText(lines: readonly (readonly MuPdfCharBox[])[], pageHeight: number): string {
  return lines
    .map((line) => reconstructLinesByCoordinates(muPdfLineItems(line, pageHeight)).trim())
    .filter((t) => t.length > 0)
    .join('\n');
}
