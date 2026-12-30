import type { Rect } from '../../inspection/pageCoverScan';
import { readPlacedLine, type PlacedPiece } from '../arabic/visualLineOrder';
import type { FoundTable } from '../office/tableFinder';
import { DASH_RX, linesOf, signsOf, type LineSigns, type TextLine, type Wall } from './lineLayout';
import type { PageLetters, Shape } from './pageLetters';

/** What a person sees on a page: its lines, the room each of them stands in, and what belongs to them. */

/** Words with their places, in points from the top left of the page. */
export interface PlacedItem { readonly x: number; readonly y: number; readonly width: number; readonly size: number; readonly text: string }

export interface PageLook {
  readonly pageIndex: number;
  readonly page: PageLetters;
  /** The lines and boxes of the page, without the shapes that are letters. */
  readonly shapes: readonly Shape[];
  readonly lines: readonly SeenLine[];
  readonly items: readonly PlacedItem[];
  readonly tables: readonly FoundTable[];
}

/** The room a line stands in: between two walls (a table cell, a card), or between the edges of the page. */
export interface Room { readonly left: number; readonly right: number; readonly leftWall: boolean; readonly rightWall: boolean; readonly key: string }

export interface SeenLine {
  readonly line: TextLine;
  readonly signs: LineSigns;
  readonly room: Room;
  readonly table: number | null;
  /** Lines in the same room that start, or end, at the same place but are longer or shorter. */
  readonly leftMates: number;
  readonly rightMates: number;
  /** Underlines and coloured strips that belong to it. */
  readonly strips: readonly Shape[];
  /** A bar on its left, as next to a quotation. */
  readonly bar: Shape | null;
  /** A bullet that is drawn as a shape, as web browsers do. */
  readonly dotLeft: Shape | null;
  readonly dotRight: Shape | null;
  /** An English line with an Arabic word in it, in an English paragraph. */
  readonly inEnglish: boolean;
}

export const isArabicLine = (s: SeenLine): boolean => {
  const { arabic, latin } = s.signs;
  if (arabic === 0 || s.inEnglish) return false;
  if (arabic > latin) return true;
  const letters = s.line.clusters.filter((c) => c.kind === 'arabic' || c.kind === 'latin');
  const starts = s.signs.closedRight || (s.leftMates > 0 && s.rightMates === 0) ? letters[0] : letters.at(-1);
  return starts?.kind === 'arabic';
};

export const boxOf = (l: TextLine): Rect => [l.x0, l.y - l.size * 0.8, l.x1, l.y + l.size * 0.25];
export const meets = (a: Rect, b: Rect, slack = 0): boolean => a[0] < b[2] - slack && a[2] > b[0] + slack && a[1] < b[3] - slack && a[3] > b[1] + slack;
export const near = (a: number, b: number, by = 1.5): boolean => Math.abs(a - b) <= by;

/** Shapes that go with a line: they are about as wide as it is, under it or behind it. */
function stripsOf(line: TextLine, shapes: readonly Shape[]): readonly Shape[] {
  return shapes.filter(({ rect: [x0, y0, x1, y1] }) => {
    if (x0 < line.x0 - line.size * 0.7 || x1 > line.x1 + line.size * 0.7 || x1 - x0 < line.size * 0.4) return false;
    const height = y1 - y0;
    const under = height <= line.size * 0.25 && y0 > line.y - line.size * 0.6 && y1 < line.y + line.size * 0.5;
    const behind = height > line.size * 0.5 && height < line.size * 2 && y0 < line.y - line.size * 0.4 && y1 > line.y - line.size * 0.1;
    return under || behind;
  });
}

/** A small shape about as high as it is wide, on the height of the small letters, just before or after the line. */
function dotsOf(line: TextLine, shapes: readonly Shape[]): Pick<SeenLine, 'dotLeft' | 'dotRight'> {
  const dots = shapes.filter(({ rect: [x0, y0, x1, y1] }) => {
    const [w, h] = [x1 - x0, y1 - y0];
    const middle = (y0 + y1) / 2;
    return w >= line.size * 0.12 && w <= line.size * 0.8 && Math.abs(w - h) <= Math.max(w, h) * 0.35 && middle > line.y - line.size * 0.75 && middle < line.y + line.size * 0.05;
  });
  const away = (d: Shape): number => Math.max(line.x0 - d.rect[2], d.rect[0] - line.x1);
  const close = dots.filter((d) => away(d) > line.size * 0.1 && away(d) < line.size * 3);
  return { dotLeft: close.find((d) => d.rect[2] < line.x0) ?? null, dotRight: close.find((d) => d.rect[0] > line.x1) ?? null };
}
/** Where a line starts and ends with its bullet. */
export const startOfLine = (s: SeenLine): number => Math.min(s.line.x0, s.dotLeft?.rect[0] ?? Infinity, s.bar?.rect[0] ?? Infinity);
/** A dash at the left end of a line that is lined up on the right only ends the line there: "المهندس —". */
const endsWithDash = (s: SeenLine): boolean => s.line.markerLeft === 1 && DASH_RX.test(s.line.clusters[0]?.char ?? '') && s.rightMates > 0 && s.leftMates === 0;
export const isListItem = (s: SeenLine): boolean => s.dotLeft !== null || (s.line.markerLeft > 0 && !endsWithDash(s));

interface Edge extends Wall { readonly thin: boolean; readonly shape: Shape | null }

function wallsOf(page: PageLetters, shapes: readonly Shape[]): readonly Edge[] {
  const out: Edge[] = [];
  const add = ([x0, y0, x1, y1]: Rect, shape: Shape | null): void => {
    if (y1 - y0 < 5) return;
    if (x1 - x0 <= 8) { out.push({ x: (x0 + x1) / 2, y0, y1, thin: true, shape }); return; }
    for (const x of [x0, x1]) if (x > page.width * 0.02 && x < page.width * 0.98) out.push({ x, y0, y1, thin: false, shape });
  };
  // A card with round corners is not a plain box, but it holds its text just the same.
  for (const s of shapes) if (s.plain || (s.rect[2] - s.rect[0] > 30 && s.rect[3] - s.rect[1] > 12)) add(s.rect, s);
  for (const p of page.pictures) add(p.rect, null);
  return out;
}

export function lookAt(pageIndex: number, page: PageLetters, items: readonly PlacedItem[], tables: readonly FoundTable[]): PageLook {
  const letterSteps = new Set(page.letters.flatMap((l) => l.outline ?? []));
  const shapes = page.shapes.filter((s) => !letterSteps.has(s.step));
  const edges = wallsOf(page, shapes);
  const thin = edges.filter((e) => e.thin);
  const first = linesOf(page.letters, thin);
  const strips = new Map(first.map((l) => [l, stripsOf(l, shapes)] as const));
  const seen = first.map((line) => {
    const own = strips.get(line) ?? [];
    const middle = line.y - line.size * 0.3;
    const beside = edges.filter((e) => e.y0 <= middle && e.y1 >= middle && e.y1 - e.y0 >= line.size * 0.9 && (e.shape === null || !own.includes(e.shape)));
    const slack = line.size * 0.3;
    const lefts = beside.filter((e) => e.x <= line.x0 + slack);
    const right = Math.min(page.width, ...beside.filter((e) => e.x >= line.x1 - slack).map((e) => e.x));
    const nearest = Math.max(0, ...lefts.map((e) => e.x));
    // A lone bar beside the text is no wall: it belongs to the text.
    const bar = right < page.width ? null : lefts.find((e) => e.x === nearest && e.thin && e.shape !== null && line.x0 - e.x < line.size * 2)?.shape ?? null;
    const left = bar === null ? nearest : Math.max(0, ...lefts.filter((e) => e.x < nearest - 1).map((e) => e.x));
    const [leftWall, rightWall] = [left > 0, right < page.width];
    const table = tables.findIndex((t) => middle > t.box.y0 && middle < t.box.y1 && (line.x0 + line.x1) / 2 > t.box.x0 && (line.x0 + line.x1) / 2 < t.box.x1);
    return { line, bar, table: table < 0 ? null : table, room: { left, right, leftWall, rightWall, key: `${String(Math.round(left / 3))}:${String(Math.round(right / 3))}` } };
  });
  const rooms = new Map<string, typeof seen>();
  for (const s of seen) rooms.set(s.room.key, [...(rooms.get(s.room.key) ?? []), s]);
  // A line that fills its room from side to side does not lean to either.
  const fullLines = new Set<TextLine>();
  for (const room of rooms.values()) {
    const [start, end] = [Math.min(...room.map((s) => s.line.x0)), Math.max(...room.map((s) => s.line.x1))];
    for (const { line } of room) {
      if (near(line.x0, start, 3) && near(line.x1, end, line.size) && room.some((o) => near(o.line.x1, line.x1) && Math.abs(o.line.x0 - line.x0) > line.size)) fullLines.add(line);
    }
  }
  const lines = seen.map((s): SeenLine => {
    const others = (rooms.get(s.room.key) ?? []).filter((o) => o !== s);
    const { line } = s;
    const starts = [line.x0, line.clusters.slice(line.markerLeft).find((c) => c.kind !== 'space')?.x0 ?? line.x0];
    const differs = (a: number, b: number): boolean => Math.abs(a - b) > line.size;
    const signs = signsOf(line);
    const inEnglish = signs.arabic > 0 && signs.latin > signs.arabic * 2 && others.some((o) => {
      const [down, own] = [Math.abs(o.line.y - line.y), signsOf(o.line)];
      return down > line.size * 0.6 && down < line.size * 2.1 && near(o.line.x0, line.x0) && near(o.line.size, line.size, line.size * 0.12) && own.arabic === 0 && own.latin > 12;
    });
    return {
      ...s, signs, inEnglish, strips: strips.get(line) ?? [], ...dotsOf(line, shapes),
      leftMates: others.filter((o) => starts.some((x) => near(o.line.x0, x)) && differs(o.line.x1, line.x1) && !fullLines.has(o.line)).length,
      rightMates: others.filter((o) => near(o.line.x1, line.x1) && differs(o.line.x0, line.x0)).length,
    };
  });
  return { pageIndex, page, shapes, lines, items, tables };
}

/** The longer of the words at both ends of a line: one of them is its first. */
function endWord(line: TextLine): number {
  const width = (clusters: TextLine['clusters']): number => {
    const end = clusters.findIndex((c) => c.kind === 'space');
    const word = end < 0 ? clusters : clusters.slice(0, end);
    return Math.max(...word.map((c) => c.x1)) - Math.min(...word.map((c) => c.x0));
  };
  const body = line.clusters.slice(line.markerLeft).filter((c, i, all) => i > 0 || c.kind !== 'space' || all.length === 1);
  return body.length === 0 ? 0 : Math.max(width(body), width([...body].reverse()));
}

const sameScript = (a: SeenLine, b: SeenLine): boolean => (a.signs.arabic === 0) === (b.signs.arabic === 0);

/** Lines that belong to one paragraph, from top to bottom. `alike` tells whether two lines can go together at all. */
export function paragraphsOf(lines: readonly SeenLine[], alike = sameScript): readonly (readonly SeenLine[])[] {
  const out: SeenLine[][] = [];
  const sorted = [...lines].sort((a, b) => a.line.y - b.line.y || a.line.x0 - b.line.x0);
  for (const s of sorted) {
    const { line } = s;
    const before = out.findLast((p) => {
      const last = p.at(-1);
      if (last === undefined || last.room.key !== s.room.key || !alike(last, s) || isListItem(s) || line.markerRight > 0 || s.dotRight !== null) return false;
      const down = line.y - last.line.y;
      if (down < line.size * 0.6 || down > line.size * 2.1 || Math.abs(line.size - last.line.size) > line.size * 0.12) return false;
      const bodyStart = last.line.clusters.slice(last.line.markerLeft).find((c) => c.kind !== 'space')?.x0 ?? last.line.x0;
      const aligned = near(line.x0, bodyStart) || near(line.x0, last.line.x0) || near(line.x1, last.line.x1) || near(line.x0 + line.x1, last.line.x0 + last.line.x1, 3);
      if (!aligned) return false;
      // A line that ends early is the last one of its paragraph.
      const widest = Math.max(...sorted.filter((o) => o.room.key === s.room.key && (near(o.line.x0, last.line.x0) || near(o.line.x1, last.line.x1))).map((o) => o.line.x1 - o.line.x0));
      const room = widest - (last.line.x1 - last.line.x0);
      const closed = last.signs.closedLeft || last.signs.closedRight;
      // The next word would have gone on the same line if there had been room for it.
      return room <= (closed ? line.size * 1.5 : endWord(line) + line.size * 1.2);
    });
    if (before === undefined) out.push([s]); else before.push(s);
  }
  return out;
}

/** The words of a line in reading order, once its letters stand where the plan puts them. */
export function wordsAfter(look: PageLook, s: SeenLine, moves: ReadonlyMap<number, number>, flipped: ReadonlySet<number> = new Set()): string {
  const { line } = s;
  const letters = line.clusters.map((c) => ({ x: c.x0, turned: c.letters.some((l) => flipped.has(l)), by: moves.get(c.letters[0] ?? -1) ?? 0 }));
  const pieces: PlacedPiece[] = look.items
    .filter((it) => Math.abs(it.y - line.y) < line.size * 0.45 && it.x + it.width / 2 > line.x0 - 1 && it.x + it.width / 2 < line.x1 + 1 && !/^[\uE000-\uF8FF\uFFFD\u2022\u25CF\u25AA]$/.test(it.text.trim()))
    .map((it) => {
      const at = letters.reduce((a, b) => (Math.abs(b.x - it.x) < Math.abs(a.x - it.x) ? b : a), { x: Infinity, turned: false, by: 0 });
      const alone = at.turned && !/[\p{L}\p{N}]/u.test(it.text);
      return { x: it.x + at.by, width: it.width, fontSize: it.size, str: alone ? it.text.replace(/[()[\]{}]/g, (b) => ')(][}{'.charAt('()[]{}'.indexOf(b))) : it.text };
    });
  return readPlacedLine(pieces, true).replace(/\uFFFD+/g, '').trim();
}
