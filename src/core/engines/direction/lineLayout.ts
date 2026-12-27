import { isArabicLetter } from './directionRules';
import type { Letter } from './pageLetters';

/**
 * One line of text as it stands on the page, and where its parts go when the line is read from right
 * to left. Nothing is guessed from the order in the file: only from what a person sees.
 *
 * A line laid out from left to right keeps every Arabic part in the right order inside itself, but puts
 * the parts one after the other from the left. Turning the order of the parts around is all it takes.
 */

type Kind = 'arabic' | 'latin' | 'digit' | 'space' | 'mark';

/** A letter with its dots and vowel marks. They move together. */
export interface Cluster {
  readonly letters: readonly number[];
  readonly x0: number;
  readonly x1: number;
  readonly y: number;
  readonly size: number;
  readonly kind: Kind;
  readonly char: string;
  readonly bracket: Letter['bracket'];
}

export interface TextLine {
  /** From left to right, without the spaces at both ends. */
  readonly clusters: readonly Cluster[];
  /** Spaces at the ends: they take part in nothing but have to go along. */
  readonly loose: readonly Cluster[];
  readonly x0: number;
  readonly x1: number;
  readonly y: number;
  readonly size: number;
  /** How many clusters at the left or at the right are a bullet or a number of a list. */
  readonly markerLeft: number;
  readonly markerRight: number;
}

const DIGIT_RX = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
const WESTERN_RX = /[0-9]/;
const LATIN_RX = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const ARABIC_MARK_RX = /[\u0640\p{M}]/u;
const END_MARK_RX = /^[.,:;!?\u060C\u061B\u061F\u06D4\u2026]$/;
const CLOSING_QUOTE_RX = /^["'\u201D\u2019\u201C]$/;
const BULLET_RX = /^[\u2022\u00B7\u25CF\u25CB\u25E6\u25AA\u25AB\u25A0\u25A1\u2023\u2043\u25BA\u25B6\u25C6\u2756\u27A2\u27A4\u2192\u2713\u2714\u00A7\uE000-\uF8FF\uFFFD]$/;
/** Symbol fonts often name their bullets with a code that means nothing. */
const isBullet = (c: Cluster): boolean => c.bracket === null && (BULLET_RX.test(c.char) || (c.kind === 'mark' && (c.char.codePointAt(0) ?? 32) < 32));
export const DASH_RX = /^[-*\u2013\u2014]$/;
const PERCENT_RX = /^[%\u066A\u2030]$/;
const SIGN_RX = /^[%\u066A\u2030+\-\u2212\u00B1]$/;
const PLUS_MINUS_RX = /^[+\-\u2212\u00B1]$/;
/** Holds a number, a code or an address together: "2026/12/21", "10.5", "C#". */
const NUMBER_JOINER_RX = /^[.,:/\\\-\u066B\u066C\u2013]$/;
const ADDRESS_SIGN_RX = /^[.\-_/=?&#%~:@+]$/;
const NAME_SIGN_RX = /^[#+@&_$°/\\~=%.\-*'\u2019]$/;

function kindOf(l: Letter): Kind {
  if (l.char.trim().length === 0) return 'space';
  if (DIGIT_RX.test(l.char)) return 'digit';
  if (isArabicLetter(l.char) || ARABIC_MARK_RX.test(l.char)) return 'arabic';
  return LATIN_RX.test(l.char) ? 'latin' : 'mark';
}

/**
 * Letters in rows. The baseline with the most text on it comes first and takes in what stands a little
 * higher or lower: raised numbers, bullets, and letters that some fonts set lower where they join.
 */
function rowsOf(letters: readonly Letter[]): readonly (readonly Letter[])[] {
  interface Row { readonly y: number; readonly size: number; readonly letters: Letter[]; readonly weight: number }
  const levels = new Map<number, Letter[]>();
  for (const l of letters) {
    const key = Math.round(l.y * 2);
    const level = levels.get(key);
    if (level === undefined) levels.set(key, [l]); else level.push(l);
  }
  const rows: Row[] = [];
  const near = new Map<number, Row[]>();
  const cellOf = (y: number): number => Math.floor(y / 8);
  const byWeight = [...levels.values()]
    .map((list): Row => ({ y: list[0]?.y ?? 0, size: Math.max(...list.map((l) => l.size)), letters: list, weight: list.reduce((n, l) => n + Math.max(l.width, 0.01), 0) }))
    .sort((a, b) => b.weight - a.weight || a.y - b.y);
  for (const level of byWeight) {
    const own: Letter[] = [];
    for (const l of level.letters) {
      let best: Row | undefined;
      for (let c = cellOf(l.y) - 4; c <= cellOf(l.y) + 4; c += 1) {
        for (const row of near.get(c) ?? []) {
          const away = Math.abs(row.y - l.y);
          if (away <= Math.max(row.size, l.size) * 0.42 && (best === undefined || away < Math.abs(best.y - l.y))) best = row;
        }
      }
      if (best === undefined) own.push(l); else best.letters.push(l);
    }
    if (own.length === 0) continue;
    const row: Row = { ...level, letters: own };
    rows.push(row);
    near.set(cellOf(row.y), [...(near.get(cellOf(row.y)) ?? []), row]);
  }
  return rows.map((r) => r.letters);
}

/** Fonts that give their letters no width, so that widths have to be read from the places. */
function fontsWithoutWidth(letters: readonly Letter[]): ReadonlySet<string> {
  const count = new Map<string, { all: number; none: number }>();
  for (const l of letters) {
    if (!/[\p{L}\p{N}]/u.test(l.char)) continue;
    const c = count.get(l.font) ?? { all: 0, none: 0 };
    c.all += 1;
    if (l.width < l.size * 0.01) c.none += 1;
    count.set(l.font, c);
  }
  return new Set([...count].filter(([, c]) => c.none > c.all * 0.6).map(([font]) => font));
}

type OpenCluster = Omit<Cluster, 'letters'> & { readonly letters: number[] };

function clustersOf(row: readonly Letter[], noWidth: ReadonlySet<string>): OpenCluster[] {
  interface Growing { readonly letters: number[]; x0: number; x1: number; readonly main: Letter; kind: Kind }
  const hasRoom = (l: Letter): boolean => l.width >= l.size * 0.01 || (noWidth.has(l.font) && !ARABIC_MARK_RX.test(l.char));
  const out: Growing[] = [];
  const inRow = [...row].sort((a, b) => a.x - b.x || b.width - a.width || a.index - b.index);
  const starts = inRow.filter(hasRoom).map((l) => l.x);
  for (const l of inRow.filter(hasRoom)) {
    // Text drawn twice at nearly the same place (a shadow, false bold) is one letter.
    const twin = out.findLast((c) => c.main.char === l.char && Math.abs(c.main.x - l.x) <= l.size * 0.12);
    if (twin !== undefined) { twin.letters.push(l.index); continue; }
    const next = starts.find((x) => x > l.x + l.size * 0.05) ?? Infinity;
    const width = l.width >= l.size * 0.01 ? l.width : Math.min(l.size * 0.6, next - l.x);
    out.push({ letters: [l.index], x0: l.x, x1: l.x + width, main: l, kind: kindOf(l) });
  }
  for (const l of inRow) {
    if (hasRoom(l)) continue;
    let [best, away] = [undefined as Growing | undefined, Infinity];
    for (const c of out) {
      const distance = Math.max(c.x0 - l.x, l.x - c.x1, 0) + (Math.abs(c.main.index - l.index) <= 2 ? 0 : l.size * 0.05);
      if (distance < away) [best, away] = [c, distance];
    }
    if (best !== undefined && away <= l.size) best.letters.push(l.index);
  }
  const done = out.map((c): OpenCluster => ({ letters: c.letters, x0: c.x0, x1: c.x1, y: c.main.y, size: c.main.size, kind: c.kind, char: c.main.char, bracket: c.main.bracket }));
  // A letter the file has no name for is of the kind of the letters it touches.
  return done.map((c, i) => {
    if (c.kind !== 'mark' || c.bracket !== null || !/[\uFFFD\uE000-\uF8FF]/.test(c.char)) return c;
    const touching = [done[i - 1], done[i + 1]].find((o) => o !== undefined && (o.kind === 'arabic' || o.kind === 'latin') && Math.max(o.x0 - c.x1, c.x0 - o.x1) < c.size * 0.12);
    return touching === undefined ? c : { ...c, kind: touching.kind };
  });
}

/** Vowel marks, also as signs of their own. Word gives them a width and sets them high above or below the line. */
const VOWEL_RX = /[\p{M}\uFE70-\uFE7F]/u;

function attachVowels(rows: readonly (readonly OpenCluster[])[], vowels: readonly Letter[]): void {
  for (const v of vowels) {
    const middle = v.x + v.width / 2;
    let [best, cost] = [undefined as OpenCluster | undefined, Infinity];
    for (const row of rows) {
      const [first] = row;
      if (first === undefined || Math.abs(first.y - v.y) > Math.max(first.size, v.size) * 1.6) continue;
      for (const c of row) {
        if (c.kind === 'space') continue;
        const beside = Math.max(c.x0 - middle, middle - c.x1, 0);
        const away = beside + Math.abs(c.y - v.y) * 0.3 + (c.letters.some((l) => Math.abs(l - v.index) <= 2) ? 0 : v.size * 0.08);
        if (beside <= v.size * 0.8 && away < cost) [best, cost] = [c, away];
      }
    }
    best?.letters.push(v.index);
  }
}

const gap = (a: Cluster, b: Cluster): number => b.x0 - a.x1;
const isLetterOrDigit = (c: Cluster | undefined): boolean => c !== undefined && (c.kind === 'arabic' || c.kind === 'latin' || c.kind === 'digit');

/** How many clusters at the start of a list item are its bullet or number. The list may be given from either side. */
function markerLength(fromSide: readonly Cluster[], side: 'left' | 'right'): number {
  const [first] = fromSide;
  if (first === undefined) return 0;
  const free = (n: number): boolean => {
    const [last, next] = [fromSide[n - 1], fromSide[n]];
    if (last === undefined || next === undefined || !fromSide.slice(n).some((c) => c.kind === 'arabic' || c.kind === 'latin')) return false;
    if (next.kind === 'space') return true;
    return (side === 'left' ? gap(last, next) : gap(next, last)) >= first.size * 0.25;
  };
  if ((isBullet(first) || DASH_RX.test(first.char) || (first.char === 'o' && fromSide.find((c, i) => i > 0 && c.kind !== 'space')?.kind === 'arabic')) && free(1)) return 1;
  const text = fromSide.slice(0, 5).map((c) => (c.bracket !== null ? ')' : c.char)).join('');
  // From the left: "1." and "أ)". From the right the same looks like ".1" on the page, so it reads "1." again from there.
  // "U-" is no number of a list: it is the first half of "U-Net".
  const number = /^(?:[0-9]{1,3}[.)\-:]|[\u0660-\u0669\u06F0-\u06F9]{1,3}[.)\-:]|\p{Script=Arabic}[.)-]|\p{Script=Latin}[.)])/u.exec(text);
  return number !== null && free(number[0].length) ? number[0].length : 0;
}

export interface Wall { readonly x: number; readonly y0: number; readonly y1: number }

export function linesOf(letters: readonly Letter[], walls: readonly Wall[]): readonly TextLine[] {
  const usable = letters.filter((l) => l.level && l.visible && l.size >= 2);
  const noWidth = fontsWithoutWidth(usable);
  const rows = rowsOf(usable.filter((l) => !VOWEL_RX.test(l.char))).map((row) => clustersOf(row, noWidth));
  attachVowels(rows, usable.filter((l) => VOWEL_RX.test(l.char)));
  return rows.flatMap((clusters) => {
    const parts: Cluster[][] = [];
    const words: Cluster[] = [];
    for (const c of clusters) {
      const last = words.at(-1);
      const middle = c.y - c.size * 0.3;
      const walled = last !== undefined && walls.some((w) => w.x > last.x1 - last.size * 0.2 && w.x < c.x0 + c.size * 0.2 && w.y0 <= middle && w.y1 >= middle);
      const part = parts.at(-1);
      if (c.kind === 'space') { (part ?? (parts[0] = [])).push(c); continue; }
      if (part === undefined || walled || (last !== undefined && c.x0 - last.x1 > Math.max(last.size, c.size) * 2)) {
        // A bullet may stand far from its text.
        const before = part?.filter((o) => o.kind !== 'space') ?? [];
        // A dash far away is an empty cell, not a bullet.
        const dash = before.length === 1 && DASH_RX.test(before[0]?.char ?? '');
        const bulletBefore = !walled && !dash && before.length > 0 && before.length <= 4 && last !== undefined && c.x0 - last.x1 < c.size * 6 && markerLength([...before, c], 'left') === before.length;
        const bulletHere = !walled && last !== undefined && before.length > 1 && c.x0 - last.x1 < c.size * 6 && isBullet(c);
        if (part === undefined || !(bulletBefore || bulletHere)) { parts.push([c]); words.push(c); continue; }
      }
      parts.at(-1)?.push(c);
      words.push(c);
    }
    return parts.flatMap((part) => {
      const from = part.findIndex((c) => c.kind !== 'space');
      const to = part.findLastIndex((c) => c.kind !== 'space');
      const [first, last] = [part[from], part[to]];
      if (first === undefined || last === undefined) return [];
      const own = part.slice(from, to + 1);
      const sizes = own.map((c) => c.size).sort((a, b) => a - b);
      const size = sizes[Math.floor(sizes.length / 2)] ?? first.size;
      const ys = own.map((c) => c.y).sort((a, b) => a - b);
      const [fromLeft, fromRight] = [markerLength(own, 'left'), markerLength([...own].reverse(), 'right')];
      // "١. قواعد العمل —" has its number on the right, so the dash is where the line ends.
      const markerLeft = fromRight > 1 && DASH_RX.test(first.char) ? 0 : fromLeft;
      return [{
        clusters: own, loose: [...part.slice(0, from), ...part.slice(to + 1)], x0: first.x0, x1: Math.max(...own.map((c) => c.x1)), y: ys[Math.floor(ys.length / 2)] ?? first.y, size,
        markerLeft, markerRight: markerLeft > 0 ? 0 : fromRight,
      }];
    });
  });
}

const bodyOf = (line: TextLine): readonly Cluster[] => {
  const body = line.clusters.slice(line.markerLeft, line.clusters.length - line.markerRight);
  const from = body.findIndex((c) => c.kind !== 'space');
  return from < 0 ? [] : body.slice(from, body.findLastIndex((c) => c.kind !== 'space') + 1);
};

export interface LineSigns {
  readonly arabic: number;
  readonly latin: number;
  /**
   * An Arabic sentence that mentions an English name seldom starts with it. "left": the line reads naturally
   * if it was laid out from the left. "right": if it was laid out from the right.
   */
  readonly natural: 'left' | 'right' | null;
  /** A full stop or comma closes the line on its right: it was laid out from the left. */
  readonly closedRight: boolean;
  /** It closes the line on its left, as it should. */
  readonly closedLeft: boolean;
  /** "Heading ....... 5" with the page number on the right. */
  readonly leader: boolean;
  /** A line of a table of contents reaches from side to side, whichever way it runs. */
  readonly dotted: boolean;
}

export function signsOf(line: TextLine): LineSigns {
  const body = bodyOf(line);
  const closes = (from: readonly Cluster[]): boolean => {
    const at = from.findIndex((c) => !CLOSING_QUOTE_RX.test(c.char) || c.kind !== 'mark');
    const [mark, next] = [from[at], from[at + 1]];
    if (mark === undefined || next === undefined || !END_MARK_RX.test(mark.char)) return false;
    let end = at + 1;
    while (from[end] !== undefined && END_MARK_RX.test(from[end]?.char ?? '')) end += 1;
    const last = from[end - 1];
    // "؟ هل وصل" has a space after the mark. "... يتبع" is something else.
    if (end === at + 1 && from[end]?.kind === 'space') return isLetterOrDigit(from.slice(end).find((c) => c.kind !== 'space'));
    const touching = from[end];
    if (last === undefined || touching === undefined || touching.kind === 'space' || Math.max(gap(last, touching), gap(touching, last)) > touching.size * 0.3) return false;
    // "![picture](address)" is the way of some plain texts to name a picture.
    if (mark.char === '!' && touching.char === '[') return false;
    return isLetterOrDigit(touching) || touching.bracket !== null || CLOSING_QUOTE_RX.test(touching.char) || PERCENT_RX.test(touching.char);
  };
  const text = body.map((c) => c.char).join('');
  /** ".2 النقطة": the full stop at the right end belongs to a number that stands first. */
  const numbered = (): boolean => {
    const back = [...body].reverse();
    const at = back.findIndex((c) => c.kind === 'digit');
    if (at < 1 || at > 3 || back.slice(0, at).some((c) => c.kind !== 'mark')) return false;
    const end = back.findIndex((c, i) => i > at && c.kind !== 'digit');
    return end > 0 && end - at <= 3 && back.slice(end).find((c) => c.kind === 'arabic' || c.kind === 'latin')?.kind === 'arabic';
  };
  const words = body.filter((c) => c.kind === 'arabic' || c.kind === 'latin');
  const [leftEnd, rightEnd] = [words[0]?.kind, words.at(-1)?.kind];
  const dots = /[.\u2026\u00B7_]{5,}|(?:[.\u00B7]\s){5,}/.exec(text);
  return {
    arabic: body.filter((c) => c.kind === 'arabic').length,
    latin: body.filter((c) => c.kind === 'latin').length,
    natural: leftEnd === rightEnd ? null : leftEnd === 'arabic' ? 'left' : 'right',
    // ".NET" at the start of an Arabic line looks the same.
    closedRight: closes([...body].reverse()) && !numbered() && !/(?:^|[^A-Za-z])NET\.$/.test(text),
    closedLeft: closes(body),
    dotted: dots !== null,
    leader: dots !== null && /^\s*[0-9\u0660-\u0669\u06F0-\u06F9]{1,4}$/.test(text.slice(dots.index + dots[0].length)) && body.slice(0, dots.index).some((c) => c.kind === 'arabic'),
  };
}

// --- The parts of a line ---------------------------------------------------------------------------

/** A stretch of a line, or a pair of brackets with what is in it. */
interface Node {
  readonly from: number;
  readonly to: number;
  readonly kind: Kind | 'dots';
  readonly inner: readonly Node[] | null;
}
interface Part { readonly from: number; readonly to: number; readonly inner: readonly Node[] | null; readonly sided: boolean }

type Faces = readonly Letter['bracket'][];

/** Which bracket closes which, by the way they face on the page. */
function pairsIn(faces: Faces): ReadonlyMap<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  faces.forEach((face, i) => {
    if (face === 'opens-right') open.push(i);
    if (face === 'opens-left') { const from = open.pop(); if (from !== undefined) pairs.set(from, i); }
  });
  return pairs;
}

function nodesOf(row: readonly Cluster[], pairs: ReadonlyMap<number, number>, from: number, to: number): readonly Node[] {
  const out: Node[] = [];
  for (let i = from; i <= to; i += 1) {
    const c = row[i];
    if (c === undefined) break;
    const close = pairs.get(i);
    if (close !== undefined && close <= to) {
      const inner = nodesOf(row, pairs, i + 1, close - 1);
      const has = (kind: Kind): boolean => row.slice(i + 1, close).some((o) => o.kind === kind);
      // Brackets with only a number in them follow the words beside them, as the number itself does.
      const kind = has('arabic') && has('latin') ? 'mark' : has('arabic') ? 'arabic' : has('latin') ? 'latin' : has('digit') ? 'digit' : 'mark';
      out.push({ from: i, to: close, kind, inner: has('arabic') && has('latin') ? inner : null });
      i = close;
      continue;
    }
    let dots = i;
    while (/^[.\u2026\u00B7_]$/.test(row[dots]?.char ?? '') || (dots > i && row[dots]?.kind === 'space' && /^[.\u00B7]$/.test(row[dots + 1]?.char ?? ''))) dots += 1;
    if (dots - i >= 5) { out.push({ from: i, to: dots - 1, kind: 'dots', inner: null }); i = dots - 1; continue; }
    out.push({ from: i, to: i, kind: c.kind, inner: null });
  }
  return out;
}

/** Joins the nodes that keep their order when the line is turned around. */
function partsOf(row: readonly Cluster[], nodes: readonly Node[]): readonly Part[] {
  const owner = new Array<number>(nodes.length).fill(-1);
  const strong = (n: Node | undefined): boolean => n !== undefined && n.inner === null && (n.kind === 'arabic' || n.kind === 'latin');
  let runs = 0;
  nodes.forEach((n, i) => {
    if (!strong(n) || owner[i] !== -1) return;
    let last = i;
    for (let j = i + 1; j < nodes.length; j += 1) {
      const next = nodes[j];
      if (next === undefined || next.kind === 'dots' || next.inner !== null || (strong(next) && next.kind !== n.kind)) break;
      if (strong(next)) last = j;
    }
    owner.fill(runs, i, last + 1);
    runs += 1;
  });
  const touchingNodes = (a: number, b: number): boolean => {
    const [p, q] = [row[nodes[Math.min(a, b)]?.to ?? -1], row[nodes[Math.max(a, b)]?.from ?? -1]];
    return p !== undefined && q !== undefined && p.kind !== 'space' && q.kind !== 'space' && gap(p, q) < q.size * 0.12;
  };
  /** A number beside a word goes with it, over a space at most. */
  const takeNumber = (at: number, step: 1 | -1, run: number): number => {
    let i = at + step;
    // In "الرقم: 5" and "نمو %50" the marks between the word and its number stay between them.
    if (step === -1) while (nodes[i]?.kind === 'mark' && owner[i] === -1 && nodes[i]?.inner === null && row[nodes[i]?.from ?? -1]?.bracket === null && touchingNodes(i, i - step)) i += step;
    while (nodes[i]?.kind === 'space' && owner[i] === -1) i += step;
    if (step === -1 && owner[i] === -1 && touchingNodes(i - 1, i) && SIGN_RX.test(row[nodes[i]?.from ?? -1]?.char ?? '')) i += step;
    if (nodes[i]?.kind !== 'digit' || owner[i] !== -1) return at;
    let end = i;
    for (let j = i + step; owner[j] === -1; j += step) {
      const n = nodes[j];
      if (n?.kind === 'digit') end = j;
      else if (n === undefined || !NUMBER_JOINER_RX.test(row[n.from]?.char ?? '')) break;
    }
    for (let j = at + step; j !== end + step; j += step) owner[j] = run;
    return end;
  };
  for (const kind of ['latin', 'arabic'] as const) {
    for (let run = 0; run < runs; run += 1) {
      let [from, to] = [owner.indexOf(run), owner.lastIndexOf(run)];
      if (nodes[from]?.kind !== kind) continue;
      to = takeNumber(to, 1, run);
      from = takeNumber(from, -1, run);
      if (kind !== 'latin') continue;
      // "C#", "@name" and "?x=1": what touches a name is part of it. A full stop after it is not.
      const touches = (a: number, b: number): boolean => { const [p, q] = [row[nodes[a]?.to ?? -1], row[nodes[b]?.from ?? -1]]; return p !== undefined && q !== undefined && gap(p, q) < q.size * 0.12; };
      const charAt = (i: number): string => row[nodes[i]?.from ?? -1]?.char ?? '';
      for (;;) {
        let next = to + 1;
        while (owner[next] === -1 && touches(next - 1, next) && ADDRESS_SIGN_RX.test(charAt(next))) next += 1;
        if (owner[next] !== -1 || nodes[next]?.kind !== 'digit' || !touches(next - 1, next)) break;
        owner.fill(run, to + 1, next + 1);
        to = next;
      }
      while (owner[to + 1] === -1 && touches(to, to + 1) && /^[#+°%/]$/.test(charAt(to + 1))) { to += 1; owner[to] = run; }
      while (from > 0 && owner[from - 1] === -1 && touches(from - 1, from) && NAME_SIGN_RX.test(charAt(from - 1))) { from -= 1; owner[from] = run; }
    }
  }
  // A number that belongs to no word stays in one piece too.
  nodes.forEach((n, i) => {
    if (n.kind !== 'digit' || owner[i] !== -1) return;
    let last = i;
    for (let j = i + 1; owner[j] === -1; j += 1) {
      if (nodes[j]?.kind === 'digit') last = j;
      else if (!NUMBER_JOINER_RX.test(row[nodes[j]?.from ?? -1]?.char ?? '')) break;
    }
    owner.fill(runs, i, last + 1);
    runs += 1;
  });
  const parts: Part[] = [];
  nodes.forEach((n, i) => {
    const last = parts.at(-1);
    const own = owner[i] ?? -1;
    if (last !== undefined && own !== -1 && own === owner[i - 1]) parts[parts.length - 1] = { ...last, to: n.to };
    else parts.push({ from: n.from, to: n.to, inner: own === -1 ? n.inner : null, sided: own === -1 && row[n.from]?.bracket !== null && n.from === n.to });
  });
  return parts;
}

// --- What can be put right in a line -----------------------------------------------------------------

/** ")Word(": two brackets that turn their backs on an English word they belong to. */
export function reversedBrackets(line: TextLine): readonly (readonly [number, number])[] {
  const row = line.clusters;
  const faces = row.map((c) => c.bracket);
  // Brackets that hold on to what is in them are right, whatever stands around them.
  const sound = new Set([...pairsIn(faces)].filter(([a, b]) => gapless(row, a) && row[a + 1]?.kind !== 'space' && gapless(row, b - 1) && row[b - 1]?.kind !== 'space').flat());
  const out: (readonly [number, number])[] = [];
  for (let i = 0; i < row.length; i += 1) {
    const first = row[i];
    if (first === undefined || first.bracket !== 'opens-left' || sound.has(i) || isLetterOrDigit(row[i - 1]) && gapless(row, i - 1) || !gapless(row, i) || row[i + 1]?.kind === 'space') continue;
    for (let j = i + 1; j < row.length; j += 1) {
      const c = row[j];
      if (c === undefined || c.bracket === null) continue;
      if (c.bracket !== 'opens-right' || sound.has(j)) break;
      const inside = row.slice(i + 1, j);
      const outside = row[j + 1];
      if (inside.some((o) => o.kind === 'latin') && inside.at(-1)?.kind !== 'space' && gapless(row, j - 1) && !(isLetterOrDigit(outside) && gapless(row, j))) { out.push([i, j]); i = j; }
      break;
    }
  }
  return out;
}
/** No room between a cluster and the next one. */
function gapless(row: readonly Cluster[], i: number): boolean {
  const [a, b] = [row[i], row[i + 1]];
  return a !== undefined && b !== undefined && gap(a, b) < b.size * 0.2;
}

export interface SignPlace {
  /** The stretch of the line that changes, and its clusters in their new order. */
  readonly from: number;
  readonly to: number;
  readonly order: readonly number[];
  /** A telephone number can only be meant one way. */
  readonly certain: boolean;
}

/**
 * %, + and - on the side of the number where they end up when they are typed before it in Arabic text.
 * In Arabic, "نمو 50%" shows the % on the left of 50. A minus before Arabic digits does belong on the right.
 */
export function misplacedSigns(line: TextLine): readonly SignPlace[] {
  const row = line.clusters;
  const out: SignPlace[] = [];
  for (let i = 1; i < row.length; i += 1) {
    const sign = row[i];
    const digit = row[i - 1];
    if (sign === undefined || digit?.kind !== 'digit' || !gapless(row, i - 1)) continue;
    const isPercent = PERCENT_RX.test(sign.char);
    if (!isPercent && !(PLUS_MINUS_RX.test(sign.char) && WESTERN_RX.test(digit.char))) continue;
    // What was typed before the sign stands to its right.
    const touching = row[i + 1];
    if (touching !== undefined && touching.kind !== 'space' && gapless(row, i) && touching.kind !== 'arabic' && touching.bracket === null) continue;
    const before = row.slice(i + 1).find((c) => c.kind !== 'space');
    if (before?.kind === 'digit') continue;
    const strong = row.slice(i + 1).find((c) => c.kind === 'arabic' || c.kind === 'latin');
    if (strong?.kind !== 'arabic') continue;
    // "(Uptime 99%)" is English inside Arabic.
    const opened = row.slice(0, i).findLastIndex((c) => c.bracket === 'opens-right');
    const closed = row.slice(0, i).findLastIndex((c) => c.bracket === 'opens-left');
    const beside = row.slice(Math.max(opened, 0), i).findLast((c) => c.kind === 'arabic' || c.kind === 'latin');
    if (opened > closed && beside?.kind === 'latin') continue;
    let from = i - 1;
    while (row[from - 1]?.kind === 'digit' || (NUMBER_JOINER_RX.test(row[from - 1]?.char ?? '') && row[from - 2]?.kind === 'digit' && gapless(row, from - 1))) from -= 1;
    if (row[from - 1]?.kind === 'latin' && gapless(row, from - 1)) continue;
    const groups: number[][] = [range(from, i - 1)];
    if (sign.char === '+') {
      // "+968 2412 3456" comes out as "3456 2412 968+": every group has changed places.
      for (let g = from - 1; g > 0 && (row[g]?.kind === 'space' || /^[-()]$/.test(row[g]?.char ?? '')) && row[g - 1]?.kind === 'digit';) {
        let start = g - 1;
        while (row[start - 1]?.kind === 'digit') start -= 1;
        groups.push([g], range(start, g - 1));
        from = start;
        g = start - 1;
      }
    }
    const digits = groups.flat().filter((k) => row[k]?.kind === 'digit').length;
    const phone = sign.char === '+' && digits >= 8;
    if (groups.length > 1 && !phone) { groups.length = 1; from = groups[0]?.[0] ?? from; }
    out.push({ from, to: i, order: [i, ...groups.flat()], certain: phone });
  }
  return out;
}
/** On which side of their numbers the percent signs of a line stand. */
export function percentsOf(line: TextLine): { readonly left: number; readonly right: number } {
  const beside = (step: 1 | -1): number => line.clusters.filter((c, i) => PERCENT_RX.test(c.char) && line.clusters[i + step]?.kind === 'digit').length;
  return { left: beside(1), right: beside(-1) };
}

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, k) => from + k);

export interface LinePlan {
  /** Read the line from right to left. */
  readonly turn: boolean;
  readonly brackets: boolean;
  /** Which of `misplacedSigns` to put right. */
  readonly signs: boolean;
  /** Where the text should end on the right, or null to stay between its own ends. */
  readonly rightEdge: ((leftEdge: number) => number) | null;
}

export interface LineMove {
  /** How far every letter moves to the right, by its number on the page. */
  readonly moves: ReadonlyMap<number, number>;
  /** Lone brackets that have to face the other way at their new place. */
  readonly flipped: readonly number[];
  /** Whether the parts of the line change places at all. */
  readonly reordered: boolean;
}

/** Works out where every letter of a line goes. */
export function layOut(line: TextLine, plan: LinePlan): LineMove {
  const row = line.clusters;
  const shift = new Array<number>(row.length).fill(0);
  let order = range(0, row.length - 1);

  /** Puts clusters into the room they take up now, in a new order, keeping the gaps between them. */
  const rearrange = (list: readonly (readonly number[])[]): void => {
    const box = (part: readonly number[]): readonly [number, number] => [
      Math.min(...part.map((k) => (row[k]?.x0 ?? 0) + (shift[k] ?? 0))), Math.max(...part.map((k) => (row[k]?.x1 ?? 0) + (shift[k] ?? 0))),
    ];
    const now = [...list].sort((a, b) => box(a)[0] - box(b)[0]);
    const gaps = now.slice(1).map((part, k) => box(part)[0] - box(now[k] ?? part)[1]);
    let x = Math.min(...list.map((p) => box(p)[0]));
    const starts = list.map((part) => box(part));
    // Turned around, the gap that followed a part now stands before it.
    const turned = list.length > 1 && list.every((part, k) => part === now[now.length - 1 - k]);
    list.forEach((part, k) => {
      const [from, to] = starts[k] ?? [0, 0];
      for (const c of part) shift[c] = (shift[c] ?? 0) + x - from;
      x += to - from + ((turned ? gaps[gaps.length - 1 - k] : gaps[k]) ?? 0);
    });
  };

  if (plan.brackets) {
    for (const [a, b] of reversedBrackets(line)) {
      rearrange([[b], range(a + 1, b - 1), [a]]);
      order = order.map((k) => (k === a ? b : k === b ? a : k));
    }
  }
  if (plan.signs) {
    for (const s of misplacedSigns(line)) {
      rearrange(s.order.map((k) => [k]));
      order.splice(s.from, s.order.length, ...s.order);
    }
  }

  const flipped: number[] = [];
  let reordered = false;
  const body = order.slice(line.markerLeft, order.length - line.markerRight);
  while (row[body[0] ?? -1]?.kind === 'space') body.shift();
  while (row[body.at(-1) ?? -1]?.kind === 'space') body.pop();
  const marker = order.slice(0, line.markerLeft);
  if (plan.turn && body.length > 0) {
    const turnRow = (keys: readonly number[]): readonly number[] => {
      // The places as they are after the first corrections.
      const now = keys.flatMap((k): Cluster[] => { const c = row[k]; return c === undefined ? [] : [{ ...c, x0: c.x0 + (shift[k] ?? 0), x1: c.x1 + (shift[k] ?? 0) }]; });
      const parts = partsOf(now, nodesOf(now, pairsIn(now.map((c) => c.bracket)), 0, now.length - 1));
      for (const p of parts) if (p.sided) flipped.push(...(row[keys[p.from] ?? -1]?.letters ?? []));
      const turned = [...parts].reverse();
      if (parts.length > 1) {
        reordered = true;
        rearrange(turned.map((p) => keys.slice(p.from, p.to + 1)));
      }
      return turned.flatMap((p) => {
        const own = keys.slice(p.from, p.to + 1);
        const [first, last] = [own[0], own.at(-1)];
        if (p.inner === null || first === undefined || last === undefined || own.length < 3) return own;
        return [first, ...turnRow(own.slice(1, -1)), last];
      });
    };
    turnRow(body);
  }

  const edges = (keys: readonly number[]): readonly [number, number] => [Math.min(...keys.map((k) => (row[k]?.x0 ?? 0) + (shift[k] ?? 0))), Math.max(...keys.map((k) => (row[k]?.x1 ?? 0) + (shift[k] ?? 0)))];
  const move = (keys: readonly number[], by: number): void => { for (const k of keys) shift[k] = (shift[k] ?? 0) + by; };
  const place = plan.rightEdge ?? (marker.length > 0 ? (left: number): number => line.x0 + line.x1 - left : null);
  if (place !== null && body.length > 0) {
    // A bullet that already stands on the right is the end of the line and goes along.
    const all = line.markerRight > 0 ? order : body;
    const [from, to] = edges(all);
    move(all, place(from) - to);
    if (marker.length > 0) {
      const [mFrom, mTo] = edges(marker);
      // "1." stands on the right as ".1".
      const [mark] = marker.slice(-1);
      if (marker.length > 1 && mark !== undefined) {
        rearrange([[mark], marker.slice(0, -1)]);
        if (row[mark]?.bracket !== null) flipped.push(...(row[mark]?.letters ?? []));
      }
      move(marker, place(mFrom) - mTo);
    }
  }

  const moves = new Map<number, number>();
  row.forEach((c, k) => { if (Math.abs(shift[k] ?? 0) > 0.01) for (const l of c.letters) moves.set(l, shift[k] ?? 0); });
  if (moves.size > 0) {
    // Spaces that stood after the end of the line stand after its new end.
    const all = range(0, row.length - 1);
    const inUse = new Set([...body, ...marker]);
    const spare = all.filter((k) => !inUse.has(k) && row[k]?.kind === 'space');
    const [left] = edges(all.filter((k) => row[k]?.kind !== 'space'));
    for (const c of [...line.loose, ...(plan.rightEdge !== null || marker.length > 0 ? spare.flatMap((k) => row[k] ?? []) : [])]) for (const l of c.letters) moves.set(l, left - c.x1);
  }
  return { moves, flipped, reordered };
}

/** Whether turning the line around would change anything a person can see. */
export const turnsDifferently = (line: TextLine): boolean => layOut(line, { turn: true, brackets: true, signs: false, rightEdge: null }).reordered;
