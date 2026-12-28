import { PDFRef } from 'pdf-lib';
import type { Rect } from '../../inspection/pageCoverScan';
import type { Spelled } from './fileLetters';
import type { Cluster } from './lineLayout';
import type { NewSign, NewWord, PageMoves } from './moveInFile';
import { boxOf, isArabicLine, meets, near, paragraphsOf, type PageLook, type SeenLine } from './pageLook';

/**
 * Puts new words in the place of old ones. A new word is seldom exactly as wide as the old one, so the
 * line makes room for it as a text program would: the start of the line stays where it is, the words
 * after it move along, and only when there is no room left do the new letters get narrower or smaller.
 */

/** A stretch of letters that stand together, and what is written instead of them. */
export interface WordChange {
  /** The letters of the page that go, with their vowel marks. */
  readonly letters: readonly number[];
  readonly x0: number;
  readonly x1: number;
  readonly put: Spelled;
}
export interface LineChange {
  readonly line: SeenLine;
  readonly words: readonly WordChange[];
  /** The new letters come from another font, so they take the size of the words beside them. */
  readonly sameSize: boolean;
}

export interface ChangePlan extends PageMoves {
  readonly areas: readonly { readonly from: Rect; readonly to: Rect; readonly words: boolean }[];
  /** Lines that have no room for their new words, and stay as they are. */
  readonly full: ReadonlySet<SeenLine>;
}

/** The least that spaces between words and the letters themselves may shrink to, and the most they may grow to. */
const SPACE = { least: 0.62, most: 2.2 } as const;
const STRETCH = { least: 0.9, most: 1.1 } as const;
/** Letters that would come out smaller than this beside the rest of the text are not worth it. */
const SMALLEST = 0.82;

const refOf = (text: string): PDFRef => { const [object = 0, generation = 0] = text.split(' ').map(Number); return PDFRef.of(object, generation); };

/** A part of a line that moves as one: a new word, or what stays between two spaces. */
interface Item { readonly clusters: readonly Cluster[]; readonly change: WordChange | null; readonly x0: number; readonly x1: number; /** The gap on its right. */ readonly gap: number; readonly loose: boolean }

function itemsOf({ line, words }: LineChange): readonly Item[] {
  const changeOf = (c: Cluster): WordChange | null => words.find((w) => c.letters.some((l) => w.letters.includes(l))) ?? null;
  const seen = [...line.line.clusters].filter((c) => c.kind !== 'space').sort((a, b) => b.x0 - a.x0);
  const out: { clusters: Cluster[]; change: WordChange | null; x0: number; x1: number; gap: number; loose: boolean }[] = [];
  for (const c of seen) {
    const last = out.at(-1);
    const change = changeOf(c);
    const gap = last === undefined ? 0 : last.x0 - c.x1;
    const spaced = gap > c.size * 0.14;
    if (last !== undefined && last.change === change && (!spaced || change !== null)) { last.clusters.push(c); last.x0 = Math.min(last.x0, c.x0); continue; }
    out.push({ clusters: [c], change, x0: c.x0, x1: c.x1, gap, loose: spaced });
  }
  return out;
}

const naturalWidth = (item: Item, unitOf: (i: number) => number, scale: number): number => (item.change === null ? item.x1 - item.x0 : item.change.put.width * unitOf(item.change.letters[0] ?? -1) * scale);

interface Fit { readonly scale: number; readonly stretch: number; readonly space: number }

/** How to get a line into its room: spaces give first, then the letters a little, then their size. */
function fitOf(items: readonly Item[], room: number, scale: number, unitOf: (i: number) => number, exact: boolean): Fit | null {
  const fixed = items.reduce((n, it) => n + (it.change === null ? naturalWidth(it, unitOf, 1) : 0) + (it.loose ? 0 : it.gap), 0);
  const spaces = items.reduce((n, it) => n + (it.loose ? it.gap : 0), 0);
  const changed = items.reduce((n, it) => n + (it.change === null ? 0 : naturalWidth(it, unitOf, scale)), 0);
  const free = room - fixed - changed - spaces;
  if (free >= -0.05) {
    if (!exact || free < 0.05) return { scale, stretch: 1, space: 1 };
    const space = spaces === 0 ? 1 : Math.min(SPACE.most, 1 + free / spaces);
    const left = free - spaces * (space - 1);
    return { scale, stretch: changed === 0 ? 1 : Math.min(STRETCH.most, 1 + left / changed), space };
  }
  const space = spaces === 0 ? 1 : Math.max(SPACE.least, 1 + free / spaces);
  const over = -free - spaces * (1 - space);
  if (over <= 0.05) return { scale, stretch: 1, space };
  const stretch = Math.max(STRETCH.least, 1 - over / changed);
  if (changed * stretch <= changed - over + 0.05) return { scale, stretch, space };
  const smaller = (scale * (changed - over)) / (changed * STRETCH.least);
  return smaller >= SMALLEST * scale ? { scale: smaller, stretch: STRETCH.least, space } : null;
}

export function planChanges(look: PageLook, changes: readonly LineChange[]): ChangePlan {
  const { page } = look;
  const letters = new Map<number, number>();
  const writes = new Map<number, NewWord>();
  const removed = new Set<number>();
  const areas: { from: Rect; to: Rect; words: boolean }[] = [];
  const full = new Set<SeenLine>();
  const unitOf = (i: number): number => page.letters[i]?.unit ?? 1;
  const byLine = new Map(changes.map((c) => [c.line, c] as const));
  const taken = new Map(look.lines.map((s) => [s, boxOf(s.line)] as const));

  for (const paragraph of paragraphsOf(look.lines)) {
    const own = paragraph.flatMap((s) => byLine.get(s) ?? []);
    if (own.length === 0) continue;
    const start = Math.min(...paragraph.map((s) => s.line.x0));
    const plans = own.map((change) => {
      const { line: s } = change;
      const { line, room } = s;
      const items = itemsOf(change);
      const beside = items.filter((it) => it.change === null).flatMap((it) => it.clusters).filter((c) => c.kind === 'arabic');
      const size = page.letters[change.words[0]?.letters[0] ?? -1]?.size ?? line.size;
      const [first] = beside;
      const scale = change.sameSize && first !== undefined && first.size > size * 0.6 && first.size < size * 1.7 ? first.size / size : 1;
      const mates = look.lines.filter((o) => o !== s && o.room.key === s.room.key);
      const atBothEnds = s.rightMates > 0 && mates.filter((o) => near(o.line.x0, line.x0)).length > 1 && mates.some((o) => near(o.line.x1, line.x1) && near(o.line.x0, line.x0));
      const middle = (line.x0 + line.x1) / 2;
      const centred = !atBothEnds && s.rightMates === 0 && s.leftMates === 0 && (near(middle, page.width / 2, 2) || near(middle, (room.left + room.right) / 2, 2) || mates.some((o) => near((o.line.x0 + o.line.x1) / 2, middle, 1.5) && Math.abs(o.line.x0 - line.x0) > line.size));
      // Links, underlines and coloured strips are drawn for the old places: such a line keeps its own room.
      const bound = !isArabicLine(s) || s.strips.length > 0 || s.dotLeft !== null || s.line.markerLeft > 0;
      const edge = Math.min(line.x0, start, ...mates.map((o) => o.line.x0));
      const wall = room.leftWall ? room.left + line.size * 0.25 : Math.max(edge, page.width * 0.03);
      // Another text on the left ends the room too.
      const neighbour = Math.max(0, ...look.lines.filter((o) => o !== s && o.line.x1 <= line.x0 + 1 && meets([0, taken.get(o)?.[1] ?? 0, 1, taken.get(o)?.[3] ?? 0], [0, boxOf(line)[1], 1, boxOf(line)[3]], 1)).map((o) => o.line.x1 + line.size * 0.5));
      const left = bound || atBothEnds ? line.x0 : Math.min(line.x0, Math.max(wall, neighbour));
      const width = centred ? 2 * Math.min(middle - left, line.x1 - middle + Math.max(0, line.x0 - left)) : line.x1 - left;
      return { s, items, scale, centred, middle, exact: bound || atBothEnds, room: width };
    });
    // One size for the whole paragraph, so that its lines do not differ from each other.
    const smallest = Math.min(...plans.map((p) => { const fit = fitOf(p.items, p.room, p.scale, unitOf, p.exact); return fit === null ? 0 : fit.scale / p.scale; }));
    for (const p of plans) {
      const fit = smallest === 0 ? null : fitOf(p.items, p.room, p.scale * smallest, unitOf, p.exact);
      if (fit === null) { full.add(p.s); continue; }
      const { line } = p.s;
      const total = p.items.reduce((n, it) => n + (it.change === null ? naturalWidth(it, unitOf, 1) : naturalWidth(it, unitOf, fit.scale) * fit.stretch) + (it.loose ? it.gap * fit.space : it.gap), 0);
      let right = p.centred ? p.middle + total / 2 : line.x1;
      const [, y0, , y1] = boxOf(line);
      const moved: { from: number; by: number }[] = [];
      for (const it of p.items) {
        right -= it.loose ? it.gap * fit.space : it.gap;
        const width = it.change === null ? it.x1 - it.x0 : naturalWidth(it, unitOf, fit.scale) * fit.stretch;
        const x = right - width;
        if (it.change === null) {
          const by = x - it.x0;
          if (Math.abs(by) > 0.02) for (const c of it.clusters) for (const l of c.letters) letters.set(l, by);
          moved.push({ from: it.x0, by });
        } else {
          write(it.change, x, line.y, fit);
          moved.push({ from: it.x0, by: x - it.x0 });
        }
        areas.push({ from: [it.x0, y0, it.x1, y1], to: [x, y0, right, y1], words: true });
        right = x;
      }
      // Spaces go with the word on their right.
      for (const c of [...line.clusters, ...line.loose]) {
        if (c.kind !== 'space') continue;
        const by = moved.filter((m) => m.from >= c.x0 - 0.5).at(-1)?.by ?? 0;
        if (Math.abs(by) > 0.02) for (const l of c.letters) letters.set(l, by);
      }
    }
  }

  function write({ letters: old, put }: WordChange, x: number, y: number, fit: Fit): void {
    const main = old.filter((l) => (page.letters[l]?.width ?? 0) > 0);
    const at = (main.length > 0 ? main : old).reduce((a, b) => ((page.letters[b]?.x ?? 0) < (page.letters[a]?.x ?? 0) ? b : a));
    const anchor = page.letters[at];
    if (anchor === undefined) return;
    const [across, up] = [anchor.unit * fit.scale * fit.stretch, anchor.size * fit.scale];
    writes.set(at, {
      scale: fit.scale, stretch: fit.stretch,
      signs: put.signs.map((s): NewSign => ({ font: refOf(s.font), code: s.code, text: s.text, plain: s.plain ?? null, x: x + s.x * across, y: y - s.y * up, width: s.width })),
    });
    for (const l of old) if (l !== at) removed.add(l);
  }

  return { letters, carried: new Map(), drawings: new Map(), mirrored: new Map(), pictures: new Map(), shadows: new Map(), flipped: new Set(), earlier: new Map(), writes, removed, areas, full };
}

/** Writes whole lines anew. They start on the right, where Arabic starts. */
export function planLines(look: PageLook, lines: readonly { readonly line: SeenLine; readonly put: Spelled }[]): ChangePlan {
  const { page } = look;
  const writes = new Map<number, NewWord>();
  const removed = new Set<number>();
  const areas: { from: Rect; to: Rect; words: boolean }[] = [];
  const mine = new Set(lines.map((l) => l.line));
  for (const { line: s, put } of lines) {
    const { line, room } = s;
    const letters = [...line.clusters, ...line.loose].flatMap((c) => c.letters);
    const main = letters.filter((l) => (page.letters[l]?.width ?? 0) > 0);
    const at = (main.length > 0 ? main : letters).reduce((a, b) => ((page.letters[b]?.x ?? 0) < (page.letters[a]?.x ?? 0) ? b : a));
    const anchor = page.letters[at];
    if (anchor === undefined || put.width === 0) continue;
    const beside = look.lines.filter((o) => o !== s && Math.abs(o.line.y - line.y) < line.size * 0.8 && o.room.key === s.room.key);
    const start = Math.min(...look.lines.filter((o) => mine.has(o) && o.room.key === s.room.key).map((o) => o.line.x0));
    // A program that knew nothing of Arabic began every line on the left.
    const fromLeft = near(line.x0, start, 3) && s.rightMates <= s.leftMates && beside.every((o) => o.line.x1 < line.x0);
    const right = Math.min(page.width, fromLeft ? room.right - (line.x0 - room.left) : line.x1);
    const left = Math.max(room.left + 1, ...beside.filter((o) => o.line.x1 <= line.x0).map((o) => o.line.x1 + line.size * 0.4));
    const natural = put.width * anchor.unit;
    const share = Math.min(1, (right - left) / natural);
    const stretch = Math.max(share, STRETCH.least);
    const scale = share / stretch;
    const x = right - natural * share;
    writes.set(at, { scale, stretch, signs: put.signs.map((o): NewSign => ({ font: refOf(o.font), code: o.code, text: o.text, plain: o.plain ?? null, x: x + o.x * anchor.unit * share, y: line.y - o.y * anchor.size * scale, width: o.width })) });
    for (const l of letters) if (l !== at) removed.add(l);
    const [x0, y0, x1, y1] = boxOf(line);
    areas.push({ from: [x0, y0, x1, y1], to: [x, y0, right, y1], words: true });
  }
  return { letters: new Map(), carried: new Map(), drawings: new Map(), mirrored: new Map(), pictures: new Map(), shadows: new Map(), flipped: new Set(), earlier: new Map(), writes, removed, areas, full: new Set() };
}

/** Two plans for different lines of one page. */
export const together = (a: ChangePlan, b: ChangePlan): ChangePlan => ({
  ...a, letters: new Map([...a.letters, ...b.letters]), writes: new Map([...(a.writes ?? []), ...(b.writes ?? [])]), removed: new Set([...(a.removed ?? []), ...(b.removed ?? [])]), areas: [...a.areas, ...b.areas],
});

/** What has to be found when the page is read again. */
export interface ExpectedLetter { readonly char: string; /** Or this, for a letter that the file names by its shape. */ readonly plain: string | null; readonly x: number; readonly y: number; readonly size: number }

export function expectedLetters(look: PageLook, plan: ChangePlan): readonly ExpectedLetter[] {
  return look.page.letters.flatMap((l, i): ExpectedLetter[] => {
    const word = plan.writes?.get(i);
    if (word !== undefined) return word.signs.map((s) => ({ char: Array.from(s.text)[0] ?? '', plain: s.plain, x: s.x, y: s.y, size: l.size * word.scale }));
    if (plan.removed?.has(i) === true) return [];
    return [{ char: l.char, plain: null, x: l.x + (plan.letters.get(i) ?? 0), y: l.y, size: l.size }];
  });
}
