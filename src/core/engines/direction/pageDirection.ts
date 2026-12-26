import type { Rect } from '../../inspection/pageCoverScan';
import type { DirectionFinding, DirectionKind, DirectionLean, DirectionReason } from '../../types.direction';
import { readPlacedLine, type PlacedPiece } from '../arabic/visualLineOrder';
import type { FoundTable } from '../office/tableFinder';
import { isArabicParagraph, tableStart } from './directionRules';
import { layOut, linesOf, misplacedSigns, reversedBrackets, signsOf, turnsDifferently, type LineSigns, type TextLine, type Wall } from './lineLayout';
import type { PageMoves } from './moveInFile';
import type { PageLetters, Shape } from './pageLetters';

/**
 * Finds what is wrong with the Arabic on one page and works out how to put it right. The page itself is
 * not changed here: the result is a list of findings, and a plan that says where every letter goes.
 */

/** Words with their places, in points from the top left of the page. */
export interface PlacedItem { readonly x: number; readonly y: number; readonly width: number; readonly size: number; readonly text: string }

export interface PageLook {
  readonly pageIndex: number;
  readonly page: PageLetters;
  readonly lines: readonly SeenLine[];
  readonly items: readonly PlacedItem[];
  readonly tables: readonly FoundTable[];
}

/** The room a line stands in: between two walls (a table cell, a card), or between the edges of the page. */
interface Room { readonly left: number; readonly right: number; readonly leftWall: boolean; readonly rightWall: boolean; readonly key: string }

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
}

export const isArabicLine = (s: SeenLine): boolean => {
  const { arabic, latin } = s.signs;
  if (arabic === 0) return false;
  if (arabic > latin) return true;
  const letters = s.line.clusters.filter((c) => c.kind === 'arabic' || c.kind === 'latin');
  const starts = s.signs.closedRight || (s.leftMates > 0 && s.rightMates === 0) ? letters[0] : letters.at(-1);
  return starts?.kind === 'arabic';
};

const boxOf = (l: TextLine): Rect => [l.x0, l.y - l.size * 0.8, l.x1, l.y + l.size * 0.25];
const meets = (a: Rect, b: Rect, slack = 0): boolean => a[0] < b[2] - slack && a[2] > b[0] + slack && a[1] < b[3] - slack && a[3] > b[1] + slack;
const near = (a: number, b: number, by = 1.5): boolean => Math.abs(a - b) <= by;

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
function dotsOf(line: TextLine, page: PageLetters): Pick<SeenLine, 'dotLeft' | 'dotRight'> {
  const dots = page.shapes.filter(({ rect: [x0, y0, x1, y1] }) => {
    const [w, h] = [x1 - x0, y1 - y0];
    const middle = (y0 + y1) / 2;
    return w >= line.size * 0.12 && w <= line.size * 0.8 && Math.abs(w - h) <= Math.max(w, h) * 0.35 && middle > line.y - line.size * 0.75 && middle < line.y + line.size * 0.05;
  });
  const away = (d: Shape): number => Math.max(line.x0 - d.rect[2], d.rect[0] - line.x1);
  const close = dots.filter((d) => away(d) > line.size * 0.1 && away(d) < line.size * 3);
  return { dotLeft: close.find((d) => d.rect[2] < line.x0) ?? null, dotRight: close.find((d) => d.rect[0] > line.x1) ?? null };
}
/** Where a line starts and ends with its bullet. */
const startOfLine = (s: SeenLine): number => Math.min(s.line.x0, s.dotLeft?.rect[0] ?? Infinity, s.bar?.rect[0] ?? Infinity);
const isListItem = (s: SeenLine): boolean => s.line.markerLeft > 0 || s.dotLeft !== null;

interface Edge extends Wall { readonly thin: boolean; readonly shape: Shape | null }

function wallsOf(page: PageLetters): readonly Edge[] {
  const out: Edge[] = [];
  const add = ([x0, y0, x1, y1]: Rect, shape: Shape | null): void => {
    if (y1 - y0 < 5) return;
    if (x1 - x0 <= 8) { out.push({ x: (x0 + x1) / 2, y0, y1, thin: true, shape }); return; }
    for (const x of [x0, x1]) if (x > page.width * 0.02 && x < page.width * 0.98) out.push({ x, y0, y1, thin: false, shape });
  };
  // A card with round corners is not a plain box, but it holds its text just the same.
  for (const s of page.shapes) if (s.plain || (s.rect[2] - s.rect[0] > 30 && s.rect[3] - s.rect[1] > 12)) add(s.rect, s);
  for (const p of page.pictures) add(p.rect, null);
  return out;
}

export function lookAt(pageIndex: number, page: PageLetters, items: readonly PlacedItem[], tables: readonly FoundTable[]): PageLook {
  const edges = wallsOf(page);
  const thin = edges.filter((e) => e.thin);
  const first = linesOf(page.letters, thin);
  const strips = new Map(first.map((l) => [l, stripsOf(l, page.shapes)] as const));
  const seen = first.map((line) => {
    const own = strips.get(line) ?? [];
    const middle = line.y - line.size * 0.3;
    const beside = edges.filter((e) => e.y0 <= middle && e.y1 >= middle && e.y1 - e.y0 >= line.size * 0.9 && !own.some((s) => near(s.rect[0], e.x, 1) || near(s.rect[2], e.x, 1)));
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
    return {
      ...s, signs: signsOf(line), strips: strips.get(line) ?? [], ...dotsOf(line, page),
      leftMates: others.filter((o) => starts.some((x) => near(o.line.x0, x)) && differs(o.line.x1, line.x1) && !fullLines.has(o.line)).length,
      rightMates: others.filter((o) => near(o.line.x1, line.x1) && differs(o.line.x0, line.x0)).length,
    };
  });
  return { pageIndex, page, lines, items, tables };
}

export function leanOf(looks: readonly PageLook[]): DirectionLean {
  const lines = looks.flatMap((l) => l.lines).filter(isArabicLine);
  return {
    left: lines.filter((s) => s.leftMates > 0 && s.rightMates === 0).length,
    right: lines.filter((s) => s.rightMates > 0 && s.leftMates === 0).length,
    wrongEnds: lines.filter((s) => (s.signs.closedRight && !s.signs.closedLeft) || isListItem(s)).length,
    rightEnds: lines.filter((s) => (s.signs.closedLeft && !s.signs.closedRight) || s.line.markerRight > 0 || s.dotRight !== null).length,
  };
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

/** Lines that belong to one paragraph, from top to bottom. */
function paragraphsOf(lines: readonly SeenLine[]): readonly (readonly SeenLine[])[] {
  const out: SeenLine[][] = [];
  const sorted = [...lines].sort((a, b) => a.line.y - b.line.y || a.line.x0 - b.line.x0);
  for (const s of sorted) {
    const { line } = s;
    const before = out.findLast((p) => {
      const last = p.at(-1);
      if (last === undefined || last.room.key !== s.room.key || (last.signs.arabic === 0) !== (s.signs.arabic === 0) || isListItem(s) || line.markerRight > 0 || s.dotRight !== null) return false;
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

/** What to do with one line. Several findings can add to it. */
interface LineWork { turn: boolean; brackets: boolean; signs: boolean; mirror: number | null }
export type PlannedFinding = DirectionFinding & { readonly apply: (work: PageWork) => void };
interface PageWork { readonly lines: Map<SeenLine, LineWork>; readonly turned: Set<number> }

const workOn = (work: PageWork, s: SeenLine): LineWork => {
  const now = work.lines.get(s) ?? { turn: false, brackets: false, signs: false, mirror: null };
  work.lines.set(s, now);
  return now;
};

export interface PagePlan extends PageMoves {
  /** Links and highlights on the page move with the words they lie on. */
  readonly areas: readonly { readonly from: Rect; readonly to: Rect; /** There is a word in it, not only a space. */ readonly words: boolean }[];
  readonly lines: ReadonlyMap<SeenLine, ReadonlyMap<number, number>>;
  readonly shapes: readonly Shape[];
}

function planOf(look: PageLook, chosen: readonly PlannedFinding[]): PagePlan {
  const work: PageWork = { lines: new Map(), turned: new Set() };
  for (const f of chosen) f.apply(work);
  const letters = new Map<number, number>();
  const drawings = new Map<number, number>();
  const areas: { from: Rect; to: Rect; words: boolean }[] = [];
  const lines = new Map<SeenLine, ReadonlyMap<number, number>>();
  const earlier = new Map<number, number>();
  const boxes = look.page.shapes.filter((o) => o.colour.startsWith('fill') && o.rect[2] - o.rect[0] > 3 && o.rect[3] - o.rect[1] > 3);
  for (const s of look.lines) {
    const todo = work.lines.get(s);
    const { line } = s;
    const mirror = todo?.mirror ?? null;
    const own = todo === undefined ? new Map<number, number>() : new Map(layOut(line, { turn: todo.turn, brackets: todo.brackets, signs: todo.signs, rightEdge: mirror === null ? null : (left) => mirror - left }).moves);
    // A cell of a turned table takes everything in it along.
    const table = s.table === null || !work.turned.has(s.table) ? undefined : look.tables[s.table];
    const middle = [(line.x0 + line.x1) / 2, line.y - line.size * 0.3] as const;
    const cell = table?.cells.find((c) => c.box !== undefined && middle[0] > c.box.x0 && middle[0] < c.box.x1 && middle[1] > c.box.y0 && middle[1] < c.box.y1)?.box;
    if (table !== undefined && cell !== undefined) {
      const by = table.box.x0 + table.box.x1 - cell.x1 - cell.x0;
      if (Math.abs(by) > 0.01) for (const c of [...line.clusters, ...line.loose]) for (const l of c.letters) own.set(l, (own.get(l) ?? 0) + by);
    }
    if (s.dotLeft !== null && mirror !== null) drawings.set(s.dotLeft.step, mirror - s.dotLeft.rect[0] - s.dotLeft.rect[2]);
    if (s.bar !== null && mirror !== null) drawings.set(s.bar.step, mirror - s.bar.rect[0] - s.bar.rect[2]);
    if (own.size === 0) continue;
    lines.set(s, own);
    for (const [l, by] of own) letters.set(l, by);
    // Words that move over a box painted after them would disappear under it.
    for (const c of line.clusters) {
      const letter = look.page.letters[c.letters[0] ?? -1];
      const by = own.get(c.letters[0] ?? -1) ?? 0;
      if (letter === undefined || by === 0 || c.kind === 'space') continue;
      const [y0, y1] = [c.y - c.size * 0.6, c.y];
      for (const o of boxes) {
        if (o.painted <= letter.painted || !meets([c.x0 + by, y0, c.x1 + by, y1], o.rect) || meets([c.x0, y0, c.x1, y1], o.rect)) continue;
        earlier.set(o.step, Math.min(earlier.get(o.step) ?? Infinity, letter.index));
      }
    }
    const shiftUnder = (x0: number, x1: number): readonly number[] => line.clusters.filter((c) => c.kind !== 'space' && (c.x0 + c.x1) / 2 > x0 && (c.x0 + c.x1) / 2 < x1).map((c) => own.get(c.letters[0] ?? -1) ?? 0);
    for (const strip of s.strips) {
      const by = stripShift(line, strip, own);
      if (by !== null && by !== 0) drawings.set(strip.step, by);
    }
    // Words that stood together may be apart now, so an area is moved in the pieces that stayed together.
    interface Piece { readonly x0: number; x1: number; readonly by: number; words: boolean }
    let piece: Piece | null = null;
    const pieces: Piece[] = [];
    for (const c of line.clusters) {
      const by = shiftUnder(c.x0, c.x1)[0] ?? own.get(c.letters[0] ?? -1) ?? 0;
      if (piece !== null && near(piece.by, by, 0.05)) piece.x1 = Math.max(piece.x1, c.x1);
      else { piece = { x0: c.x0, x1: c.x1, by, words: false }; pieces.push(piece); }
      if (c.kind !== 'space') piece.words = true;
    }
    const [, y0, , y1] = boxOf(line);
    for (const p of pieces) areas.push({ from: [p.x0, y0, p.x1, y1], to: [p.x0 + p.by, y0, p.x1 + p.by, y1], words: p.words });
  }
  return { letters, drawings, earlier, areas, lines, shapes: look.page.shapes };
}

/** How far an underline moves: with the words above it if they stay together, or null if they do not. */
function stripShift(line: TextLine, strip: Shape, moves: ReadonlyMap<number, number>): number | null {
  const [x0, , x1] = strip.rect;
  const over = line.clusters.filter((c) => c.kind !== 'space' && (c.x0 + c.x1) / 2 > x0 && (c.x0 + c.x1) / 2 < x1);
  if (over.length === 0) return 0;
  const by = over.map((c) => moves.get(c.letters[0] ?? -1) ?? 0);
  const [least, most] = [Math.min(...by), Math.max(...by)];
  if (most - least < 0.1) return most;
  // Under the whole line it goes where the whole line goes.
  const words = line.clusters.filter((c) => c.kind !== 'space');
  if (over.length < words.length) return null;
  const end = (side: 'min' | 'max', moved: boolean): number => Math[side](...words.map((c) => (side === 'min' ? c.x0 : c.x1) + (moved ? moves.get(c.letters[0] ?? -1) ?? 0 : 0)));
  return end('max', true) - end('max', false);
}

/** The words of a line in reading order, once its letters stand where the plan puts them. */
function wordsAfter(look: PageLook, s: SeenLine, moves: ReadonlyMap<number, number>): string {
  const { line } = s;
  const letters = line.clusters.map((c) => ({ x: c.x0, by: moves.get(c.letters[0] ?? -1) ?? 0 }));
  const pieces: PlacedPiece[] = look.items
    .filter((it) => Math.abs(it.y - line.y) < line.size * 0.45 && it.x + it.width / 2 > line.x0 - 1 && it.x + it.width / 2 < line.x1 + 1 && !/^[\uE000-\uF8FF\uFFFD\u2022\u25CF\u25AA]$/.test(it.text.trim()))
    .map((it) => {
      const at = letters.reduce((a, b) => (Math.abs(b.x - it.x) < Math.abs(a.x - it.x) ? b : a), { x: Infinity, by: 0 });
      return { x: it.x + at.by, width: it.width, fontSize: it.size, str: it.text };
    });
  return readPlacedLine(pieces, true).replace(/\uFFFD+/g, '').trim();
}

const LONGEST_TEXT = 160;
const shortened = (text: string): string => (text.length <= LONGEST_TEXT ? text : `${text.slice(0, LONGEST_TEXT).replace(/\s+\S*$/u, '')}…`);

interface Draft {
  readonly key: string;
  readonly kinds: readonly DirectionKind[];
  readonly lines: readonly SeenLine[];
  readonly level: DirectionFinding['level'];
  readonly reason: DirectionReason | null;
  readonly apply: (work: PageWork) => void;
}

/**
 * The line in the middle between the left and the right: what stands at x goes to mirror − x. In a cell
 * or a card that is its own middle. On the open page it is the middle between the margins.
 */
function mirrorOf(look: PageLook, room: Room): number {
  const { width } = look.page;
  const inRoom = look.lines.filter((s) => s.room.key === room.key);
  const start = Math.min(...inRoom.map(startOfLine));
  const end = Math.max(...inRoom.map((s) => s.line.x1));
  if (room.leftWall && room.rightWall) return room.left + room.right;
  const open = look.lines.filter((s) => !s.room.leftWall && !s.room.rightWall);
  const margin = Math.min(...open.flatMap((s) => [startOfLine(s), width - s.line.x1]), width * 0.12);
  if (!room.leftWall && !room.rightWall) {
    // The widest text shows where the right margin really is.
    const off = end - (width - start);
    return width + (Math.abs(off) <= width * 0.04 ? off : 0);
  }
  if (room.leftWall) return width - Math.max(start - room.left, Math.min(margin, width * 0.08)) + start;
  return room.right - Math.min(start, 24) + start;
}

/** Everything that is wrong on a page. `whole` says how the rest of the file leans. */
export function findOnPage(look: PageLook, whole: DirectionLean): readonly PlannedFinding[] {
  const drafts: Draft[] = [];
  const pageLean = leanOf([look]);
  const mirrors = new Map<string, number>();
  const mirrorIn = (room: Room): number => {
    const known = mirrors.get(room.key) ?? mirrorOf(look, room);
    mirrors.set(room.key, known);
    return known;
  };
  const leansLeft = pageLean.left + pageLean.right > 0 ? pageLean.left > pageLean.right : whole.left > whole.right;
  const inCells = new Map<number, { readonly lines: SeenLine[]; readonly apply: Draft['apply'][]; readonly kinds: Set<DirectionKind> }>();

  paragraphsOf(look.lines).forEach((paragraph, number) => {
    const [first] = paragraph;
    const last = paragraph.at(-1);
    if (first === undefined || last === undefined) return;
    const arabic = paragraph.filter(isArabicLine);
    if (arabic.length * 2 <= paragraph.length) return;

    // --- which way was it laid out?
    const listItem = isListItem(first);
    const wrongEnd = last.signs.closedRight && !last.signs.closedLeft;
    const rightEnd = last.signs.closedLeft && !last.signs.closedRight;
    const leader = paragraph.some((s) => s.signs.leader);
    let turn = listItem || wrongEnd || leader;

    // --- does it start on the left?
    const size = first.line.size;
    const inTheWay = look.lines.filter((o) => !paragraph.includes(o) && o.room.key === first.room.key && o.line.x0 >= Math.max(...paragraph.map((s) => s.line.x1)) - 1 && paragraph.some((s) => Math.abs(s.line.y - o.line.y) < Math.max(size, o.line.size) * 0.9));
    const family = look.lines.filter((o) => o.room.key === first.room.key && (near(o.line.x0, first.line.x0) || near(o.line.x0, last.line.x0)));
    const longest = Math.max(...paragraph.map((s) => s.line.x1));
    const openRoom = !first.room.leftWall && !first.room.rightWall;
    // The right column of a page, or a left one with another beside it, ends where its own text ends.
    const farColumn = openRoom && family.length >= 2 && mirrorIn(first.room) - first.line.x0 < longest - size;
    const columnEnd = Math.max(...family.map((s) => s.line.x1));
    const margin = farColumn ? mirrorIn(first.room) - Math.min(...look.lines.filter((s) => s.room.key === first.room.key).map(startOfLine)) : 0;
    const mirror = farColumn && inTheWay.length === 0
      ? first.line.x0 + (margin - columnEnd < look.page.width * 0.1 ? Math.max(margin, columnEnd) : columnEnd)
      : inTheWay.length > 0 ? first.line.x0 + (family.length >= 3 ? columnEnd : longest) : mirrorIn(first.room);
    const free = Math.max(...paragraph.map((s) => mirror - s.line.x0 - s.line.x1));
    const mates = paragraph.reduce((n, s) => ({ left: n.left + s.leftMates, right: n.right + s.rightMates }), { left: 0, right: 0 });
    const ownSides = paragraph.length > 1 && paragraph.every((s) => near(s.line.x1, first.line.x1)) && !paragraph.every((s) => near(s.line.x0, first.line.x0));
    const centred = paragraph.length > 1 && paragraph.every((s) => near(s.line.x0 + s.line.x1, first.line.x0 + first.line.x1, 3)) && !paragraph.every((s) => near(s.line.x0, first.line.x0));
    let side: 'yes' | 'maybe' | 'no' = 'no';
    if (free > Math.max(size * 0.8, 5) && !ownSides && !centred) {
      const proven = listItem || wrongEnd;
      // A line alone may be centred in a box that cannot be seen. At the left margin it is not.
      const start = Math.min(...paragraph.map(startOfLine));
      const leftmost = Math.min(...look.lines.filter((s) => s.room.key === first.room.key).map(startOfLine));
      const atMargin = near(start, leftmost, 3) && (first.room.leftWall || first.room.rightWall || start < look.page.width * 0.2);
      const ragged = paragraph.length > 1 && paragraph.every((s) => near(s.line.x0, first.line.x0)) && !paragraph.every((s) => near(s.line.x1, first.line.x1, size * 2));
      if (mates.right > mates.left && !proven) side = 'no';
      else if (listItem || leansLeft) side = listItem || mates.left > 0 || atMargin ? 'yes' : wrongEnd ? 'maybe' : 'no';
      else if (wrongEnd) side = (mates.left > 0 || pageLean.right === 0) && atMargin ? 'yes' : atMargin ? 'maybe' : 'no';
      // On a page that is right, a date or a signature on the left is meant to be there. A whole paragraph is not.
      else if (ragged) side = 'maybe';
      else if (pageLean.left + pageLean.right + whole.left + whole.right === 0 && atMargin && free > look.page.width * 0.2) side = 'maybe';
    }

    const mixed = paragraph.some((s) => turnsDifferently(s.line));
    let unsureTurn = false;
    if (!turn && !rightEnd && mixed && side === 'yes') {
      const votes = pageLean.wrongEnds + pageLean.rightEnds > 0 ? pageLean : whole;
      const natural = (way: 'left' | 'right'): number => paragraph.filter((s) => s.signs.natural === way).length;
      if (votes.wrongEnds > votes.rightEnds) turn = true;
      // Arabic stands on the left when nobody said that it is Arabic, and then its lines are laid out from the left too.
      else if (votes.rightEnds === 0) { if (natural('right') > natural('left')) unsureTurn = true; else turn = true; }
    }
    // A mark typed before a paragraph of several lines belongs at the end of its last line.
    const strayMark = !turn && paragraph.length > 1 && first.signs.closedRight && !first.signs.closedLeft && !rightEnd && side !== 'yes';

    const key = String(number);
    const kinds: DirectionKind[] = [];
    const reorders = turn && mixed;
    if (reorders) kinds.push('order');
    if (side === 'yes') kinds.push('side');
    if (listItem) kinds.push('bullet');
    if (kinds.length > 0) {
      const clean = !turn || paragraph.every((s) => layOut(s.line, { turn: true, brackets: true, signs: false, rightEdge: null }).clean);
      const apply = (work: PageWork): void => {
        for (const s of paragraph) {
          const w = workOn(work, s);
          // A line that shows by itself that it is right stays in its order.
          const wrong = turn && !(s.signs.closedLeft && !s.signs.closedRight);
          w.turn ||= wrong;
          w.brackets ||= wrong;
          if (side === 'yes' || listItem) w.mirror = mirror;
        }
      };
      const held = clean ? null : 'lone-bracket';
      // The text of a table is one thing to decide, not one for every cell.
      if (first.table !== null && held === null) {
        const group = inCells.get(first.table) ?? { lines: [], apply: [], kinds: new Set<DirectionKind>() };
        group.lines.push(...paragraph);
        group.apply.push(apply);
        for (const k of kinds) group.kinds.add(k);
        inCells.set(first.table, group);
      } else drafts.push({ key: `p${key}`, kinds, lines: paragraph, level: held === null ? 'fix' : 'look', reason: held, apply });
    }
    if (side === 'maybe') drafts.push({ key: `m${key}`, kinds: ['side'], lines: paragraph, level: 'choice', reason: 'your-choice', apply: (work) => { for (const s of paragraph) workOn(work, s).mirror = mirror; } });
    if (unsureTurn) drafts.push({ key: `o${key}`, kinds: ['order'], lines: paragraph, level: 'choice', reason: 'your-choice', apply: (work) => { for (const s of paragraph) { const w = workOn(work, s); w.turn = true; w.brackets = true; } } });
    if (strayMark) drafts.push({ key: `e${key}`, kinds: ['order'], lines: [first], level: 'look', reason: 'your-choice', apply: () => { /* only shown */ } });
    paragraph.forEach((s, i) => {
      if (!turn && reversedBrackets(s.line).length > 0) drafts.push({ key: `b${key}.${String(i)}`, kinds: ['brackets'], lines: [s], level: 'fix', reason: null, apply: (work) => { workOn(work, s).brackets = true; } });
      const signs = misplacedSigns(s.line);
      if (signs.length > 0) {
        const certain = signs.every((o) => o.certain);
        drafts.push({ key: `s${key}.${String(i)}`, kinds: ['sign'], lines: [s], level: certain ? 'fix' : 'choice', reason: certain ? null : 'your-choice', apply: (work) => { workOn(work, s).signs = true; } });
      }
    });
  });

  for (const [table, group] of inCells) {
    // A number alone in its cell follows the words of the table.
    const moved = new Set(group.lines);
    for (const s of look.lines) {
      if (s.table !== table || moved.has(s) || s.signs.arabic + s.signs.latin > 0 || !s.line.clusters.some((c) => c.kind === 'digit') || !group.kinds.has('side')) continue;
      const mirror = s.room.left + s.room.right;
      if (!s.room.leftWall || !s.room.rightWall || mirror - s.line.x0 - s.line.x1 < s.line.size * 0.5) continue;
      group.lines.push(s);
      group.apply.push((work) => { workOn(work, s).mirror = mirror; });
    }
    drafts.push({ key: `c${String(table)}`, kinds: [...group.kinds].map((k) => (k === 'side' ? 'cells' : k)), lines: group.lines, level: 'fix', reason: null, apply: (work) => { for (const apply of group.apply) apply(work); } });
  }
  look.tables.forEach((table, i) => {
    const lines = look.lines.filter((s) => s.table === i);
    const start = startOf(look, table, lines);
    if (start === null) return;
    const fits = canTurn(look, table);
    drafts.push({
      key: `t${String(i)}`, kinds: ['table'], lines, level: !fits ? 'look' : start === 'sure' ? 'fix' : 'choice',
      reason: !fits ? 'uneven-columns' : start === 'sure' ? null : 'your-choice', apply: (work) => { work.turned.add(i); },
    });
  });
  return settle(look, drafts);
}

/** Turns drafts into findings, and sets aside those that would run into something. */
function settle(look: PageLook, drafts: readonly Draft[]): readonly PlannedFinding[] {
  let findings = drafts.map((d): PlannedFinding => ({
    id: `${String(look.pageIndex)}-${d.key}`, pageIndex: look.pageIndex, kinds: d.kinds, level: d.level, reason: d.reason, apply: d.apply, text: '',
    box: areaOnPage(look, d.lines.map((s) => boxOf(s.line))),
  }));
  const setAside = (d: Draft, reason: DirectionReason): void => {
    const i = drafts.indexOf(d);
    findings = findings.map((f, k) => (k === i ? { ...f, level: 'look', reason } : f));
  };
  const touching = (moved: ReadonlyMap<SeenLine, ReadonlyMap<number, number>>, s: SeenLine): Rect => {
    const by = moved.get(s);
    const own = s.line.clusters.filter((c) => c.kind !== 'space');
    const at = (c: (typeof own)[number]): number => by?.get(c.letters[0] ?? -1) ?? 0;
    const [, y0, , y1] = boxOf(s.line);
    return [Math.min(...own.map((c) => c.x0 + at(c))), y0, Math.max(...own.map((c) => c.x1 + at(c))), y1];
  };
  for (let round = 0; round < 6; round += 1) {
    const active = findings.filter((f) => f.level === 'fix');
    const plan = planOf(look, active);
    const problem = drafts.find((d, i) => findings[i]?.level === 'fix' && d.lines.some((s) => {
      const by = plan.lines.get(s);
      if (by === undefined) return false;
      const shared = s.strips.some((strip) => stripShift(s.line, strip, by) === null || (stripShift(s.line, strip, by) !== 0 && (strip.unit === null || look.page.shapes.some((o) => o.step === strip.step && !s.strips.includes(o)))));
      if (shared) return true;
      const companions = [s.dotLeft, s.bar].filter((o) => o !== null && plan.drawings.has(o.step));
      if (companions.some((c) => c !== null && (c.unit === null || look.page.shapes.some((o) => o.step === c.step && o !== c)))) return true;
      // A bar beside several lines moves only if all of them do.
      if (s.bar !== null && plan.drawings.has(s.bar.step) && look.lines.some((o) => o.bar === s.bar && !plan.lines.has(o))) return true;
      const now = touching(plan.lines, s);
      const before = boxOf(s.line);
      if (now[0] < -1 || now[2] > look.page.width + 1) return true;
      const within = (r: Rect, o: Rect): boolean => r[0] >= o[0] - 2 && r[2] <= o[2] + 2 && r[1] >= o[1] - 2 && r[3] <= o[3] + 2;
      if (s.table === null && look.page.shapes.some((o) => !s.strips.includes(o) && within(before, o.rect) && !within(now, o.rect))) return true;
      return look.lines.some((o) => o !== s && meets(now, touching(plan.lines, o), 1.5) && !meets(before, boxOf(o.line), 1.5)) ||
        look.page.pictures.some((p) => meets(now, p.rect, 2) && !meets(before, p.rect, 2));
    }));
    if (problem === undefined) break;
    const byDrawing = problem.lines.some((s) => s.strips.length > 0 || s.dotLeft !== null || s.bar !== null);
    setAside(problem, byDrawing ? 'drawing' : 'no-room');
  }
  // The words are shown as they will read, so every finding is read with its own correction in place.
  return findings.map((f, i) => {
    const plan = planOf(look, [...findings.filter((o) => o.level === 'fix' && !o.kinds.includes('table') && o !== f), f]);
    const lines = drafts[i]?.lines ?? [];
    const isTable = f.kinds.includes('table') || drafts[i]?.key.startsWith('c') === true;
    // Of a table the first row is enough, read from the side it will be read from.
    const top = Math.min(...lines.map((s) => s.line.y));
    const shown = isTable ? lines.filter((s) => s.line.y - top < s.line.size).sort((a, b) => (f.kinds.includes('table') ? a.line.x0 - b.line.x0 : b.line.x0 - a.line.x0)) : lines;
    const text = shown.map((s) => wordsAfter(look, s, plan.lines.get(s) ?? new Map())).filter((t) => t.length > 0).join(isTable ? ' · ' : ' ');
    return { ...f, text: shortened(text) };
  });
}

function areaOnPage(look: PageLook, boxes: readonly Rect[]): DirectionFinding['box'] {
  const { width, height } = look.page;
  const [x0, y0, x1, y1] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const part = (v: number): number => Math.min(1, Math.max(0, v));
  return { x: part(x0 / width), y: part(y0 / height), w: part((x1 - x0) / width), h: part((y1 - y0) / height) };
}

// --- Tables ------------------------------------------------------------------------------------------

function startOf(look: PageLook, table: FoundTable, lines: readonly SeenLine[]): 'sure' | 'maybe' | null {
  if (table.lines !== 'all' || table.edges.length < 3) return null;
  const rows = Array.from({ length: table.rows }, (_, row) => {
    const cells = table.cells.filter((c) => c.row === row).sort((a, b) => a.col - b.col);
    return cells.map((c) => {
      const box = c.box;
      if (box === undefined) return '';
      const inCell = lines.filter((s) => (s.line.x0 + s.line.x1) / 2 > box.x0 && (s.line.x0 + s.line.x1) / 2 < box.x1 && s.line.y > box.y0 && s.line.y < box.y1 + 1).sort((a, b) => a.line.y - b.line.y);
      return inCell.map((s) => wordsAfter(look, s, new Map())).join(' ').trim();
    });
  });
  const text = rows.flat().join(' ');
  if (!isArabicParagraph(text)) return null;
  const start = tableStart(rows);
  if (start !== null) return start === 'left' ? 'sure' : null;
  // Nothing in it tells. If its text stands on the left, it was probably made in a left-to-right document.
  const arabic = lines.filter(isArabicLine);
  const onLeft = arabic.filter((s) => s.line.x0 - s.room.left < (s.room.right - s.line.x1) * 0.6).length;
  return onLeft * 2 > arabic.length ? 'maybe' : null;
}

/** The table looks the same in a mirror, so its lines can stay and only the text changes places. */
function canTurn(look: PageLook, table: FoundTable): boolean {
  const middle = table.box.x0 + table.box.x1;
  const sameRow = (a: { readonly y0: number; readonly y1: number }, b: { readonly y0: number; readonly y1: number }): boolean => near(a.y0, b.y0, 2) && near(a.y1, b.y1, 2);
  const cells = table.cells.flatMap((c) => c.box ?? []);
  if (!cells.every((c) => cells.some((o) => sameRow(c, o) && near(o.x0, middle - c.x1, 2.5) && near(o.x1, middle - c.x0, 2.5)))) return false;
  if (look.page.pictures.map((p) => p.rect).some((p) => (p[0] + p[2]) / 2 > table.box.x0 && (p[0] + p[2]) / 2 < table.box.x1 && (p[1] + p[3]) / 2 > table.box.y0 && (p[1] + p[3]) / 2 < table.box.y1)) return false;
  // Text that runs over several cells cannot change places with one of them.
  if (look.lines.some((s) => s.line.y > table.box.y0 && s.line.y < table.box.y1 && table.edges.slice(1, -1).some((e) => s.line.x0 < e - 3 && s.line.x1 > e + 3) && !cells.some((c) => s.line.x0 > c.x0 - 2 && s.line.x1 < c.x1 + 2 && s.line.y > c.y0 && s.line.y < c.y1 + 1))) return false;
  const strips = new Set(look.lines.flatMap((s) => s.strips));
  const fills = look.page.shapes.filter((s) => s.colour.startsWith('fill') && !strips.has(s) && s.rect[2] - s.rect[0] > 6 && s.rect[3] - s.rect[1] > 6 && s.rect[0] > table.box.x0 - 3 && s.rect[2] < table.box.x1 + 3 && s.rect[1] > table.box.y0 - 3 && s.rect[3] < table.box.y1 + 3);
  return fills.every((s) => fills.some((o) => o.colour === s.colour && near(o.rect[0], middle - s.rect[2], 2.5) && near(o.rect[2], middle - s.rect[0], 2.5) && near(o.rect[1], s.rect[1], 2)));
}

export const planPage = planOf;
