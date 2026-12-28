import type { Matrix, Rect } from '../../inspection/pageCoverScan';
import { letGoOfShade } from '../office/pageArt';
import { SHAPED_LETTERS, type ShapedLetter } from './arabicForms';
import { isArabicLetter } from './directionRules';
import { PICTURE, pictureOf, type LetterPicture } from './letterPictures';

/**
 * Reads what a page draws, in the order it is drawn: every letter with its exact place and width, and
 * the lines, boxes and pictures around them. The order matters, because the same letters are found
 * again by counting when they are moved in the file.
 */

interface MuFont { getName(): string; advanceGlyph(gid: number, wmode?: number): number; encodeCharacter(unicode: number): number; destroy(): void }
interface MuText { walk(walker: object): void; showGlyph(font: MuFont, trm: Matrix, gid: number, unicode: number, wmode?: number): void; destroy(): void }
interface MuPath { walk(walker: object): void; destroy(): void }
interface MuStroke { getLineWidth(): number; destroy(): void }
interface MuPixmap { getWidth(): number; getHeight(): number; getStride(): number; getPixels(): Uint8ClampedArray; asPNG(): Uint8Array; clear(value: number): void; destroy(): void }
interface MuDevice { close(): void; destroy(): void; fillText(text: MuText, ctm: Matrix, colorspace: unknown, color: readonly number[], alpha: number): void }
export interface MuDirectionPage {
  getBounds(): readonly number[];
  runPageContents(device: unknown, matrix: Matrix): void;
  toPixmap(matrix: Matrix, colorspace: unknown, alpha?: boolean, showExtras?: boolean): MuPixmap;
  toStructuredText(options: string): { walk(walker: object): void; destroy(): void };
  run(device: unknown, matrix: Matrix): void;
  getTransform(): readonly number[];
  getAnnotations(): readonly { getType(): string }[];
  destroy(): void;
}
export interface MuDirectionRuntime {
  readonly Device: new (callbacks: object) => MuDevice;
  readonly DrawDevice: new (matrix: Matrix, pixmap: MuPixmap) => MuDevice;
  readonly Pixmap: new (colorspace: unknown, bbox: Rect, alpha: boolean) => MuPixmap;
  readonly Text: new () => MuText;
  readonly ColorSpace: { readonly DeviceRGB: unknown; readonly DeviceGray: unknown };
  readonly Matrix: { scale(sx: number, sy: number): Matrix };
  readonly PDFDocument: { openDocument(bytes: Uint8Array, magic: string): MuDirectionDocument };
}
export interface MuDirectionDocument {
  countPages(): number;
  loadPage(index: number): MuDirectionPage;
  destroy(): void;
}

export interface Letter {
  /** Its place in the order of drawing. */
  readonly index: number;
  /** Where it stands, in points from the top left of the page as people see it. */
  readonly x: number;
  readonly y: number;
  /** How far it moves the next letter on. Dots and vowel marks have none. */
  readonly width: number;
  readonly size: number;
  /** Points on the page for one unit of text space. Moving letters in the file needs it. Below zero for a letter drawn in a mirror. */
  readonly unit: number;
  /** Runs level from left to right, as nearly all text does. */
  readonly level: boolean;
  readonly char: string;
  /** All that it stands for: some fonts have one sign for two letters (لا). */
  readonly text: string;
  /**
   * What the font itself has this sign for, or null when it does not say. Word sometimes names a letter
   * wrongly in the file ("لا" for أ), which nobody sees until the text is copied.
   */
  readonly own: SignMeaning | null;
  /** The number of the sign in its font. 0 is the empty box that stands for a letter the font does not have. */
  readonly glyph: number;
  readonly font: string;
  /** Counts everything that is painted, so it can be told what lies on top of what. */
  readonly painted: number;
  /** Drawn in the open: not the hidden words behind a scan. */
  readonly visible: boolean;
  /** Which way a bracket faces on the page, whatever the file calls it. */
  readonly bracket: 'opens-right' | 'opens-left' | null;
  /**
   * The drawing step that paints it. Web browsers draw Arabic as shapes where a font has no bold letters,
   * and lay the letters over it unseen.
   */
  readonly outline: number | null;
  /** The frame that cuts it off, from its left to its right side. */
  readonly frame: readonly [number, number];
}

export interface Shape {
  /** Which drawing step it belongs to, in order. */
  readonly step: number;
  readonly rect: Rect;
  /** An upright box or a straight line. */
  readonly plain: boolean;
  /** How many points it is drawn through. An arrow has few, a drawn sign has many. */
  readonly points: number;
  /** Points on the page for one unit across in the step, or null when it is turned. */
  readonly unit: number | null;
  /** From the places in the step to places on the page. */
  readonly matrix: Matrix6;
  readonly colour: string;
  readonly painted: number;
}
export type Matrix6 = readonly [number, number, number, number, number, number];
export interface Picture { readonly rect: Rect; readonly matrix: Matrix6; readonly painted: number }

export interface PageLetters {
  readonly width: number;
  readonly height: number;
  readonly letters: readonly Letter[];
  readonly shapes: readonly Shape[];
  readonly steps: number;
  readonly pictures: readonly Picture[];
  /** Places filled with a flow of colours or a pattern, which cannot be moved. */
  readonly fills: readonly Rect[];
  /** From the places in the file to the places on the page. */
  readonly fromFile: Matrix6;
}

const BRACKET_RX = /[()[\]{}<>«»‹›﴾﴿]/;
/** Signs that the file has no name for. Some fonts have a second bracket for capital letters that is one of them. */
const NAMELESS_RX = /[\uE000-\uF8FF\uFFFD]/;

const times = (m: Matrix, n: Matrix): Matrix6 => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [na = 1, nb = 0, nc = 0, nd = 1, ne = 0, nf = 0] = n;
  return [a * na + b * nc, a * nb + b * nd, c * na + d * nc, c * nb + d * nd, e * na + f * nc + ne, e * nb + f * nd + nf];
};
const placed = (m: Matrix, x: number, y: number): readonly [number, number] => [(m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0), (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0)];
const sixOf = ([a = 1, b = 0, c = 0, d = 1, e = 0, f = 0]: Matrix): Matrix6 => [a, b, c, d, e, f];
const around = (points: readonly (readonly [number, number])[]): Rect => [
  Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1])),
];
export const overlap = (a: Rect, b: Rect): Rect => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

function shapesOf(path: MuPath, m: Matrix): Pick<Shape, 'rect' | 'plain' | 'points'>[] {
  const out: Pick<Shape, 'rect' | 'plain' | 'points'>[] = [];
  let points: (readonly [number, number])[] = [];
  let curved = false;
  const finish = (): void => {
    if (points.length >= 2) {
      const rect = around(points);
      const onEdge = (v: number, a: number, b: number): boolean => Math.abs(v - a) < 0.1 || Math.abs(v - b) < 0.1;
      out.push({ rect, points: points.length, plain: !curved && points.every(([x, y]) => onEdge(x, rect[0], rect[2]) && onEdge(y, rect[1], rect[3])) });
    }
    points = [];
    curved = false;
  };
  path.walk({
    moveTo: (x: number, y: number) => { finish(); points.push(placed(m, x, y)); },
    lineTo: (x: number, y: number) => { points.push(placed(m, x, y)); },
    curveTo: (...c: number[]) => {
      curved = true;
      for (let i = 0; i + 1 < c.length; i += 2) points.push(placed(m, c[i] ?? 0, c[i + 1] ?? 0));
    },
  });
  finish();
  return out;
}

/** The drawing just before some unseen letters, if it covers the same place. */
function outlineOf(text: readonly { readonly x: number; readonly y: number; readonly width: number; readonly size: number; readonly char: string }[], drawing: { readonly step: number; readonly rect: Rect } | null): number | null {
  const own = text.filter((l) => l.char.trim().length > 0);
  const [first] = own;
  if (drawing === null || first === undefined) return null;
  const [x0, y0, x1, y1] = drawing.rect;
  const [from, to] = [Math.min(...own.map((l) => l.x)), Math.max(...own.map((l) => l.x + l.width))];
  const inside = x0 > from - first.size * 0.4 && x1 < to + first.size * 0.4 && y0 > first.y - first.size * 1.5 && y1 < first.y + first.size * 0.8;
  return inside && x1 - x0 > (to - from) * 0.5 ? drawing.step : null;
}

/**
 * Draws one bracket large and looks at it. Files name brackets in Arabic text sometimes by what was
 * typed and sometimes by what is seen, and the two are opposites.
 */
function facing(mupdf: MuDirectionRuntime, font: MuFont, gid: number, code: number, named: boolean): Letter['bracket'] {
  const size = 64;
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, size * 2, size * 2], false);
  const text = new mupdf.Text();
  try {
    pixmap.clear(255);
    text.showGlyph(font, [size, 0, 0, -size, size / 2, size * 1.35], gid, code, 0);
    const device = new mupdf.DrawDevice([1, 0, 0, 1, 0, 0], pixmap);
    device.fillText(text, [1, 0, 0, 1, 0, 0], mupdf.ColorSpace.DeviceGray, [0], 1);
    device.close();
    device.destroy();
    const pixels = pixmap.getPixels();
    const stride = pixmap.getStride();
    // The middle of the ink in every row, from the top of the bracket to its bottom.
    const rows: number[] = [];
    let widest = 0;
    for (let y = 0; y < size * 2; y += 1) {
      let [ink, sum] = [0, 0];
      for (let x = 0; x < size * 2; x += 1) {
        const dark = 255 - (pixels[y * stride + x] ?? 255);
        ink += dark;
        sum += dark * x;
      }
      if (ink > 200) rows.push(sum / ink);
      widest = Math.max(widest, ink / 255);
    }
    if (rows.length < 8) return null;
    // One thin stroke, higher than a letter: nothing else than a bracket looks like that.
    if (!named && (rows.length < size * 0.85 || widest > size * 0.22 || Math.max(...rows) - Math.min(...rows) > size * 0.3)) return null;
    const mean = (from: number, to: number): number => { const part = rows.slice(Math.floor(rows.length * from), Math.ceil(rows.length * to)); return part.reduce((a, b) => a + b, 0) / part.length; };

    const bend = (mean(0, 0.12) + mean(0.88, 1)) / 2 - mean(0.4, 0.6);
    return Math.abs(bend) < 1 ? null : bend > 0 ? 'opens-right' : 'opens-left';
  } finally {
    text.destroy();
    pixmap.destroy();
  }
}

export type BracketMemory = Map<string, Letter['bracket']>;
/** The letter and the forms a sign is used for, or a space, a digit or a vowel mark. */
export type SignMeaning =
  | { readonly kind: 'letter'; readonly shapes: readonly ShapedLetter[] }
  | { readonly kind: 'space' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'digit' | 'mark'; readonly char: string };

/** What each sign of a font is for, from the list that the font brings along. */
function meaningsOf(font: MuFont): ReadonlyMap<number, SignMeaning> {
  const shapes = new Map<number, ShapedLetter[]>();
  for (const [code, shaped] of SHAPED_LETTERS) {
    const gid = font.encodeCharacter(code);
    if (gid > 0) shapes.set(gid, [...(shapes.get(gid) ?? []), shaped]);
  }
  const out = new Map<number, SignMeaning>();
  // Without shaped letters the list tells nothing about Arabic, and is not needed for anything else.
  if (shapes.size === 0) return out;
  for (const [gid, list] of shapes) out.set(gid, { kind: 'letter', shapes: list });
  const add = (code: number, meaning: SignMeaning): void => { const gid = font.encodeCharacter(code); if (gid > 0 && !out.has(gid)) out.set(gid, meaning); };
  add(0x20, { kind: 'space' });
  for (let code = 0x621; code <= 0x64a; code += 1) add(code, code < 0x63b || code > 0x640 ? { kind: 'letter', shapes: [{ letters: String.fromCodePoint(code), form: 'alone' }] } : { kind: 'unknown' });
  for (const sign of '،؛؟.:!()/-') add(sign.charCodeAt(0), { kind: 'unknown' });
  for (const zero of [0x30, 0x660]) for (let i = 0; i < 10; i += 1) add(zero + i, { kind: 'digit', char: String.fromCodePoint(zero + i) });
  for (let code = 0x64b; code <= 0x652; code += 1) add(code, { kind: 'mark', char: String.fromCodePoint(code) });
  return out;
}

interface Drawn { readonly font: MuFont; readonly gid: number; readonly code: number }
/** Draws some letters of the page together, as they stand to each other. */
export type DrawLetters = (letters: readonly Letter[]) => LetterPicture | null;

/** `look` can draw letters of the page while their fonts are at hand. */
export function readPageLetters(mupdf: MuDirectionRuntime, page: MuDirectionPage, known: BracketMemory, look?: (page: PageLetters, draw: DrawLetters) => void): PageLetters {
  const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
  const toPage: Matrix = [1, 0, 0, 1, -x0, -y0];
  const paper: Rect = [0, 0, x1 - x0, y1 - y0];
  const letters: (Omit<Letter, 'bracket'> & { readonly key: string | null })[] = [];
  const shapes: Shape[] = [];
  const pictures: Picture[] = [];
  const fills: Rect[] = [];
  const clips: Rect[] = [];
  const drawn: Drawn[] = [];
  const unseen = new Map<string, Drawn>();
  /** The library hands over the same object for letters of the same font, so they are let go at the end. */
  const fonts = new Set<MuFont>();
  let steps = 0;
  let painted = 0;
  /** Patterns and masks are drawn apart from the page itself, so what is in them does not count. */
  let apart = 0;
  let lastText = '';
  let lastDrawing: { readonly step: number; readonly rect: Rect } | null = null;
  const clip = (): Rect => clips.at(-1) ?? paper;

  const addText = (text: MuText, ctm: Matrix, visible: boolean): void => {
    const fresh: { -readonly [K in keyof (typeof letters)[number]]: (typeof letters)[number][K] }[] = [];
    const freshDrawn: Drawn[] = [];
    painted += 1;
    text.walk({
      showGlyph: (font: MuFont, trm: Matrix, gid: number, unicode: number, wmode: number) => {
        fonts.add(font);
        // A glyph without a number is the second letter of the one before it (لا).
        if (gid < 0) {
          const before = fresh.at(-1);
          if (before !== undefined && unicode > 0) before.text += String.fromCodePoint(unicode);
          return;
        }
        const m = times(trm, ctm);
        const char = unicode > 0 ? String.fromCodePoint(unicode) : '\uFFFD';
        const name = font.getName();
        const key = BRACKET_RX.test(char) || NAMELESS_RX.test(char) ? `${name}|${String(gid)}|${char}` : null;
        // A bracket can be drawn in a mirror so that it faces the other way.
        const mirrored = m[0] < -0.01 && BRACKET_RX.test(char);
        const level = wmode === 0 && (m[0] > 0.01 || mirrored) && Math.abs(m[1]) < Math.abs(m[0]) * 0.01;
        const width = font.advanceGlyph(gid, wmode) * m[0];
        fresh.push({ index: 0, x: mirrored ? m[4] + width : m[4], y: m[5], width: mirrored ? -width : width, size: Math.hypot(m[2], m[3]), unit: m[0], level, char, text: char, own: null, glyph: gid, font: name, painted, visible, key, outline: null, frame: [clip()[0], clip()[2]] });
        freshDrawn.push({ font, gid, code: Math.max(0, unicode) });
        if (key !== null && !known.has(key) && !unseen.has(key)) unseen.set(key, { font, gid, code: Math.max(0, unicode) });
      },
    });
    text.destroy();
    if (apart > 0) return;
    // Bold made by drawing an outline over the letters is one text, handed over twice.
    const print = fresh.map((l) => `${l.char}${l.x.toFixed(2)},${l.y.toFixed(2)}`).join(';');
    if (print === lastText) return;
    lastText = print;
    const outline = visible ? null : outlineOf(fresh, lastDrawing);
    lastDrawing = null;
    for (const l of fresh) letters.push({ ...l, index: letters.length, outline, visible: visible || outline !== null });
    drawn.push(...freshDrawn);
  };
  const addPath = (path: MuPath, ctm: Matrix, grow: number, colour: string): void => {
    lastText = '';
    painted += 1;
    if (apart === 0) {
      const [a = 1, b = 0] = ctm;
      const drawing = shapesOf(path, ctm);
      lastDrawing = drawing.length > 0 && drawing.some((s) => !s.plain) ? { step: steps, rect: around(drawing.flatMap(({ rect: r }) => [[r[0], r[1]], [r[2], r[3]]] as const)) } : null;
      for (const { rect, plain, points } of drawing) {
        const drawn = overlap([rect[0] - grow, rect[1] - grow, rect[2] + grow, rect[3] + grow], clip());
        if (drawn[2] >= drawn[0] && drawn[3] >= drawn[1]) shapes.push({ step: steps, rect: drawn, plain, points, unit: Math.abs(b) < 1e-4 && Math.abs(a) > 1e-4 ? a : null, matrix: sixOf(ctm), colour, painted });
      }
      steps += 1;
    }
    path.destroy();
  };
  const addPicture = (image: { destroy(): void }, ctm: Matrix): void => {
    lastText = '';
    lastDrawing = null;
    image.destroy();
    painted += 1;
    if (apart === 0) pictures.push({ rect: overlap(around([[0, 0], [1, 0], [0, 1], [1, 1]].map(([x = 0, y = 0]) => placed(ctm, x, y))), clip()), matrix: sixOf(ctm), painted });
  };
  const pushClip = (rect: Rect): void => { clips.push(overlap(clip(), rect)); };

  const device = new mupdf.Device({
    fillText: (text: MuText, ctm: Matrix, _cs: unknown, _color: unknown, alpha: number) => { addText(text, ctm, alpha > 0.02); },
    strokeText: (text: MuText, stroke: MuStroke, ctm: Matrix) => { stroke.destroy(); addText(text, ctm, true); },
    clipText: (text: MuText, ctm: Matrix) => { addText(text, ctm, true); pushClip(paper); },
    clipStrokeText: (text: MuText, stroke: MuStroke, ctm: Matrix) => { stroke.destroy(); addText(text, ctm, true); pushClip(paper); },
    ignoreText: (text: MuText, ctm: Matrix) => { addText(text, ctm, false); },
    fillPath: (path: MuPath, _evenOdd: boolean, ctm: Matrix, _cs: unknown, colour: readonly number[]) => { addPath(path, ctm, 0, `fill ${colour.map((v) => v.toFixed(2)).join()}`); },
    strokePath: (path: MuPath, stroke: MuStroke, ctm: Matrix, _cs: unknown, colour: readonly number[]) => {
      const [a = 1, b = 0, c = 0, d = 1] = ctm;
      const grow = (stroke.getLineWidth() * Math.sqrt(Math.abs(a * d - b * c))) / 2;
      stroke.destroy();
      addPath(path, ctm, grow, `line ${colour.map((v) => v.toFixed(2)).join()}`);
    },
    fillImage: addPicture,
    fillImageMask: addPicture,
    clipPath: (path: MuPath, _evenOdd: boolean, ctm: Matrix) => {
      const parts = shapesOf(path, ctm).map((s) => s.rect);
      path.destroy();
      pushClip(parts.length === 0 ? [0, 0, 0, 0] : around(parts.flatMap((r) => [[r[0], r[1]], [r[2], r[3]]] as const)));
    },
    clipStrokePath: (path: MuPath, stroke: MuStroke) => { path.destroy(); stroke.destroy(); pushClip(paper); },
    clipImageMask: (image: { destroy(): void }) => { image.destroy(); pushClip(paper); },
    popClip: () => { clips.pop(); },
    beginMask: () => { apart += 1; },
    endMask: () => { apart = Math.max(0, apart - 1); pushClip(paper); },
    fillShade: (shade: { destroy(): void }) => { letGoOfShade(shade); painted += 1; lastDrawing = null; if (apart === 0) fills.push(clip()); },
    beginTile: () => { if (apart === 0) fills.push(clip()); apart += 1; return 0; },
    endTile: () => { apart = Math.max(0, apart - 1); },
  });
  try {
    page.runPageContents(device, toPage);
    device.close();
  } finally {
    device.destroy();
  }
  for (const [key, { font, gid, code }] of unseen) known.set(key, facing(mupdf, font, gid, code, !NAMELESS_RX.test(key.slice(-1))));
  const meanings = new Map<MuFont, ReadonlyMap<number, SignMeaning>>();
  const ownMeaning = (i: number): SignMeaning | null => {
    const d = drawn[i];
    if (d === undefined) return null;
    const known = meanings.get(d.font) ?? meaningsOf(d.font);
    meanings.set(d.font, known);
    return known.get(d.gid) ?? null;
  };
  // A font that lists nearly all of its Arabic signs would list this one too, if it were what the file says.
  const arabicFonts = new Map<MuFont, { all: number; listed: number }>();
  letters.forEach((l, i) => {
    const font = drawn[i]?.font;
    if (font === undefined || !isArabicLetter(l.char)) return;
    const n = arabicFonts.get(font) ?? { all: 0, listed: 0 };
    arabicFonts.set(font, { all: n.all + 1, listed: n.listed + (ownMeaning(i) === null ? 0 : 1) });
  });
  const meaningIn = (i: number, char: string): SignMeaning | null => {
    const font = drawn[i]?.font;
    const n = font === undefined ? undefined : arabicFonts.get(font);
    if (n === undefined) return null;
    return ownMeaning(i) ?? (n.listed > n.all * 0.7 && isArabicLetter(char) ? { kind: 'unknown' } : null);
  };
  const read: PageLetters = {
    width: paper[2], height: paper[3], steps, shapes, pictures, fills, fromFile: times(sixOf(page.getTransform()), toPage),
    letters: letters.map(({ key, ...l }, i) => {
      const face = key === null ? null : known.get(key) ?? null;
      return { ...l, own: meaningIn(i, l.char), bracket: l.unit > 0 || face === null ? face : face === 'opens-left' ? 'opens-right' : 'opens-left' };
    }),
  };
  look?.(read, (chosen) => drawTogether(mupdf, chosen, drawn));
  for (const font of fonts) font.destroy();
  return read;
}

function drawTogether(mupdf: MuDirectionRuntime, letters: readonly Letter[], drawn: readonly Drawn[]): LetterPicture | null {
  const [first] = letters;
  if (first === undefined) return null;
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, PICTURE.width, PICTURE.height], false);
  const text = new mupdf.Text();
  try {
    pixmap.clear(255);
    const em = PICTURE.em;
    for (const l of letters) {
      const d = drawn[l.index];
      if (d === undefined) return null;
      // Without the stretch of the page: letters are compared as their font draws them.
      text.showGlyph(d.font, [em, 0, 0, -em, PICTURE.x + ((l.x - first.x) / first.unit) * em, PICTURE.y + ((l.y - first.y) / first.size) * em], d.gid, d.code, 0);
    }
    const device = new mupdf.DrawDevice([1, 0, 0, 1, 0, 0], pixmap);
    device.fillText(text, [1, 0, 0, 1, 0, 0], mupdf.ColorSpace.DeviceGray, [0], 1);
    device.close();
    device.destroy();
    return pictureOf(pixmap.getPixels(), pixmap.getStride());
  } finally {
    text.destroy();
    pixmap.destroy();
  }
}
