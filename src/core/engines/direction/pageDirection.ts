import type { Rect } from '../../inspection/pageCoverScan';
import type { DirectionFinding, DirectionKind, DirectionLean, DirectionReason } from '../../types.direction';
import { layOut, misplacedSigns, percentsOf, reversedBrackets, turnsDifferently, type TextLine } from './lineLayout';
import { pictureAfter, placeAfter, type PageMoves } from './moveInFile';
import { mirrorLayout, type LayoutShift } from './pageLayout';
import type { Shape } from './pageLetters';
import { boxOf, isArabicLine, isListItem, meets, near, paragraphsOf, startOfLine, wordsAfter, type PageLook, type Room, type SeenLine } from './pageLook';
import { cellAt, startOf, turnOf, type TableTurn } from './pageTables';

/**
 * Finds what is wrong with the Arabic on one page and works out how to put it right. The page itself is
 * not changed here: the result is a list of findings, and a plan that says where every letter goes.
 */

export function leanOf(looks: readonly PageLook[]): DirectionLean {
  const lines = looks.flatMap((l) => l.lines).filter(isArabicLine);
  const tables = looks.flatMap((l) => l.tables.map((t, i) => startOf(l, t, l.lines.filter((s) => s.table === i))));
  return {
    left: lines.filter((s) => s.leftMates > 0 && s.rightMates === 0).length,
    right: lines.filter((s) => s.rightMates > 0 && s.leftMates === 0).length,
    wrongEnds: lines.filter((s) => (s.signs.closedRight && !s.signs.closedLeft) || isListItem(s)).length,
    percentLeft: lines.reduce((n, s) => n + percentsOf(s.line).left, 0),
    percentRight: lines.reduce((n, s) => n + percentsOf(s.line).right, 0),
    tablesLeft: tables.filter((t) => t === 'left').length,
    tablesRight: tables.filter((t) => t === 'right').length,
    rightEnds: lines.filter((s) => (s.signs.closedLeft && !s.signs.closedRight) || s.line.markerRight > 0 || s.dotRight !== null).length,
  };
}

/** What to do with one line. Several findings can add to it. */
interface LineWork { turn: boolean; brackets: boolean; signs: boolean; mirror: number | null }
export type PlannedFinding = DirectionFinding & { readonly apply: (work: PageWork) => void };
interface PageWork { readonly lines: Map<SeenLine, LineWork>; readonly turned: Map<number, TableTurn>; /** Everything on the page changes sides. */ layout: boolean }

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
  /** Lines with a word whose letters would go to different places. */
  readonly torn: ReadonlySet<SeenLine>;
}

function planOf(look: PageLook, chosen: readonly PlannedFinding[]): PagePlan {
  const work: PageWork = { lines: new Map(), turned: new Map(), layout: false };
  for (const f of chosen) f.apply(work);
  const letters = new Map<number, number>();
  const carried = new Map<number, number>();
  const drawings = new Map<number, number>();
  const areas: { from: Rect; to: Rect; words: boolean }[] = [];
  const lines = new Map<SeenLine, ReadonlyMap<number, number>>();
  const earlier = new Map<number, number>();
  const flipped = new Set<number>();
  const mirrored = new Map<number, number>();
  const pictures = new Map<number, number>();
  const shadows = new Map<number, number>();
  const torn = new Set<SeenLine>();
  const boxes = look.shapes.filter((o) => o.colour.startsWith('fill') && o.rect[2] - o.rect[0] > 3 && o.rect[3] - o.rect[1] > 3);
  const ownMoves = new Map<SeenLine, Map<number, number>>();
  for (const s of look.lines) {
    const todo = work.lines.get(s);
    const { line } = s;
    const mirror = todo?.mirror ?? null;
    const move = todo === undefined ? null : layOut(line, { turn: todo.turn, brackets: todo.brackets, signs: todo.signs, rightEdge: mirror === null ? null : (left) => mirror - left });
    const own = new Map(move?.moves);
    for (const l of move?.flipped ?? []) flipped.add(l);
    // A cell of a turned table takes everything in it along.
    const table = s.table === null || !work.turned.has(s.table) ? undefined : look.tables[s.table];
    const cell = table === undefined ? undefined : cellAt(table, (line.x0 + line.x1) / 2, line.y - line.size * 0.3);
    if (table !== undefined && cell !== undefined) {
      const by = table.box.x0 + table.box.x1 - cell.x1 - cell.x0;
      if (Math.abs(by) > 0.01) for (const c of [...line.clusters, ...line.loose]) for (const l of c.letters) { own.set(l, (own.get(l) ?? 0) + by); carried.set(l, by); }
    }
    ownMoves.set(s, own);
    if (s.dotLeft !== null && mirror !== null) drawings.set(s.dotLeft.step, mirror - s.dotLeft.rect[0] - s.dotLeft.rect[2]);
    if (s.bar !== null && mirror !== null) drawings.set(s.bar.step, mirror - s.bar.rect[0] - s.bar.rect[2]);
  }
  // Where the parts of the page go when it is laid out from the right.
  const layout: LayoutShift | null = !work.layout ? null : mirrorLayout(look, (s) => {
    const xs = s.line.clusters.filter((c) => c.kind !== 'space').map((c) => { const by = ownMoves.get(s)?.get(c.letters[0] ?? -1) ?? 0; return [c.x0 + by, c.x1 + by] as const; });
    return [Math.min(...xs.map((x) => x[0])), Math.max(...xs.map((x) => x[1]))];
  });
  for (const [step, by] of layout?.drawings ?? []) drawings.set(step, by);
  for (const [step, axis] of layout?.mirrored ?? []) mirrored.set(step, axis);
  for (const [picture, by] of layout?.pictures ?? []) pictures.set(picture, by);
  for (const [picture, axis] of layout?.shadows ?? []) shadows.set(picture, axis);
  for (const [table, turn] of work.turned) {
    const more = layout?.tables.get(table) ?? 0;
    for (const [step, axis] of turn.mirrored) { drawings.delete(step); mirrored.set(step, axis + more); }
    for (const [step, by] of turn.drawings) drawings.set(step, by + more);
    for (const [picture, by] of turn.pictures) pictures.set(picture, by + more);
  }
  for (const s of look.lines) {
    const { line } = s;
    const own = ownMoves.get(s) ?? new Map<number, number>();
    const shift = layout?.lines.get(s) ?? 0;
    if (Math.abs(shift) > 0.01) {
      for (const c of [...line.clusters, ...line.loose]) for (const l of c.letters) { own.set(l, (own.get(l) ?? 0) + shift); carried.set(l, (carried.get(l) ?? 0) + shift); }
      for (const companion of [s.dotLeft, s.dotRight, s.bar]) if (companion !== null) drawings.set(companion.step, (drawings.get(companion.step) ?? 0) + shift);
    }
    if (own.size === 0) continue;
    lines.set(s, own);
    for (const [l, by] of own) letters.set(l, by);
    if (!holdsTogether(line, own)) torn.add(s);
    for (const c of line.clusters) {
      for (const l of c.letters) {
        const step = look.page.letters[l]?.outline ?? null;
        if (step === null || c.kind === 'space') continue;
        const by = own.get(l) ?? 0;
        if (!near(drawings.get(step) ?? by, by, 0.05) || look.page.shapes.some((o) => o.step === step && o.unit === null)) torn.add(s);
        drawings.set(step, by);
      }
    }
    // Words that move over a box painted after them would disappear under it.
    for (const c of line.clusters) {
      const letter = look.page.letters[c.letters[0] ?? -1];
      const by = own.get(c.letters[0] ?? -1) ?? 0;
      if (letter === undefined || by === 0 || c.kind === 'space') continue;
      const [y0, y1] = [c.y - c.size * 0.6, c.y];
      for (const o of boxes) {
        if (o.painted <= letter.painted || !meets([c.x0 + by, y0, c.x1 + by, y1], placeAfter(o.step, o.rect, { drawings, mirrored })) || meets([c.x0, y0, c.x1, y1], o.rect)) continue;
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
  for (const [i, by] of pictures) {
    const [x0, y0, x1, y1] = look.page.pictures[i]?.rect ?? [0, 0, 0, 0];
    areas.push({ from: [x0, y0, x1, y1], to: [x0 + by, y0, x1 + by, y1], words: true });
  }
  return { letters, carried, drawings, mirrored, pictures, shadows, flipped, earlier, areas, lines, torn, shapes: look.page.shapes };
}

/** Letters of one word and digits of one number stay beside each other, whatever moves. */
const holdsTogether = (line: TextLine, moves: ReadonlyMap<number, number>): boolean => line.clusters.every((c, i) => {
  const next = line.clusters[i + 1];
  if (next === undefined || c.kind !== next.kind || c.kind === 'space' || c.kind === 'mark' || next.x0 - c.x1 > c.size * 0.12) return true;
  return near(moves.get(c.letters[0] ?? -1) ?? 0, moves.get(next.letters[0] ?? -1) ?? 0, c.size * 0.1);
});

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

/** Everything that is wrong on a page. `whole` says how the rest of the file leans. Lines that are written anew are left out. */
export function findOnPage(look: PageLook, whole: DirectionLean, anew: ReadonlySet<SeenLine> = new Set()): readonly PlannedFinding[] {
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
    if (first === undefined || last === undefined || paragraph.some((s) => anew.has(s))) return;
    const arabic = paragraph.filter(isArabicLine);
    if (arabic.length * 2 <= paragraph.length) return;

    // --- which way was it laid out?
    const listItem = isListItem(first);
    const wrongEnd = last.signs.closedRight && !last.signs.closedLeft;
    const rightEnd = last.signs.closedLeft && !last.signs.closedRight;
    const leader = paragraph.some((s) => s.signs.leader);
    // "?حمد" at the start of a line may be about the sign itself. In a file whose lines end as they should, a person has to say.
    const endMark = last.line.clusters.at(-1)?.char ?? '';
    const aboutSign = wrongEnd && /[?,;!]/.test(endMark) && last.rightMates > last.leftMates && whole.rightEnds >= 5 && whole.rightEnds > whole.wrongEnds * 5;
    let turn = listItem || (wrongEnd && !aboutSign) || leader;

    // --- does it start on the left?
    const size = first.line.size;
    const inTheWay = look.lines.filter((o) => !paragraph.includes(o) && o.room.key === first.room.key && o.line.x0 >= Math.max(...paragraph.map((s) => s.line.x1)) - 1 && paragraph.some((s) => Math.abs(s.line.y - o.line.y) < Math.max(size, o.line.size) * 0.9));
    const family = look.lines.filter((o) => o.room.key === first.room.key && (near(o.line.x0, first.line.x0) || near(o.line.x0, last.line.x0)));
    const longest = Math.max(...paragraph.map((s) => s.line.x1));
    const openRoom = !first.room.leftWall && !first.room.rightWall;
    // The right column of a page, or a left one with another beside it, ends where its own text ends.
    const mates = paragraph.reduce((n, s) => ({ left: n.left + s.leftMates, right: n.right + s.rightMates }), { left: 0, right: 0 });
    const farColumn = openRoom && family.length >= 2 && mates.left >= mates.right && mirrorIn(first.room) - first.line.x0 < longest - size;
    const columnEnd = Math.max(...family.map((s) => s.line.x1));
    const margin = farColumn ? mirrorIn(first.room) - Math.min(...look.lines.filter((s) => s.room.key === first.room.key).map(startOfLine)) : 0;
    const mirror = farColumn && inTheWay.length === 0
      ? first.line.x0 + (margin - columnEnd < look.page.width * 0.1 ? Math.max(margin, columnEnd) : columnEnd)
      : inTheWay.length > 0 ? first.line.x0 + (family.length >= 3 ? columnEnd : longest) : mirrorIn(first.room);
    const free = Math.max(...paragraph.map((s) => mirror - s.line.x0 - s.line.x1));
    const ownMirror = Math.min(...paragraph.map(startOfLine)) + longest;
    const ownSides = paragraph.length > 1 && paragraph.every((s) => near(s.line.x1, first.line.x1)) && !paragraph.every((s) => near(s.line.x0, first.line.x0));
    const centred = paragraph.length > 1 && paragraph.every((s) => near(s.line.x0 + s.line.x1, first.line.x0 + first.line.x1, 3)) && !paragraph.every((s) => near(s.line.x0, first.line.x0));
    let side: 'yes' | 'maybe' | 'no' = 'no';
    const contents = paragraph.some((s) => s.signs.dotted) && !leader;
    if (free > Math.max(size * 0.8, 5) && !ownSides && !centred && !contents) {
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

    // An Arabic line under English ones that start at the same place may be part of an English page.
    const company = look.lines.filter((s) => s.room.key === first.room.key && !paragraph.includes(s) && s.signs.arabic + s.signs.latin > 2 && near(startOfLine(s), startOfLine(first), size));
    const mostlyEnglish = (list: readonly SeenLine[]): boolean => list.length > 0 && list.filter((s) => s.signs.arabic === 0).length * 2 > list.length;
    const amongEnglish = mostlyEnglish(company) || mostlyEnglish(look.lines.filter((s) => s.signs.arabic + s.signs.latin > 2));
    // "Lecture 4: التاء المربوطة" starts with English when it is read from the left.
    const startsEnglish = !wrongEnd && paragraph.every((s) => s.signs.natural === 'right');
    if (side === 'yes' && !listItem && (startsEnglish || (amongEnglish && whole.right >= whole.left))) { side = 'maybe'; turn = false; }

    const mixed = paragraph.some((s) => turnsDifferently(s.line));
    let unsureTurn = aboutSign && !turn && mixed;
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
      const apply = (work: PageWork): void => {
        for (const s of paragraph) {
          const w = workOn(work, s);
          // A line that shows by itself that it is right stays in its order.
          const wrong = turn && !(s.signs.closedLeft && !s.signs.closedRight);
          w.turn ||= wrong;
          w.brackets ||= wrong;
          if (side === 'yes') w.mirror = mirror;
          // A list that already stands on the right only takes its bullet to the other end.
          else if (listItem) w.mirror = ownMirror;
        }
      };
      // The text of a table is one thing to decide, not one for every cell.
      if (first.table !== null) {
        const group = inCells.get(first.table) ?? { lines: [], apply: [], kinds: new Set<DirectionKind>() };
        group.lines.push(...paragraph);
        group.apply.push(apply);
        for (const k of kinds) group.kinds.add(k);
        inCells.set(first.table, group);
      } else drafts.push({ key: `p${key}`, kinds, lines: paragraph, level: 'fix', reason: null, apply });
    }
    if (side === 'maybe') drafts.push({ key: `m${key}`, kinds: ['side'], lines: paragraph, level: 'choice', reason: 'your-choice', apply: (work) => { for (const s of paragraph) workOn(work, s).mirror = mirror; } });
    if (unsureTurn) drafts.push({ key: `o${key}`, kinds: ['order'], lines: paragraph, level: 'choice', reason: 'your-choice', apply: (work) => { for (const s of paragraph) { const w = workOn(work, s); w.turn = true; w.brackets = true; } } });
    if (strayMark) drafts.push({ key: `e${key}`, kinds: ['order'], lines: [first], level: 'look', reason: 'your-choice', apply: () => { /* only shown */ } });
    paragraph.forEach((s, i) => {
      if (!turn && reversedBrackets(s.line).length > 0) drafts.push({ key: `b${key}.${String(i)}`, kinds: ['brackets'], lines: [s], level: 'fix', reason: null, apply: (work) => { workOn(work, s).brackets = true; } });
      const signs = misplacedSigns(s.line);
      if (signs.length > 0 && (signs.some((o) => o.certain) || whole.percentRight < 3 || whole.percentLeft > 0)) {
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
    // Nothing in it tells, but all the other tables of the file start on the left.
    const likeOthers = start === 'unknown' && whole.tablesLeft >= 2 && whole.tablesRight === 0;
    if (start !== 'left' && start !== 'maybe' && !likeOthers) return;
    const turn = turnOf(look, table, lines);
    drafts.push({
      key: `t${String(i)}`, kinds: ['table'], lines, level: turn === null ? 'look' : start === 'left' ? 'fix' : 'choice',
      reason: turn === null ? 'uneven-columns' : start === 'left' ? null : 'your-choice', apply: (work) => { if (turn !== null) work.turned.set(i, turn); },
    });
  });
  const found = settle(look, drafts);
  return [...found, ...layoutFinding(look, found, leansLeft && found.some((f) => f.level === 'fix' && f.kinds.some((k) => k !== 'brackets' && k !== 'sign')))];
}

/** A page that was designed from the left can be turned around as a whole. Whether it should is for a person to say. */
function layoutFinding(look: PageLook, found: readonly PlannedFinding[], fromLeft: boolean): readonly PlannedFinding[] {
  const arabic = look.lines.filter(isArabicLine);
  if (!fromLeft || arabic.length * 2 < look.lines.length || arabic.length === 0) return [];
  const finding: PlannedFinding = {
    id: `${String(look.pageIndex)}-l`, pageIndex: look.pageIndex, kinds: ['layout'], level: 'choice', reason: 'your-choice', text: '', box: { x: 0, y: 0, w: 1, h: 1 }, apply: (work) => { work.layout = true; },
  };
  const before = planOf(look, found.filter((f) => f.level === 'fix'));
  const after = planOf(look, [...found.filter((f) => f.level === 'fix'), finding]);
  const at = (plan: PagePlan, s: SeenLine): Rect => {
    const by = plan.lines.get(s);
    const own = s.line.clusters.filter((c) => c.kind !== 'space').map((c) => ({ x0: c.x0 + (by?.get(c.letters[0] ?? -1) ?? 0), x1: c.x1 + (by?.get(c.letters[0] ?? -1) ?? 0) }));
    const [, y0, , y1] = boxOf(s.line);
    return [Math.min(...own.map((o) => o.x0)), y0, Math.max(...own.map((o) => o.x1)), y1];
  };
  const [was, is] = [look.lines.map((s) => at(before, s)), look.lines.map((s) => at(after, s))];
  const far = look.page.width * 0.04;
  // The page number and the title below a page are no layout.
  const moves = is.filter((r, i) => Math.abs(r[0] - (was[i]?.[0] ?? 0)) > far).length > 2 || [...after.pictures.values()].some((by) => Math.abs(by) > far);
  const clash = is.some((r, i) => r[0] < -1 || r[2] > look.page.width + 1 || is.some((o, k) => k > i && meets(r, o, 1.5) && !meets(was[i] ?? r, was[k] ?? o, 1.5)) ||
    look.page.pictures.some((p, k) => meets(r, pictureAfter(k, p.rect, after), 2) && !meets(was[i] ?? r, p.rect, 2)));
  return moves && !clash && after.torn.size === 0 ? [finding] : [];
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
      if (plan.torn.has(s)) return true;
      const shared = s.strips.some((strip) => stripShift(s.line, strip, by) === null || (stripShift(s.line, strip, by) !== 0 && (strip.unit === null || look.shapes.some((o) => o.step === strip.step && !s.strips.includes(o)))));
      if (shared) return true;
      const companions = [s.dotLeft, s.bar].filter((o) => o !== null && plan.drawings.has(o.step));
      if (companions.some((c) => c !== null && (c.unit === null || look.shapes.some((o) => o.step === c.step && o !== c)))) return true;
      // A bar beside several lines moves only if all of them do.
      if (s.bar !== null && plan.drawings.has(s.bar.step) && look.lines.some((o) => o.bar === s.bar && !plan.lines.has(o))) return true;
      // A frame would cut it off where it goes.
      if (s.line.clusters.some((c) => {
        const letter = look.page.letters[c.letters[0] ?? -1];
        if (letter === undefined || c.kind === 'space' || c.x0 < letter.frame[0] - 1 || c.x1 > letter.frame[1] + 1) return false;
        const to = (by.get(letter.index) ?? 0) - (plan.carried.get(letter.index) ?? 0);
        return c.x0 + to < letter.frame[0] - 1 || c.x1 + to > letter.frame[1] + 1;
      })) return true;
      const now = touching(plan.lines, s);
      const before = boxOf(s.line);
      if (now[0] < -1 || now[2] > look.page.width + 1) return true;
      const within = (r: Rect, o: Rect): boolean => r[0] >= o[0] - 2 && r[2] <= o[2] + 2 && r[1] >= o[1] - 2 && r[3] <= o[3] + 2;
      if (s.table === null && look.shapes.some((o) => !s.strips.includes(o) && within(before, o.rect) && !within(now, o.rect))) return true;
      return look.lines.some((o) => o !== s && meets(now, touching(plan.lines, o), 1.5) && !meets(before, boxOf(o.line), 1.5)) ||
        look.page.pictures.some((p) => meets(now, p.rect, 2) && !meets(before, p.rect, 2));
    }));
    if (problem === undefined) break;
    const byDrawing = problem.lines.some((s) => plan.torn.has(s) || s.strips.length > 0 || s.dotLeft !== null || s.bar !== null);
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
    const text = shown.map((s) => wordsAfter(look, s, plan.lines.get(s) ?? new Map(), plan.flipped)).filter((t) => t.length > 0).join(isTable ? ' · ' : ' ');
    return { ...f, text: shortened(text) };
  });
}

function areaOnPage(look: PageLook, boxes: readonly Rect[]): DirectionFinding['box'] {
  const { width, height } = look.page;
  const [x0, y0, x1, y1] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const part = (v: number): number => Math.min(1, Math.max(0, v));
  return { x: part(x0 / width), y: part(y0 / height), w: part((x1 - x0) / width), h: part((y1 - y0) / height) };
}

export const planPage = planOf;
