/**
 * Turns one line of placed text pieces back into the order a person reads it.
 *
 * A PDF stores where things stand, not the order they are read in. In an Arabic line the words run
 * from right to left, while numbers and English inside it run from left to right, and a full stop or
 * bracket belongs to whichever of the two it closes. This undoes that layout from the positions.
 */

export interface PlacedPiece {
  readonly x: number;
  readonly width: number;
  readonly fontSize: number;
  readonly str: string;
}

type Kind = 'arabic' | 'latin' | 'number' | 'other';

interface Token {
  readonly text: string;
  readonly kind: Kind;
  readonly x0: number;
  readonly x1: number;
  readonly size: number;
  /** Brackets read right to left: which way they should face is settled once the line is whole. */
  readonly rtlBracket: boolean;
}

const ARABIC_RX = /[\u0600-\u065F\u066D-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_RX = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const DIGIT_RX = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
const PERCENT_RX = /^[%\u066A\u2030]$/;
// A number followed by its unit is laid out unit first in an Arabic line: "كيلو 5 kg" reads 5 kg.
const UNIT_RX = /^(?:AM|PM|am|pm|kg|km|cm|mm|KB|MB|GB|TB)$/;
const BRACKET_PAIRS = ['()', '[]', '{}', '«»'] as const;
const FLIPPED: Readonly<Record<string, string>> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' };

/** A gap this wide (in font sizes) starts a new table cell or column, not a new word. */
const CELL_GAP = 1;
const WORD_GAP = 0.14;

const kindOf = (s: string): Kind =>
  ARABIC_RX.test(s) ? 'arabic' : LATIN_RX.test(s) ? 'latin' : DIGIT_RX.test(s) ? 'number' : 'other';

function toTokens(piece: PlacedPiece): Token[] {
  const text = piece.str.trim();
  if (text.length === 0) return [];
  const kind = kindOf(text);
  const whole = { x0: piece.x, x1: piece.x + piece.width, size: Math.max(6, piece.fontSize) };
  const chars = Array.from(text);
  if (kind === 'arabic' || chars.length === 1) return [{ ...whole, text, kind, rtlBracket: false }];
  // Punctuation around a number or an English word stands apart: ".2026" at the left end of an
  // Arabic line is "2026" and then a full stop.
  const isCore = (c: string): boolean => LATIN_RX.test(c) || DIGIT_RX.test(c);
  let from = chars.findIndex(isCore);
  if (from < 0) return [{ ...whole, text, kind, rtlBracket: false }];
  let to = chars.length;
  while (to > from && !isCore(chars[to - 1] ?? '')) to -= 1;
  // An address or a code can start or end with these: "@user", "C++", "#5".
  while (from > 0 && /[@#_$]/.test(chars[from - 1] ?? '')) from -= 1;
  while (kind === 'latin' && to < chars.length && /[+#_]/.test(chars[to] ?? '')) to += 1;
  const step = piece.width / chars.length;
  const cut = (a: number, b: number, k: Kind): Token => ({
    text: chars.slice(a, b).join(''),
    kind: k,
    x0: piece.x + a * step,
    x1: piece.x + b * step,
    size: whole.size,
    rtlBracket: false,
  });
  const out: Token[] = [];
  for (let i = 0; i < from; i += 1) if (chars[i]?.trim() !== '') out.push(cut(i, i + 1, 'other'));
  out.push(cut(from, to, kind));
  for (let i = to; i < chars.length; i += 1) if (chars[i]?.trim() !== '') out.push(cut(i, i + 1, 'other'));
  return out;
}

const gapBetween = (left: Token, right: Token): number => (right.x0 - left.x1) / Math.min(left.size, right.size);
const span = (tokens: readonly Token[]): { readonly x0: number; readonly x1: number; readonly size: number } => ({
  x0: Math.min(...tokens.map((t) => t.x0)),
  x1: Math.max(...tokens.map((t) => t.x1)),
  size: Math.min(...tokens.map((t) => t.size)),
});

/** Joins tokens given in reading order; a space goes where the page leaves one. */
function joinTokens(tokens: readonly Token[], rtl: boolean): string {
  let out = '';
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1];
    if (prev !== undefined && (rtl ? gapBetween(t, prev) : gapBetween(prev, t)) >= WORD_GAP) out += ' ';
    out += t.text;
  });
  return out;
}

const merge = (tokens: readonly Token[], text: string, kind: Kind): Token => ({ ...span(tokens), text, kind, rtlBracket: false });

/**
 * After Arabic, a range typed "10-20" is laid out "20-10": the numbers run right to left around the
 * dash. Only a pair standing in falling order is turned, so a code or date drawn as is stays put.
 */
function readRange(text: string): string {
  const pair = /^(\d{1,4})([-\u2013\u2014])(\d{1,4})$/.exec(text);
  const [, left = '', dash = '', right = ''] = pair ?? [];
  return pair !== null && Number(left) > Number(right) ? `${right}${dash}${left}` : text;
}

/** Puts "%" after its number, and a sign or "+" in front of one, whichever side they were drawn on. */
function attachToNumbers(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === undefined) continue;
    const next = tokens[i + 1];
    const prev = out.at(-1);
    if (next?.kind === 'number' && gapBetween(t, next) < WORD_GAP) {
      const apart = prev === undefined || prev.kind === 'other' || gapBetween(prev, t) >= WORD_GAP;
      // "5-" at the start of an Arabic line is a list number: there the dash is not a sign.
      const startsLine = i + 2 >= tokens.length;
      const sign = /^[-\u2212+]$/.test(t.text) && apart && (!startsLine || /^\d{3}/.test(next.text));
      if (PERCENT_RX.test(t.text) || sign) {
        out.push(merge([t, next], sign ? `${t.text}${next.text}` : `${next.text}${t.text}`, 'number'));
        i += 1;
        continue;
      }
    }
    if (prev?.kind === 'number' && PERCENT_RX.test(t.text) && gapBetween(prev, t) < WORD_GAP && !/[%\u066A]$/.test(prev.text)) {
      out[out.length - 1] = merge([prev, t], `${prev.text}${t.text}`, 'number');
      continue;
    }
    out.push(t);
  }
  return out;
}

/** The stretch of English (with the numbers and signs inside it) around token `at`. */
function latinRun(tokens: readonly Token[], at: number): readonly [number, number] {
  const joined = (i: number): boolean => {
    const a = tokens[i];
    const b = tokens[i + 1];
    return a !== undefined && b !== undefined && a.kind !== 'arabic' && b.kind !== 'arabic' && gapBetween(a, b) < CELL_GAP;
  };
  let from = at;
  let to = at;
  for (let i = at; joined(i); i += 1) if (tokens[i + 1]?.kind !== 'other') to = i + 1;
  for (let i = at - 1; joined(i); i -= 1) if (tokens[i]?.kind !== 'other') from = i;
  const text = tokens.slice(from, to + 1).map((t) => t.text).join('');
  for (const pair of BRACKET_PAIRS) {
    const open = pair.charAt(0);
    const close = pair.charAt(1);
    const depth = text.split(open).length - text.split(close).length;
    if (depth > 0 && tokens[to + 1]?.text === close && joined(to)) to += 1;
    if (depth < 0 && tokens[from - 1]?.text === open && joined(from - 1)) from -= 1;
  }
  return [from, to];
}

/** Reads tokens standing left to right as an Arabic line: right to left, English runs kept whole. */
function readRightToLeft(placed: readonly Token[]): Token[] {
  const tokens = attachToNumbers(placed);
  const units: Token[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === undefined) continue;
    let end = i;
    if (t.kind === 'latin' || t.kind === 'number') {
      const firstLatin = tokens.findIndex((o, k) => k >= i && o.kind === 'latin');
      const [from, to] = firstLatin >= 0 ? latinRun(tokens, firstLatin) : [i, i];
      if (from <= i && to >= i) end = to;
      // "+968 0000 0000": the "+" stands on the left, so the whole number runs left to right.
      if (end === i && /^\+/.test(t.text)) {
        while (tokens[end + 1]?.kind === 'number' && gapBetween(tokens[end] ?? t, tokens[end + 1] ?? t) < 1) end += 1;
      }
    } else if (t.kind === 'other' && tokens[i + 1]?.kind === 'latin') {
      const [from, to] = latinRun(tokens, i + 1);
      if (from <= i) end = to;
    }
    const run = tokens.slice(i, end + 1);
    const [unit, amount] = run;
    if (run.length === 2 && unit !== undefined && amount?.kind === 'number' && UNIT_RX.test(unit.text)) {
      units.push(merge(run, `${amount.text} ${unit.text}`, 'latin'));
    } else if (run.length > 1) {
      units.push(merge(run, joinTokens(run, false), 'latin'));
    } else {
      const afterArabic = tokens.slice(i + 1).find((o) => o.kind === 'arabic' || o.kind === 'latin')?.kind === 'arabic';
      units.push({ ...t, text: afterArabic ? readRange(t.text) : t.text, rtlBracket: FLIPPED[t.text] !== undefined });
    }
    i = end;
  }
  return units.reverse();
}

/** Cuts a line where the gap is too wide for a space: table cells, or two languages side by side. */
function splitIntoCells(tokens: readonly Token[]): Token[][] {
  const cells: Token[][] = [];
  for (const t of tokens) {
    const last = cells.at(-1);
    const previous = last?.at(-1);
    if (last !== undefined && previous !== undefined && gapBetween(previous, t) < CELL_GAP) last.push(t);
    else cells.push([t]);
  }
  return cells;
}

const asArabicPhrase = (run: readonly Token[]): Token => merge(run, settleBrackets(readRightToLeft(run)), 'arabic');

/** Reads an English line; the Arabic phrases inside it are read right to left. */
function readLeftToRight(tokens: readonly Token[]): Token[] {
  return splitIntoCells(tokens).flatMap((cell) => {
    if (cell.some((t) => t.kind === 'arabic') && !cell.some((t) => t.kind === 'latin')) return [asArabicPhrase(cell)];
    const units: Token[] = [];
    for (let i = 0; i < cell.length; i += 1) {
      const t = cell[i];
      if (t === undefined) continue;
      let end = i;
      if (t.kind === 'arabic') {
        for (let k = i + 1; k < cell.length && cell[k]?.kind !== 'latin'; k += 1) if (cell[k]?.kind === 'arabic') end = k;
      }
      units.push(end > i ? asArabicPhrase(cell.slice(i, end + 1)) : t);
      i = end;
    }
    return units;
  });
}

/** How many brackets of one kind are left without a partner. */
function unmatched(text: string, pair: string): number {
  let open = 0;
  let stray = 0;
  for (const c of text) {
    if (c === pair.charAt(0)) open += 1;
    else if (c === pair.charAt(1)) {
      if (open > 0) open -= 1;
      else stray += 1;
    }
  }
  return open + stray;
}

/**
 * Some programs store a bracket as it looks on the page, others as it is read. Whichever way makes
 * the pair open before it closes is right; a bracket without a partner is taken as drawn.
 */
function settleBrackets(tokens: readonly Token[], rtl = true): string {
  let current = [...tokens];
  for (const pair of BRACKET_PAIRS) {
    const turned = current.map((t) => (t.rtlBracket && pair.includes(t.text) ? { ...t, text: FLIPPED[t.text] ?? t.text } : t));
    const text = (list: readonly Token[]): string => list.map((t) => t.text).join('');
    const keep = unmatched(text(current), pair);
    const turn = unmatched(text(turned), pair);
    if (turn <= keep) current = turned;
  }
  let out = joinTokens(current, rtl);
  // "أ)" and "1)" number a list: a lone bracket there always closes.
  if (rtl && !out.includes(')')) out = out.replace(/^([\p{L}\p{N}]{1,2})\((?=\s)/u, '$1)');
  // Pairs inside one piece of Arabic text: «…» stored as »…«.
  for (const pair of BRACKET_PAIRS) {
    const swapped = out.replace(new RegExp(`[${pair.replace(/[[\]]/g, '\\$&')}]`, 'g'), (c) => FLIPPED[c] ?? c);
    if (unmatched(swapped, pair) === 0 && unmatched(out, pair) > 0) out = swapped;
  }
  return out;
}

/**
 * Punctuation gives a mixed line's direction away: it stands on the right of what it closes in a
 * left-to-right line and on the left of it in a right-to-left one. Above zero means right to left.
 */
function punctuationDirection(tokens: readonly Token[]): number {
  let votes = 0;
  tokens.forEach((t, i) => {
    if (!/^[.:,;!?\u060C\u061B\u061F]+$/.test(t.text)) return;
    const left = tokens[i - 1];
    const right = tokens[i + 1];
    const meetsLeft = left !== undefined && gapBetween(left, t) < WORD_GAP;
    const meetsRight = right !== undefined && gapBetween(t, right) < WORD_GAP;
    if (meetsLeft === meetsRight) return;
    // Inside an English phrase it only tells that the phrase is English.
    if (left !== undefined && right !== undefined && (left.kind === 'arabic') === (right.kind === 'arabic')) return;
    votes += meetsLeft ? -1 : 1;
  });
  return votes;
}

function readsRightToLeft(tokens: readonly Token[], arabicPage: boolean): boolean {
  const strong = tokens.filter((t) => t.kind === 'arabic' || t.kind === 'latin');
  const words = (kind: Kind): number =>
    strong.filter((t) => t.kind === kind).reduce((n, t) => n + t.text.split(/\s+/).filter((w) => kindOf(w) === kind).length, 0);
  const arabic = words('arabic');
  const latin = words('latin');
  const startsArabic = strong.at(-1)?.kind === 'arabic';
  const endsArabic = strong[0]?.kind === 'arabic';
  if (latin === 0 || (startsArabic && endsArabic)) return true;
  const hint = punctuationDirection(tokens);
  if (hint !== 0) return hint > 0;
  if (startsArabic === endsArabic) return arabic > latin;
  return arabicPage || arabic >= latin;
}

/** True when a page's text is mostly Arabic; it decides lines that could be read either way. */
export function isMostlyArabic(pieces: readonly { readonly str: string }[]): boolean {
  let arabic = 0;
  let latin = 0;
  for (const p of pieces) {
    for (const c of p.str) {
      if (ARABIC_RX.test(c)) arabic += 1;
      else if (LATIN_RX.test(c)) latin += 1;
    }
  }
  return arabic > latin;
}

/** Reads one line whose Arabic pieces are already spelled in reading order. */
export function readPlacedLine(pieces: readonly PlacedPiece[], arabicPage: boolean): string {
  const tokens = pieces.flatMap(toTokens).sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
  if (tokens.length === 0) return '';
  const rtl = readsRightToLeft(tokens, arabicPage);
  const ordered = rtl ? readRightToLeft(tokens) : readLeftToRight(tokens);
  return settleBrackets(ordered, rtl).replace(/ {2,}/g, ' ').trim();
}
