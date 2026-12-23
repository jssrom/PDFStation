import type { PageBox, PageTextLine } from '../../types.pageWork';
import { isMostlyArabic } from '../arabic/visualLineOrder';
import { muPdfLineItems, type MuPdfCharBox } from '../arabic/muPdfLineItems';

/**
 * What stands where on a page: lines of text, and the straight lines and small squares that forms
 * are drawn with. All places are parts of the page as people see it, from the top left.
 */

type Matrix = readonly number[];
interface MuFont { getName(): string; destroy(): void }
interface MuPath { walk(walker: unknown): void; destroy(): void }
interface MuStructuredText { walk(walker: unknown): void; destroy(): void }
export interface MuLayoutPage {
  getBounds(): readonly number[];
  toStructuredText(options: string): MuStructuredText;
  runPageContents(device: unknown, matrix: Matrix): void;
  destroy(): void;
}
export interface MuLayoutRuntime {
  readonly Device: new (callbacks: object) => { close(): void; destroy(): void };
}

export interface CharBox extends PageBox { readonly c: string }
export interface LineOfChars extends PageTextLine { readonly chars: readonly CharBox[] }

interface Piece { readonly text: string; readonly x0: number; readonly x1: number }

/** Puts words back together that came apart where the script changes, or at a letter that joins nothing. */
function joinPieces(pieces: readonly Piece[], rtl: boolean, spaces: readonly number[], size: number): readonly Piece[] {
  const out: Piece[] = [];
  for (const piece of [...pieces].sort((a, b) => (rtl ? b.x0 - a.x0 : a.x0 - b.x0))) {
    const last = out.at(-1);
    const [from, to] = last === undefined ? [0, 0] : rtl ? [piece.x1, last.x0] : [last.x1, piece.x0];
    const apart = last === undefined || to - from > size * 0.2 || spaces.some((x) => x >= from - size * 0.05 && x <= to + size * 0.05);
    if (apart) out.push(piece);
    else out[out.length - 1] = { text: `${last.text}${piece.text}`, x0: Math.min(last.x0, piece.x0), x1: Math.max(last.x1, piece.x1) };
  }
  return out;
}

/** The lines of text, in the order MuPDF reads the page (column by column). */
export function readTextLines(page: MuLayoutPage): readonly LineOfChars[] {
  const [ox = 0, oy = 0, ex = 1, ey = 1] = page.getBounds();
  const [width, height] = [Math.max(1, ex - ox), Math.max(1, ey - oy)];
  interface Letter extends MuPdfCharBox { readonly y0: number; readonly y1: number }
  const lines: Letter[][] = [];
  let line: Letter[] = [];
  const st = page.toStructuredText('preserve-whitespace,inhibit-spaces');
  try {
    st.walk({
      onChar: (c: string, origin: readonly number[], font: MuFont, size: number, q: readonly number[]) => {
        const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0];
        const ys = [q[1] ?? 0, q[3] ?? 0, q[5] ?? 0, q[7] ?? 0];
        line.push({
          c, size, font: font.getName(), baseline: (origin[1] ?? 0) - oy,
          x0: Math.min(...xs) - ox, x1: Math.max(...xs) - ox, y0: Math.min(...ys) - oy, y1: Math.max(...ys) - oy,
        });
        font.destroy();
      },
      endLine: () => { if (line.length > 0) lines.push(line); line = []; },
    });
  } finally {
    st.destroy();
  }

  const out: LineOfChars[] = [];
  for (const letters of lines) {
    const seen = letters.filter((l) => !/\s/.test(l.c));
    if (seen.length === 0) continue;
    // Arabic fonts leave a lot of room above and below the letters. The box follows the letters.
    const y0 = Math.max(Math.min(...seen.map((l) => l.y0)), Math.min(...seen.map((l) => l.baseline - l.size)));
    const y1 = Math.min(Math.max(...seen.map((l) => l.y1)), Math.max(...seen.map((l) => l.baseline + l.size * 0.38)));
    const items = muPdfLineItems(letters, height).filter((w) => (w.str ?? '').trim().length > 0);
    if (items.length === 0) continue;
    const rtl = isMostlyArabic(items.map((w) => ({ str: w.str ?? '' })));
    const size = Math.max(...seen.map((l) => l.size));
    const spaces = letters.filter((l) => /\s/.test(l.c)).map((l) => (l.x0 + l.x1) / 2);
    const words = joinPieces(
      items.map((w) => ({ text: w.str ?? '', x0: w.transform?.[4] ?? 0, x1: (w.transform?.[4] ?? 0) + (w.width ?? 0) })), rtl, spaces, size,
    ).map((w) => ({ text: w.text, x: w.x0 / width, y: y0 / height, w: (w.x1 - w.x0) / width, h: (y1 - y0) / height }));
    const x = Math.min(...words.map((w) => w.x));
    out.push({
      rtl, words, x, y: y0 / height, w: Math.max(...words.map((w) => w.x + w.w)) - x, h: (y1 - y0) / height,
      chars: seen.map((l) => ({ c: l.c, x: l.x0 / width, y: l.y0 / height, w: (l.x1 - l.x0) / width, h: (l.y1 - l.y0) / height })),
    });
  }
  return out;
}

/** In points, from the top left of the page. */
export interface Rule { readonly at: number; readonly from: number; readonly to: number }
export interface FormDrawing {
  readonly width: number;
  readonly height: number;
  /** Lines that run across: `at` is the height. */
  readonly across: readonly Rule[];
  /** Lines that run down: `at` is the place from the left. */
  readonly down: readonly Rule[];
  /** Small empty squares, as wide as a letter or two. */
  readonly squares: readonly { readonly x: number; readonly y: number; readonly size: number }[];
}

const THIN = 2.5;
const MOST_RULES = 3000;

/** Joins pieces of the same line, such as the borders of one table row that were drawn cell by cell. */
function joinRules(rules: readonly Rule[]): readonly Rule[] {
  const out: Rule[] = [];
  for (const rule of [...rules].sort((a, b) => a.at - b.at || a.from - b.from)) {
    const same = out.findLast((o) => Math.abs(o.at - rule.at) < 1.2 && rule.from <= o.to + 2 && rule.to >= o.from - 2);
    if (same === undefined) out.push(rule);
    else out[out.indexOf(same)] = { at: same.at, from: Math.min(same.from, rule.from), to: Math.max(same.to, rule.to) };
  }
  return out;
}

export function readFormDrawing(mupdf: MuLayoutRuntime, page: MuLayoutPage): FormDrawing {
  const [ox = 0, oy = 0, ex = 1, ey = 1] = page.getBounds();
  const across: Rule[] = [];
  const down: Rule[] = [];
  const squares: { x: number; y: number; size: number }[] = [];
  const load = { tooMuch: false };

  const addSegment = (x0: number, y0: number, x1: number, y1: number): void => {
    const [dx, dy] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    if (dy <= 1 && dx >= 5) across.push({ at: (y0 + y1) / 2, from: Math.min(x0, x1), to: Math.max(x0, x1) });
    else if (dx <= 1 && dy >= 5) down.push({ at: (x0 + x1) / 2, from: Math.min(y0, y1), to: Math.max(y0, y1) });
  };

  const readPath = (path: MuPath, m: Matrix, filled: boolean): void => {
    if (load.tooMuch || across.length + down.length > MOST_RULES) { load.tooMuch = true; path.destroy(); return; }
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
    const at = (x: number, y: number): readonly [number, number] => [a * x + c * y + e, b * x + d * y + f];
    let shape: (readonly [number, number])[] = [];
    let curved = false;
    let closed = false;
    const finish = (): void => {
      const xs = shape.map((p) => p[0]);
      const ys = shape.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const [w, h] = [x1 - x0, y1 - y0];
      if (shape.length >= 2 && !curved) {
        const boxy = shape.length >= 4 && shape.length <= 5 && (closed || shape.length === 5 || filled);
        if (boxy && w >= 5 && w <= 20 && Math.abs(w - h) <= Math.max(1.5, w * 0.2)) squares.push({ x: x0, y: y0, size: Math.max(w, h) });
        else if (filled) {
          // A line is often drawn as a thin filled box.
          if (h <= THIN && w >= 5) across.push({ at: (y0 + y1) / 2, from: x0, to: x1 });
          else if (w <= THIN && h >= 5) down.push({ at: (x0 + x1) / 2, from: y0, to: y1 });
        } else {
          const points = closed && shape[0] !== undefined ? [...shape, shape[0]] : shape;
          for (let i = 1; i < points.length; i += 1) {
            const [p, q] = [points[i - 1], points[i]];
            if (p !== undefined && q !== undefined) addSegment(p[0], p[1], q[0], q[1]);
          }
        }
      }
      shape = [];
      curved = false;
      closed = false;
    };
    path.walk({
      moveTo: (x: number, y: number) => { finish(); shape.push(at(x, y)); },
      lineTo: (x: number, y: number) => { shape.push(at(x, y)); },
      curveTo: () => { curved = true; },
      closePath: () => { closed = true; },
    });
    finish();
    path.destroy();
  };

  const free = (thing: { destroy(): void }): void => { thing.destroy(); };
  const device = new mupdf.Device({
    fillPath: (path: MuPath, _evenOdd: boolean, m: Matrix) => { readPath(path, m, true); },
    strokePath: (path: MuPath, stroke: { destroy(): void }, m: Matrix) => { stroke.destroy(); readPath(path, m, false); },
    clipPath: (path: MuPath) => { free(path); },
    fillImage: free,
    fillImageMask: free,
    clipImageMask: free,
    fillText: free,
    clipText: free,
    ignoreText: free,
    strokeText: (text: { destroy(): void }, stroke: { destroy(): void }) => { free(text); free(stroke); },
    clipStrokeText: (text: { destroy(): void }, stroke: { destroy(): void }) => { free(text); free(stroke); },
    clipStrokePath: (path: { destroy(): void }, stroke: { destroy(): void }) => { free(path); free(stroke); },
  });
  try {
    page.runPageContents(device, [1, 0, 0, 1, -ox, -oy]);
    device.close();
  } finally {
    device.destroy();
  }
  // Four separate strokes can also make a square; those are found as cells of a tiny table.
  return load.tooMuch
    ? { width: ex - ox, height: ey - oy, across: [], down: [], squares: [] }
    : { width: ex - ox, height: ey - oy, across: joinRules(across), down: joinRules(down), squares };
}
