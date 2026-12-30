import { rejoinSpacedArabicLetters, scoreLineReversal } from '../arabic/arabicRepairPipeline';
import { readPlacedLine, type PlacedPiece } from '../arabic/visualLineOrder';
import { plainLetters, SHAPED_LETTERS, unitsOf, type LetterForm } from './arabicForms';
import { isArabicLetter } from './directionRules';
import { lettersOfSign } from './fileLetters';
import type { Cluster, TextLine } from './lineLayout';
import type { Letter, PageLetters } from './pageLetters';
import type { PageLook, SeenLine } from './pageLook';

/**
 * Lines that nobody can read as they stand on the page: their letters are not joined, they run from left to
 * right, Arabic was written as if it were a Western text ("ãÍãÏ"), or there are boxes instead of letters.
 * What they should say is known, so they can be written again.
 */

export type BrokenKind = 'broken' | 'garbled';
export interface BrokenLine { readonly line: SeenLine; readonly kind: BrokenKind; /** What it says, in reading order. */ readonly text: string }

const JOINS_NEXT_RX = /[\u0626\u0628\u062A-\u062E\u0633-\u063A\u0641-\u0647\u0649\u064A]/;

// --- Arabic that was read as Western text -------------------------------------------------------------------------

/** Signs that Windows has in places where Latin-1 has none. */
const WINDOWS_1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const byteOf = (c: string): number => { const at = WINDOWS_1252.indexOf(c); return at >= 0 ? 0x80 + at : (c.codePointAt(0) ?? 0); };

/** What a line in Western letters says when it is read as Arabic, or null when it is not such a line. */
export function ungarbled(text: string): string | null {
  const bytes = Array.from(text.replace(/\uFFFD/g, ''), byteOf);
  if (bytes.some((b) => b > 255)) return null;
  const strange = bytes.filter((b) => b >= 0x80).length;
  const letters = Array.from(text).filter((c) => /\p{L}/u.test(c));
  // Real Western text has far more plain letters than letters with accents.
  if (strange < 4 || letters.filter((c) => /[A-Za-z]/.test(c)).length > strange * 0.25) return null;
  const isArabic = (s: string): boolean => {
    const all = Array.from(s).filter((c) => /[\p{L}\uFFFD]/u.test(c));
    // No Arabic word begins with ة or ى.
    return all.length >= 3 && all.filter((c) => /[\u0621-\u063A\u0641-\u064A]/.test(c)).length >= all.length * 0.9 && !/(?:^|\s)[ةى]/u.test(s);
  };
  // "ف" is written with a byte that Western text has no sign for, so on the page only its first half is left.
  const whole = bytes.flatMap((b, i) => (b === 0xd9 && !((bytes[i + 1] ?? 0) >= 0x80 && (bytes[i + 1] ?? 0) < 0xc0) ? [b, 0x81] : [b]));
  for (const [encoding, fatal, data] of [['utf-8', true, Uint8Array.from(whole)], ['windows-1256', false, Uint8Array.from(bytes)]] as const) {
    try {
      const read = new TextDecoder(encoding, { fatal }).decode(data);
      if (isArabic(read)) return read.replace(/[\u200E\u200F]/g, '');
    } catch {
      // Not written in this way.
    }
  }
  return null;
}

// --- Reading a line in both ways ----------------------------------------------------------------------------------

const seen = (line: TextLine): readonly Cluster[] => line.clusters;
export const textOf = (page: PageLetters, c: Cluster): string => {
  const [main, ...marks] = [...c.letters].sort((a, b) => (page.letters[b]?.width ?? 0) - (page.letters[a]?.width ?? 0));
  const read = (i: number | undefined): string => { const l = page.letters[i ?? -1]; const own = lettersOfSign(l); return own.length > 0 ? own : plainLetters(l?.text ?? ''); };
  return `${read(main)}${marks.map(read).join('')}`;
};

/** As it was typed, when the signs were put down one after the other from the left. */
function fromTheLeft(page: PageLetters, line: TextLine, read = (c: Cluster): string => textOf(page, c)): string {
  let out = '';
  let end: number | null = null;
  for (const c of seen(line)) {
    if (c.kind === 'space') { if (!out.endsWith(' ')) out += ' '; } else {
      if (end !== null && c.x0 - end > c.size * 0.2 && !out.endsWith(' ')) out += ' ';
      out += read(c);
    }
    end = c.x1;
  }
  return out.trim();
}

/** As it reads on the page. */
function asItStands(page: PageLetters, line: TextLine): string {
  const pieces: (PlacedPiece & { readonly kind: string })[] = [];
  let run: Cluster[] = [];
  const finish = (): void => {
    const [first, last] = [run[0], run.at(-1)];
    if (first !== undefined && last !== undefined) {
      const text = (first.kind === 'arabic' ? [...run].reverse() : run).map((c) => textOf(page, c)).join('');
      pieces.push({ x: first.x0, width: last.x1 - first.x0, fontSize: first.size, str: text, kind: first.kind });
    }
    run = [];
  };
  for (const c of seen(line)) {
    const last = run.at(-1);
    if (last !== undefined && (c.kind !== last.kind || c.kind === 'mark' || c.x0 - last.x1 > c.size * 0.2)) finish();
    if (c.kind !== 'space') run.push(c);
  }
  finish();
  return readPlacedLine(pieces, true).trim();
}

// --- Finding them ------------------------------------------------------------------------------------------------

/** The forms that a sign can be, or none when neither the font nor the file says so. */
function formsOf(l: Letter | undefined): readonly LetterForm[] {
  if (l?.own?.kind === 'letter') return l.own.shapes.map((s) => s.form);
  const shaped = SHAPED_LETTERS.get(l?.text.codePointAt(0) ?? 0);
  return shaped === undefined ? [] : [shaped.form];
}

interface Evidence { /** Letters that ought to be joined, and how many of them are drawn alone. */ joined: number; alone: number; /** How many letters have the form they need when the line is read from the right, and from the left. */ right: number; left: number; told: number }

/** Compares the forms of the letters with those that a word needs, in both directions. */
function weigh(page: PageLetters, line: TextLine): Evidence {
  const out: Evidence = { joined: 0, alone: 0, right: 0, left: 0, told: 0 };
  let word: Cluster[] = [];
  const finish = (): void => {
    const run = word;
    word = [];
    if (run.length < 2) return;
    const forms = run.map((c) => formsOf(page.letters[c.letters[0] ?? -1]));
    const need = (clusters: readonly Cluster[]): readonly LetterForm[] => {
      const units = unitsOf(clusters.map((c) => ({ letters: Array.from(textOf(page, c)).filter(isArabicLetter).join(''), marks: '' })));
      // لا counts as one, and then the list no longer runs along with the letters.
      return units.length === clusters.length ? units.map((u) => u.form) : [];
    };
    const [left, right] = [need(run), [...need([...run].reverse())].reverse()];
    forms.forEach((own, i) => {
      const [l, r] = [left[i], right[i]];
      if (own.length === 0 || l === undefined || r === undefined) return;
      out.told += 1;
      if (own.includes(l)) out.left += 1;
      if (own.includes(r)) out.right += 1;
      if (l !== 'alone' && r !== 'alone') { out.joined += 1; if (own.every((f) => f === 'alone')) out.alone += 1; }
    });
  };
  for (const c of seen(line)) {
    const last = word.at(-1);
    if (c.kind !== 'arabic' || (last !== undefined && c.x0 - last.x1 > c.size * 0.2)) finish();
    if (c.kind === 'arabic') word.push(c);
  }
  finish();
  return out;
}

/**
 * Whether the page has only one sign for every letter. A letter that joins the next one looks different at
 * the end of a word than at its beginning, in every font for Arabic.
 */
function hasOneSignEach(look: PageLook): boolean {
  const signs = new Map<string, Map<string, number>>();
  for (const s of look.lines) {
    for (const c of s.line.clusters) {
      const letter = textOf(look.page, c).charAt(0);
      const drawn = look.page.letters[c.letters[0] ?? -1];
      if (c.kind !== 'arabic' || drawn === undefined || !JOINS_NEXT_RX.test(letter)) continue;
      const own = signs.get(letter) ?? new Map<string, number>();
      const sign = `${drawn.font}:${String(drawn.glyph)}`;
      own.set(sign, (own.get(sign) ?? 0) + 1);
      signs.set(letter, own);
    }
  }
  const often = [...signs.values()].filter((m) => [...m.values()].reduce((a, b) => a + b, 0) >= 3);
  return often.length >= 3 && often.every((m) => m.size === 1);
}

const inOrder = (lines: readonly BrokenLine[]): readonly BrokenLine[] => [...lines].sort((a, b) => a.line.line.y - b.line.line.y);

export function findBroken(look: PageLook): readonly BrokenLine[] {
  const { page } = look;
  const out: BrokenLine[] = [];
  const arabic: { readonly line: SeenLine; readonly left: string; readonly stands: string; readonly found: Evidence }[] = [];
  for (const s of look.lines) {
    if (s.signs.arabic === 0) {
      const text = ungarbled(fromTheLeft(page, s.line, (c) => c.letters.map((l) => page.letters[l]?.text ?? '').join('')));
      if (text !== null) out.push({ line: s, kind: 'garbled', text });
      continue;
    }
    if (s.signs.arabic < 2 || s.signs.arabic < s.signs.latin) continue;
    arabic.push({ line: s, left: fromTheLeft(page, s.line), stands: asItStands(page, s.line), found: weigh(page, s.line) });
  }
  // Boxes in place of all letters. The file still knows which letters they are.
  const empty = (s: SeenLine): boolean => {
    const letters = s.line.clusters.filter((c) => c.kind === 'arabic').map((c) => page.letters[c.letters[0] ?? -1]?.glyph);
    return letters.length > 0 && letters.filter((g) => g === 0).length >= letters.length * 0.8;
  };
  const sum = (pick: (e: Evidence) => number): number => arabic.reduce((n, a) => n + pick(a.found), 0);
  const told = sum((e) => e.told);
  const unjoined = (sum((e) => e.joined) >= 6 && sum((e) => e.alone) >= sum((e) => e.joined) * 0.9) || (told < 8 && hasOneSignEach(look));
  const backwards = !unjoined && told >= 8 && sum((e) => e.left) >= told * 0.85 && sum((e) => e.right) <= told * 0.6;
  const boxes = arabic.length > 0 && arabic.every((a) => empty(a.line));
  if (!unjoined && !backwards && !boxes) return inOrder(out);
  // Which way the page was written. Most words are spelled in a way that only makes sense in one direction.
  const score = arabic.reduce((n, a) => n + scoreLineReversal(a.stands), 0);
  if (!backwards && Math.abs(score) < 2) return inOrder(out);
  const reversed = backwards || score > 0;
  for (const a of arabic) out.push({ line: a.line, kind: 'broken', text: rejoinSpacedArabicLetters(reversed ? a.left : a.stands).text });
  return inOrder(out);
}
