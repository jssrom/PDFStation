/**
 * From the order words are read in to the order they stand in on a line, by the rules of Unicode for texts that
 * run both ways (UAX #9). It works on pieces of a line (a word, a number, a bracket) and not on letters, so a
 * number or a name stays exactly as it was drawn.
 */

export type PieceKind = 'arabic' | 'latin' | 'number' | 'space' | 'mark';
export interface Piece { readonly text: string; readonly kind: PieceKind }

type Side = 'L' | 'R' | 'EN' | 'AN' | 'ON';
const PAIRS = ['()', '[]', '{}', '«»', '‹›', '<>', '﴾﴿'] as const;
const opening = (c: string): string | undefined => PAIRS.find((p) => p.startsWith(c));
const closing = (c: string): string | undefined => PAIRS.find((p) => p.endsWith(c));
export const mirrored = (c: string): string => { const pair = c.length === 1 ? opening(c) ?? closing(c) : undefined; return pair === undefined ? c : pair.replace(c, ''); };
export const isBracket = (c: string): boolean => c.length === 1 && (opening(c) ?? closing(c)) !== undefined;

function sideOf(p: Piece): Side {
  if (p.kind === 'arabic') return 'R';
  if (p.kind === 'latin') return 'L';
  if (p.kind === 'number') return /[\u0660-\u0669]/.test(p.text) ? 'AN' : 'EN';
  return /^[\u061B\u061F]$/.test(p.text) ? 'R' : 'ON';
}

export interface Placed { /** Which piece, counted in reading order. */ readonly index: number; /** It runs from right to left, so its brackets face the other way. */ readonly fromRight: boolean }

/** The pieces of one line from left to right. */
export function placeInLine(pieces: readonly Piece[], rtl: boolean): readonly Placed[] {
  const base: Side = rtl ? 'R' : 'L';
  const sides = pieces.map(sideOf);
  // A number after an English word belongs to it: "Office 365". After an Arabic one it counts as an Arabic number.
  let strong: Side = base;
  sides.forEach((s, i) => {
    if (s === 'L' || s === 'R') strong = s;
    else if (s === 'EN') sides[i] = strong === 'L' ? 'L' : 'EN';
  });
  const facing = (s: Side | undefined): 'L' | 'R' | null => (s === undefined ? base : s === 'L' ? 'L' : s === 'ON' ? null : 'R');
  // Both brackets of a pair go the same way.
  const open: { readonly at: number; readonly pair: string }[] = [];
  const pairs: (readonly [number, number])[] = [];
  pieces.forEach((p, i) => {
    if (p.kind !== 'mark' || p.text.length !== 1) return;
    const own = opening(p.text);
    if (own !== undefined) { open.push({ at: i, pair: own }); return; }
    const back = closing(p.text);
    const last = back === undefined ? -1 : open.findLastIndex((o) => o.pair === back);
    if (last < 0) return;
    pairs.push([open[last]?.at ?? i, i]);
    open.length = last;
  });
  for (const [from, to] of pairs.sort((a, b) => a[0] - b[0])) {
    const inside = sides.slice(from + 1, to).map(facing);
    if (!inside.some((s) => s !== null)) continue;
    let way: 'L' | 'R' = base;
    if (!inside.includes(base)) {
      const before: 'L' | 'R' = sides.slice(0, from).map(facing).findLast((s) => s !== null) ?? base;
      if (before !== base) way = before;
    }
    sides[from] = way;
    sides[to] = way;
  }
  // Spaces and marks go along with what is on both sides of them, or else with the line.
  for (let i = 0; i < sides.length; i += 1) {
    if (sides[i] !== 'ON') continue;
    let end = i;
    while (sides[end + 1] === 'ON') end += 1;
    const [before, after]: readonly ('L' | 'R' | null)[] = [i === 0 ? base : facing(sides[i - 1]), end + 1 >= sides.length ? base : facing(sides[end + 1])];
    for (let k = i; k <= end; k += 1) sides[k] = before === after ? before ?? base : base;
    i = end;
  }
  const levels = sides.map((s) => (s === 'R' ? 1 : s === 'L' ? (rtl ? 2 : 0) : 2));
  const order = pieces.map((_, i) => i);
  for (let level = 2; level >= 1; level -= 1) {
    for (let i = 0; i < order.length; i += 1) {
      if ((levels[order[i] ?? 0] ?? 0) < level) continue;
      let end = i;
      while (end + 1 < order.length && (levels[order[end + 1] ?? 0] ?? 0) >= level) end += 1;
      order.splice(i, end - i + 1, ...order.slice(i, end + 1).reverse());
      i = end;
    }
  }
  return order.map((index) => ({ index, fromRight: levels[index] === 1 }));
}

const LETTER = '\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}';
const PIECE_RX = new RegExp([
  '(?<space>\\s+)',
  `(?<latin>https?://[^\\s\\u0600-\\u06FF]*[${LETTER}\\p{N}/]|[@#$_]?[${LETTER}](?:[${LETTER}\\p{M}0-9]|['\\u2019._\\-@/:&+#%=~](?=[${LETTER}0-9]))*(?:\\+\\+|[+#])?)`,
  '(?<number>[0-9\\u0660-\\u0669\\u06F0-\\u06F9]+(?:[.,:/\\-\\u2013\\u066B\\u066C][0-9\\u0660-\\u0669\\u06F0-\\u06F9]+)*[%\\u066A]?)',
  '(?<arabic>[\\u0620-\\u065F\\u066E-\\u06D3\\u06D5-\\u06EF\\u06FA-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFC\\u200C\\u200D]+)',
  '(?<mark>.)',
].join('|'), 'gsu');

/** A text in pieces, in reading order. */
export function piecesOf(text: string): readonly Piece[] {
  return Array.from(text.matchAll(PIECE_RX), (m): Piece => {
    const kind = (['space', 'latin', 'number', 'arabic', 'mark'] as const).find((k) => m.groups?.[k] !== undefined) ?? 'mark';
    return { text: kind === 'space' ? ' ' : m[0], kind };
  });
}
