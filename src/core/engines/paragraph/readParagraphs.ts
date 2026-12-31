import { lettersOfSign } from '../direction/fileLetters';
import { textOf } from '../direction/brokenLines';
import type { Cluster, TextLine } from '../direction/lineLayout';
import type { PageLetters } from '../direction/pageLetters';
import { isArabicLine, near, type PageLook, type SeenLine } from '../direction/pageLook';
import { isBracket, mirrored, piecesOf, placeInLine, type Piece } from './readingOrder';
import { paragraphsAndCells } from './tableCells';

/** The paragraphs of a page as a person reads them, and for every word where its letters stand. */

/** A word, a number or a mark that is on the page. */
export interface OldPiece extends Piece {
  readonly clusters: readonly Cluster[];
  /** Which line of the paragraph it is on. */
  readonly line: number;
  /** A space after which a new line was begun on purpose. */
  readonly breaks: boolean;
  /** What a bracket looks like on the page. */
  readonly face: string | null;
  readonly x0: number;
  readonly x1: number;
}
export type Side = 'right' | 'left' | 'middle' | 'both';
export interface Paragraph {
  readonly lines: readonly SeenLine[];
  readonly rtl: boolean;
  readonly text: string;
  readonly pieces: readonly OldPiece[];
  readonly side: Side;
  /** Read again by the rules, its words stand where they stand now. */
  readonly certain: boolean;
  readonly readable: boolean;
}

const WORD_GAP = 0.14;
const JOINER_RX = /^['\u2019._\-@/:&+#%=~]$/;
const NUMBER_JOINER_RX = /^[.,:/\-\u2013\u066B\u066C]$/;
const PERCENT_RX = /^[%\u066A]$/;

interface Part { readonly kind: Piece['kind']; readonly clusters: readonly Cluster[] }
const gapAfter = (row: readonly Cluster[], i: number): number => { const [a, b] = [row[i], row[i + 1]]; return a === undefined || b === undefined ? Infinity : (b.x0 - a.x1) / Math.max(a.size, b.size); };

/** The parts of a line from left to right. A space is a part without letters. */
function partsOf(row: readonly Cluster[]): readonly Part[] {
  const out: Part[] = [];
  const solid = row.filter((c) => c.kind !== 'space');
  const together = (i: number): boolean => gapAfter(solid, i) < WORD_GAP && !row.some((c) => c.kind === 'space' && c.x0 >= (solid[i]?.x1 ?? 0) - 0.5 && c.x1 <= (solid[i + 1]?.x0 ?? 0) + 0.5);
  for (let i = 0; i < solid.length;) {
    const from = i;
    const first = solid[i];
    if (first === undefined) break;
    const next = (): Cluster | undefined => solid[i + 1];
    const isWordy = (c: Cluster | undefined): boolean => c?.kind === 'latin' || c?.kind === 'digit';
    let kind: Piece['kind'] = 'mark';
    if (first.kind === 'arabic') {
      kind = 'arabic';
      while (next()?.kind === 'arabic' && together(i)) i += 1;
    } else if (first.kind === 'latin') {
      kind = 'latin';
      while (together(i) && (isWordy(next()) || (JOINER_RX.test(next()?.char ?? '') && isWordy(solid[i + 2]) && together(i + 1)))) i += 1;
      while (together(i) && /^[+#]$/.test(next()?.char ?? '')) i += 1;
    } else if (first.kind === 'digit' || (PERCENT_RX.test(first.char) && next()?.kind === 'digit' && together(i))) {
      kind = 'number';
      while (together(i) && (next()?.kind === 'digit' || (NUMBER_JOINER_RX.test(next()?.char ?? '') && solid[i + 2]?.kind === 'digit' && together(i + 1)))) i += 1;
      if (!PERCENT_RX.test(first.char) && together(i) && PERCENT_RX.test(next()?.char ?? '')) i += 1;
    }
    out.push({ kind, clusters: solid.slice(from, i + 1) });
    if (i + 1 < solid.length && !together(i)) out.push({ kind: 'space', clusters: [] });
    i += 1;
  }
  return out;
}

/** A bracket is told by the way it faces, whatever the file calls it. */
const faceOf = (c: Cluster, text: string): string => {
  if (c.bracket === null || !isBracket(text)) return text;
  const opens = placeholderOpens(text);
  return (c.bracket === 'opens-right') === opens ? text : mirrored(text);
};
const placeholderOpens = (c: string): boolean => '([{«‹<﴾'.includes(c);

/** Some fonts have signs that the file has no name for beside a letter that has one. */
const named = (text: string): string => { const known = text.replace(/[\uFFFD\uE000-\uF8FF]/g, ''); return known.length > 0 ? known : text; };

interface Told { readonly text: string; readonly cluster: Cluster | null }

/** What a part says, sign by sign in reading order. */
function tell(page: PageLetters, part: Part, fromRight: boolean): readonly Told[] {
  if (part.kind === 'space') return [{ text: ' ', cluster: null }];
  if (part.kind === 'arabic') return [...part.clusters].reverse().map((cluster) => ({ text: named(textOf(page, cluster)), cluster }));
  const own = part.clusters.map((cluster): Told => {
    const letter = page.letters[cluster.letters[0] ?? -1];
    const text = letter?.own?.kind === 'digit' ? lettersOfSign(letter) : part.kind === 'mark' ? letter?.text ?? cluster.char : (letter?.text ?? cluster.char).normalize('NFKC');
    const face = part.kind === 'mark' ? faceOf(cluster, text) : text;
    return { text: fromRight && part.kind === 'mark' ? mirrored(face) : face, cluster };
  });
  const [first] = own;
  return part.kind === 'number' && first !== undefined && PERCENT_RX.test(first.text) ? [...own.slice(1), first] : own;
}

const balanced = (page: PageLetters, parts: readonly Part[]): boolean => {
  let open = 0;
  for (const p of parts) for (const t of p.kind === 'mark' ? tell(page, p, false) : []) if (isBracket(t.text)) { open += placeholderOpens(t.text) ? 1 : -1; if (open < 0) return false; }
  return open === 0;
};

/** The parts of a line in the order they are read. */
function readLine(page: PageLetters, parts: readonly Part[], rtl: boolean): readonly { readonly part: Part; readonly fromRight: boolean }[] {
  const out: { part: Part; fromRight: boolean }[] = [];
  const seen = rtl ? [...parts].reverse() : parts;
  // From here on a stretch in the other direction is looked for: an English name in an Arabic line, or the other way round.
  const other: Piece['kind'] = rtl ? 'latin' : 'arabic';
  const same: Piece['kind'] = rtl ? 'arabic' : 'latin';
  for (let i = 0; i < seen.length; i += 1) {
    const part = seen[i];
    if (part === undefined) continue;
    let end = -1;
    if (part.kind === other || (rtl && part.kind === 'number')) {
      for (let k = i; k < seen.length; k += 1) {
        const p = seen[k];
        if (p === undefined || p.kind === same || (rtl && p.kind === 'mark' && /[\u060C\u061B\u061F]/.test(p.clusters[0]?.char ?? ''))) break;
        if (p.kind === other && balanced(page, rtl ? seen.slice(i, k + 1).reverse() : seen.slice(i, k + 1))) end = k;
      }
    }
    if (end < 0) { out.push({ part, fromRight: rtl }); continue; }
    for (let k = end; k >= i; k -= 1) { const p = seen[k]; if (p !== undefined) out.push({ part: p, fromRight: !rtl }); }
    i = end;
  }
  return out;
}

const average = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

/** Which side the lines are lined up on. */
function sideOf(look: PageLook, lines: readonly SeenLine[], rtl: boolean): Side {
  const [first] = lines;
  if (first === undefined) return rtl ? 'right' : 'left';
  const same = (pick: (s: SeenLine) => number, list = lines): boolean => list.every((s) => near(pick(s), pick(list[0] ?? s), Math.max(1.5, s.line.size * 0.12)));
  const [left, right] = [(s: SeenLine): number => s.line.x0, (s: SeenLine): number => s.line.x1];
  const middle = (s: SeenLine): number => (s.line.x0 + s.line.x1) / 2;
  const start = rtl ? right : left;
  const end = rtl ? left : right;
  if (lines.length > 1) {
    const but = lines.slice(0, -1);
    // The first line may begin further in.
    const starts = same(start) || (lines.length > 2 && same(start, lines.slice(1)));
    if (starts && same(end, but) && (but.length > 1 || look.lines.filter((o) => !lines.includes(o) && o.room.key === first.room.key && near(end(o), end(first)) && near(start(o), start(first))).length > 2)) return 'both';
    if (starts) return rtl ? 'right' : 'left';
    if (same(end)) return rtl ? 'left' : 'right';
    return same(middle) ? 'middle' : rtl ? 'right' : 'left';
  }
  const mates = rtl ? first.rightMates : first.leftMates;
  const others = rtl ? first.leftMates : first.rightMates;
  if (mates > 0) return rtl ? 'right' : 'left';
  const { room } = first;
  const sameMiddle = look.lines.filter((o) => o !== first && o.room.key === room.key && near(middle(o), middle(first), 2) && Math.abs(o.line.x0 - first.line.x0) > first.line.size).length;
  const centred = (sameMiddle > 1 && others === 0) || near(middle(first), look.page.width / 2, 2) || (room.leftWall && room.rightWall && near(middle(first), average([room.left, room.right]), 2));
  if (centred) return 'middle';
  // Prices of about the same length have nearly all the same edges. The one that is longer shows which side counts.
  const onEnd = look.lines.filter((o) => o !== first && o.room.key === room.key && near(end(o), end(first), 0.7)).length;
  return others > 1 || (others === 1 && onEnd > 1) ? (rtl ? 'left' : 'right') : rtl ? 'right' : 'left';
}

/** Where lines end that begin where these do, in the same room. */
export function reachOf(look: PageLook, lines: readonly SeenLine[], rtl: boolean): { readonly start: number; readonly end: number } {
  const { page } = look;
  const [first] = lines;
  if (first === undefined) return { start: 0, end: 0 };
  const startOf = (s: SeenLine): number => (rtl ? s.line.x1 : s.line.x0);
  const endOf = (s: SeenLine): number => (rtl ? s.line.x0 : s.line.x1);
  const further = (a: number, b: number): number => (rtl ? Math.min(a, b) : Math.max(a, b));
  const starts = (lines.length > 1 ? lines.slice(1) : lines).map(startOf).sort((a, b) => a - b);
  const start = starts[Math.floor(starts.length / 2)] ?? startOf(first);
  const mates = look.lines.filter((o) => !lines.includes(o) && o.room.key === first.room.key && near(startOf(o), start, 2) && Math.abs(o.line.size - first.line.size) < first.line.size * 0.3);
  const { room } = first;
  const [roomStart, roomEnd] = rtl ? [room.right, room.left] : [room.left, room.right];
  // As far from the end of the room as the text is from its start.
  const inset = Math.min(Math.abs(roomStart - start), page.width * 0.2);
  const edge = room.leftWall && room.rightWall ? roomEnd + (rtl ? 1 : -1) * Math.max(2, Math.min(inset, Math.abs(roomStart - roomEnd) * 0.2)) : rtl ? Math.max(page.width - start, page.width * 0.04) : Math.min(page.width - start, page.width * 0.96);
  const reach = [...mates, ...lines].map(endOf).reduce(further);
  // Several lines of about the same length are as long as their column, whatever else is on the page.
  const lengths = lines.slice(0, -1).map((s) => Math.abs(endOf(s) - start));
  if (lengths.length > 1 && Math.min(...lengths) > Math.max(...lengths) * 0.8) return { start, end: Math.abs(reach - start) < Math.max(...lengths) * 1.12 ? reach : lines.map(endOf).reduce(further) };
  return { start, end: Math.abs(reach - start) >= Math.abs(edge - start) * 0.75 ? reach : further(edge, reach) };
}

const textIn = (page: PageLetters, line: TextLine, rtl: boolean): string => readLine(page, partsOf(line.clusters), rtl).flatMap(({ part, fromRight }) => tell(page, part, fromRight)).map((t) => t.text).join('');
/** Marks close the word before them. Read in the wrong direction, they stand before the next one. */
const closing = (text: string): number => (text.match(/[^\s.,:;!?\u060C\u061B\u061F][.,:;!?\u060C\u061B\u061F](?=\s|$)/gu) ?? []).length - (text.match(/(?<=\s|^)[.,:;!?\u060C\u061B\u061F](?=[\p{L}\p{N}])/gu) ?? []).length;

/** Which way a paragraph runs, and which way it was laid out: Arabic is sometimes put down from the left by mistake. */
function wayOf(page: PageLetters, lines: readonly SeenLine[]): { readonly rtl: boolean; readonly laidFromRight: boolean } {
  if (lines.every((s) => s.signs.arabic === 0)) return { rtl: false, laidFromRight: false };
  const arabic = lines.some(isArabicLine);
  const [right, left] = [true, false].map((rtl) => lines.reduce((n, s) => n + closing(textIn(page, s.line, rtl)), 0));
  if (right === undefined || left === undefined || right === left) return { rtl: arabic, laidFromRight: arabic };
  if (right > left) return { rtl: true, laidFromRight: true };
  // "Lecture 3: ..." begins with English and goes on in Arabic.
  const startsLatin = /^\W*\p{Script=Latin}/u.test(textIn(page, (lines[0] as SeenLine).line, false));
  return { rtl: arabic && !startsLatin, laidFromRight: false };
}

function readParagraph(look: PageLook, lines: readonly SeenLine[]): Paragraph {
  const { page } = look;
  const { rtl, laidFromRight } = wayOf(page, lines);
  const told: (Told & { readonly line: number })[] = [];
  let certain = true;
  lines.forEach((s, line) => {
    const parts = partsOf(s.line.clusters);
    const order = readLine(page, parts, laidFromRight);
    const again = placeInLine(order.map(({ part }): Piece => ({ kind: part.kind, text: part.kind === 'mark' ? tell(page, part, order.find((o) => o.part === part)?.fromRight ?? rtl).map((t) => t.text).join('') : part.clusters[0]?.char ?? ' ' })), rtl);
    const [now, then] = [parts.filter((p) => p.kind !== 'space'), again.map(({ index }) => order[index]?.part).filter((p) => p !== undefined && p.kind !== 'space')];
    if (now.some((p, i) => p !== then[i])) certain = false;
    if (line > 0) told.push({ text: ' ', cluster: null, line: line - 1 });
    for (const { part, fromRight } of order) for (const t of tell(page, part, fromRight)) told.push({ ...t, line });
  });
  const text = told.map((t) => t.text).join('');
  let at = 0;
  const owners = told.flatMap((t) => Array.from({ length: t.text.length }, () => t));
  const side = sideOf(look, lines, rtl);
  const reach = reachOf(look, lines, rtl);
  // Where the next word would have fitted on the line, somebody pressed Enter.
  const widest = side === 'middle' || side === (rtl ? 'left' : 'right') ? Math.max(...lines.map((s) => s.line.x1 - s.line.x0)) : Math.abs(reach.end - reach.start);
  const wordAfter = (line: number): number => {
    const parts = partsOf(lines[line]?.line.clusters ?? []);
    const seen = rtl ? [...parts].reverse() : parts;
    const word = seen.slice(0, Math.max(1, seen.findIndex((p) => p.kind === 'space')) || seen.length).flatMap((p) => p.clusters);
    return seen.some((p) => p.kind === 'space') ? Math.max(...word.map((c) => c.x1)) - Math.min(...word.map((c) => c.x0)) : (lines[line]?.line.x1 ?? 0) - (lines[line]?.line.x0 ?? 0);
  };
  const breakAfter = lines.map((s, i) => {
    if (i + 1 >= lines.length) return false;
    const used = side === 'middle' || side === (rtl ? 'left' : 'right') ? s.line.x1 - s.line.x0 : Math.abs((rtl ? s.line.x0 : s.line.x1) - reach.start);
    return used + wordAfter(i + 1) + s.line.size * 0.5 < widest;
  });
  const pieces = piecesOf(text).map((p): OldPiece => {
    const own = owners.slice(at, at + p.text.length);
    at += p.text.length;
    const clusters = [...new Set(own.flatMap((o) => o.cluster ?? []))];
    const line = own[0]?.line ?? 0;
    const ends = p.kind === 'space' && owners[at] !== undefined && owners[at]?.line !== line;
    return { ...p, clusters, line, breaks: ends && breakAfter[line] === true, face: p.kind === 'mark' && isBracket(p.text) && clusters[0]?.bracket != null ? faceOf(clusters[0], p.text) : null, x0: Math.min(...clusters.map((c) => c.x0)), x1: Math.max(...clusters.map((c) => c.x1)) };
  });
  const letters = text.replace(/\s/g, '');
  // A sign that belongs to two words could not be moved with both.
  const uses = pieces.flatMap((p) => p.clusters);
  const readable = letters.length > 0 && new Set(uses).size === uses.length && Array.from(letters).filter((c) => /[\uFFFD\uE000-\uF8FF]/.test(c)).length < letters.length * 0.2;
  return { lines, rtl, text: pieces.map((p) => (p.breaks ? '\n' : p.text)).join(''), pieces, side, certain, readable };
}

/** A line with words of both languages goes with lines of either. */
const alike = (a: SeenLine, b: SeenLine): boolean => (a.signs.arabic === 0) === (b.signs.arabic === 0) || [a, b].some((s) => s.signs.arabic > 0 && s.signs.latin > 0) || isArabicLine(a) === isArabicLine(b);

export const readParagraphs = (look: PageLook): readonly Paragraph[] =>
  paragraphsAndCells(look, alike).filter((lines) => lines.some((s) => s.line.clusters.some((c) => c.kind !== 'space'))).map((lines) => readParagraph(look, lines));
