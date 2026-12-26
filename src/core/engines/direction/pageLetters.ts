import type { Matrix, Rect } from '../../inspection/pageCoverScan';

/**
 * Reads what a page draws, in the order it is drawn: every letter with its exact place and width, and
 * the lines, boxes and pictures around them. The order matters, because the same letters are found
 * again by counting when they are moved in the file.
 */

interface MuFont { getName(): string; advanceGlyph(gid: number, wmode?: number): number; destroy(): void }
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
  /** Points on the page for one unit of text space. Moving letters in the file needs it. */
  readonly unit: number;
  /** Runs level from left to right, as nearly all text does. */
  readonly level: boolean;
  readonly char: string;
  readonly font: string;
  /** Counts everything that is painted, so it can be told what lies on top of what. */
  readonly painted: number;
  /** Drawn in the open: not the hidden words behind a scan. */
  readonly visible: boolean;
  /** Which way a bracket faces on the page, whatever the file calls it. */
  readonly bracket: 'opens-right' | 'opens-left' | null;
}

export interface Shape {
  /** Which drawing step it belongs to, in order. */
  readonly step: number;
  readonly rect: Rect;
  /** An upright box or a straight line. */
  readonly plain: boolean;
  /** Points on the page for one unit across in the step, or null when it is turned. */
  readonly unit: number | null;
  readonly colour: string;
  readonly painted: number;
}
export interface Picture { readonly rect: Rect; readonly painted: number }

export interface PageLetters {
  readonly width: number;
  readonly height: number;
  readonly letters: readonly Letter[];
  readonly shapes: readonly Shape[];
  readonly steps: number;
  readonly pictures: readonly Picture[];
}

const BRACKET_RX = /[()[\]{}<>«»‹›﴾﴿]/;

const times = (m: Matrix, n: Matrix): readonly [number, number, number, number, number, number] => {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [na = 1, nb = 0, nc = 0, nd = 1, ne = 0, nf = 0] = n;
  return [a * na + b * nc, a * nb + b * nd, c * na + d * nc, c * nb + d * nd, e * na + f * nc + ne, e * nb + f * nd + nf];
};
const placed = (m: Matrix, x: number, y: number): readonly [number, number] => [(m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0), (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0)];
const around = (points: readonly (readonly [number, number])[]): Rect => [
  Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1])),
];
export const overlap = (a: Rect, b: Rect): Rect => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

function shapesOf(path: MuPath, m: Matrix): { readonly rect: Rect; readonly plain: boolean }[] {
  const out: { rect: Rect; plain: boolean }[] = [];
  let points: (readonly [number, number])[] = [];
  let curved = false;
  const finish = (): void => {
    if (points.length >= 2) {
      const rect = around(points);
      const onEdge = (v: number, a: number, b: number): boolean => Math.abs(v - a) < 0.1 || Math.abs(v - b) < 0.1;
      out.push({ rect, plain: !curved && points.every(([x, y]) => onEdge(x, rect[0], rect[2]) && onEdge(y, rect[1], rect[3])) });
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

/**
 * Draws one bracket large and looks at it. Files name brackets in Arabic text sometimes by what was
 * typed and sometimes by what is seen, and the two are opposites.
 */
function facing(mupdf: MuDirectionRuntime, font: MuFont, gid: number, code: number): Letter['bracket'] {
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
    for (let y = 0; y < size * 2; y += 1) {
      let [ink, sum] = [0, 0];
      for (let x = 0; x < size * 2; x += 1) {
        const dark = 255 - (pixels[y * stride + x] ?? 255);
        ink += dark;
        sum += dark * x;
      }
      if (ink > 200) rows.push(sum / ink);
    }
    if (rows.length < 8) return null;
    const mean = (from: number, to: number): number => { const part = rows.slice(Math.floor(rows.length * from), Math.ceil(rows.length * to)); return part.reduce((a, b) => a + b, 0) / part.length; };

    const bend = (mean(0, 0.12) + mean(0.88, 1)) / 2 - mean(0.4, 0.6);
    return Math.abs(bend) < 1 ? null : bend > 0 ? 'opens-right' : 'opens-left';
  } finally {
    text.destroy();
    pixmap.destroy();
  }
}

export type BracketMemory = Map<string, Letter['bracket']>;

export function readPageLetters(mupdf: MuDirectionRuntime, page: MuDirectionPage, known: BracketMemory): PageLetters {
  const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
  const toPage: Matrix = [1, 0, 0, 1, -x0, -y0];
  const paper: Rect = [0, 0, x1 - x0, y1 - y0];
  const letters: (Omit<Letter, 'bracket'> & { readonly key: string | null })[] = [];
  const shapes: Shape[] = [];
  const pictures: Picture[] = [];
  const clips: Rect[] = [];
  const unseen = new Map<string, { readonly font: MuFont; readonly gid: number; readonly code: number }>();
  /** The library hands over the same object for letters of the same font, so they are let go at the end. */
  const fonts = new Set<MuFont>();
  let steps = 0;
  let painted = 0;
  /** Patterns and masks are drawn apart from the page itself, so what is in them does not count. */
  let apart = 0;
  let lastText = '';
  const clip = (): Rect => clips.at(-1) ?? paper;

  const addText = (text: MuText, ctm: Matrix, visible: boolean): void => {
    const fresh: typeof letters = [];
    painted += 1;
    text.walk({
      showGlyph: (font: MuFont, trm: Matrix, gid: number, unicode: number, wmode: number) => {
        // A glyph without a number is the second letter of the one before it (لا).
        fonts.add(font);
        if (gid < 0) return;
        const m = times(trm, ctm);
        const char = unicode > 0 ? String.fromCodePoint(unicode) : '\uFFFD';
        const name = font.getName();
        const key = BRACKET_RX.test(char) ? `${name}|${String(gid)}|${char}` : null;
        const level = wmode === 0 && m[0] > 0.01 && Math.abs(m[1]) < m[0] * 0.01;
        fresh.push({ index: 0, x: m[4], y: m[5], width: font.advanceGlyph(gid, wmode) * m[0], size: Math.hypot(m[2], m[3]), unit: m[0], level, char, font: name, painted, visible, key });
        if (key !== null && !known.has(key) && !unseen.has(key)) unseen.set(key, { font, gid, code: Math.max(0, unicode) });
      },
    });
    text.destroy();
    if (apart > 0) return;
    // Bold made by drawing an outline over the letters is one text, handed over twice.
    const print = fresh.map((l) => `${l.char}${l.x.toFixed(2)},${l.y.toFixed(2)}`).join(';');
    if (print === lastText) return;
    lastText = print;
    for (const l of fresh) letters.push({ ...l, index: letters.length });
  };
  const addPath = (path: MuPath, ctm: Matrix, grow: number, colour: string): void => {
    lastText = '';
    painted += 1;
    if (apart === 0) {
      const [a = 1, b = 0] = ctm;
      for (const { rect, plain } of shapesOf(path, ctm)) {
        const drawn = overlap([rect[0] - grow, rect[1] - grow, rect[2] + grow, rect[3] + grow], clip());
        if (drawn[2] >= drawn[0] && drawn[3] >= drawn[1]) shapes.push({ step: steps, rect: drawn, plain, unit: Math.abs(b) < 1e-4 && Math.abs(a) > 1e-4 ? a : null, colour, painted });
      }
      steps += 1;
    }
    path.destroy();
  };
  const addPicture = (image: { destroy(): void }, ctm: Matrix): void => {
    lastText = '';
    image.destroy();
    painted += 1;
    if (apart === 0) pictures.push({ rect: overlap(around([[0, 0], [1, 0], [0, 1], [1, 1]].map(([x = 0, y = 0]) => placed(ctm, x, y))), clip()), painted });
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
    beginTile: () => { apart += 1; return 0; },
    endTile: () => { apart = Math.max(0, apart - 1); },
  });
  try {
    page.runPageContents(device, toPage);
    device.close();
  } finally {
    device.destroy();
  }
  for (const [key, { font, gid, code }] of unseen) known.set(key, facing(mupdf, font, gid, code));
  for (const font of fonts) font.destroy();
  return {
    width: paper[2], height: paper[3], steps, shapes, pictures,
    letters: letters.map(({ key, ...l }) => ({ ...l, bracket: key === null ? null : known.get(key) ?? null })),
  };
}
