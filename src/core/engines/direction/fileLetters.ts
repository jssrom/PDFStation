import { PDFDict, PDFName, type PDFDocument } from 'pdf-lib';
import type { FaceLetters, LetterShape, ShapeSign } from '../../types.direction';
import type { Rect } from '../../inspection/pageCoverScan';
import { groupsOf, plainLetters, unitsOf, VOWEL_MARK_RX, type LetterForm, type WordUnit } from './arabicForms';
import { widthOfCode } from './fontWidths';
import type { LetterPicture } from './letterPictures';
import type { Cluster, TextLine } from './lineLayout';
import type { PageProgram, TextStep } from './moveInFile';
import type { DrawLetters, Letter, PageLetters } from './pageLetters';
import type { PageLook } from './pageLook';

/**
 * The letters that a file brings along, font by font, collected from the words that are written with
 * them. A PDF holds only the letters it uses, so this is all there is to write other words with.
 */

/** How a letter of a page is written in the file. */
export interface WrittenLetter { readonly font: PDFDict; readonly code: string; readonly step: TextStep }

export function writtenLetters(program: PageProgram): readonly (WrittenLetter | null)[] {
  return program.texts.flatMap((step) => step.strings.flatMap((s) => s.codes.map((code) => (step.font.dict === null ? null : { font: step.font.dict, code, step }))));
}

// --- Fonts by name ------------------------------------------------------------------------------------------

/** "ABCDEF+Cairo-Bold" and "Cairo,Italic" are both Cairo. */
export const fontFamily = (name: string): string =>
  name.replace(/^[A-Z]{6}\+/, '').replace(/[-,_](?:Bold|Italic|Regula|Medium|Light|Semi|Extra|Black|Thin|Book|Oblique|Roman|\d).*$/i, '').replace(/(?:PSMT|PS|MT)$/, '').replace(/(?<=[a-z])Bold$/, '').trim();

export interface FontLook { readonly family: string; readonly bold: boolean; readonly italic: boolean }

const looks = new WeakMap<PDFDict, FontLook>();
export function lookOfFont(font: PDFDict): FontLook {
  const known = looks.get(font);
  if (known !== undefined) return known;
  const text = (dict: PDFDict, key: string): string => { const v = dict.lookup(PDFName.of(key)); return v instanceof PDFName ? v.decodeText() : ''; };
  const described = font.lookup(PDFName.of('FontDescriptor'));
  const name = text(font, 'BaseFont') || (described instanceof PDFDict ? text(described, 'FontName') : '') || text(font, 'Name');
  const look = { family: fontFamily(name), bold: /bold|black|heavy|demi/i.test(name), italic: /italic|oblique/i.test(name) };
  looks.set(font, look);
  return look;
}

const refs = new WeakMap<PDFDict, string | null>();
/** Where a font is in the file, such as "12 0 R". Finding it takes a walk through the whole file, so it is done once. */
export function refOfFont(pdf: PDFDocument, font: PDFDict): string | null {
  const known = refs.get(font);
  if (known !== undefined) return known;
  const ref = pdf.context.getObjectRef(font)?.toString() ?? null;
  refs.set(font, ref);
  return ref;
}

// --- Words of a page ------------------------------------------------------------------------------------------

export interface PlacedUnit extends WordUnit {
  /** The letters of the page it is made of, from left to right, and those that are its vowel marks. */
  readonly signs: readonly number[];
  readonly markSigns: readonly { readonly index: number; readonly text: string }[];
  readonly x0: number;
  readonly x1: number;
}
export interface PageWord {
  readonly line: TextLine;
  /** In reading order. */
  readonly units: readonly PlacedUnit[];
  readonly x0: number;
  readonly x1: number;
  /** What stands right before and after it on the line without a space, as seen from the left. */
  readonly touchesLeft: boolean;
  readonly touchesRight: boolean;
}

const JOINED_GAP = 0.2;
const ARABIC_RX = /[\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u0750-\u077F]/;

/** What a sign is, as its font says it, or else as the file does. */
export function lettersOfSign(l: Letter | undefined): string {
  if (l === undefined) return '';
  if (l.own === null) return plainLetters(l.text);
  const named = plainLetters(l.text);
  // Fonts have a sign of its own for the name of God, which has no place in their list.
  if (l.own.kind === 'unknown') return /^ا?لله$/.test(named) ? named : '';
  if (l.own.kind !== 'letter') return l.own.kind === 'space' ? '' : l.own.char;
  return l.own.shapes.find((s) => s.letters === named)?.letters ?? l.own.shapes[0]?.letters ?? named;
}

/** The Arabic words of a line. A word with a sign that nobody can name is left out. */
export function wordsOfLine(page: PageLetters, line: TextLine): readonly PageWord[] {
  const out: PageWord[] = [];
  const letter = (i: number): Letter | undefined => page.letters[i];
  const isArabic = (c: Cluster): boolean => {
    const own = letter(c.letters[0] ?? -1)?.own ?? null;
    return own === null || own.kind === 'unknown' ? c.kind === 'arabic' : own.kind === 'letter';
  };
  const isSpace = (c: Cluster): boolean => {
    const own = letter(c.letters[0] ?? -1)?.own ?? null;
    return own === null || own.kind === 'unknown' ? c.kind === 'space' : own.kind === 'space';
  };
  let run: Cluster[] = [];
  const finish = (next: Cluster | undefined): void => {
    const word = run;
    run = [];
    const [first] = word;
    const last = word.at(-1);
    if (first === undefined || last === undefined) return;
    const before = line.clusters[line.clusters.indexOf(first) - 1];
    const parts = [...word].reverse().map((c) => {
      const roomy = c.letters.filter((i) => (letter(i)?.width ?? 0) >= c.size * 0.01);
      const [main] = roomy.length > 0 ? roomy : c.letters;
      const marks = c.letters.filter((i) => i !== main);
      return { c, main, twin: roomy.length > 1, marks, letters: lettersOfSign(letter(main ?? -1)) };
    });
    const known = parts.every((p) => {
      const l = letter(p.main ?? -1);
      return l !== undefined && l.level && l.visible && l.outline === null && l.unit > 0 && !p.twin && Array.from(p.letters).every((c) => ARABIC_RX.test(c)) && p.letters.length > 0 &&
        p.marks.every((i) => VOWEL_MARK_RX.test(lettersOfSign(letter(i)).charAt(0)));
    });
    if (!known) return;
    let at = 0;
    let apart = false;
    /** Two letters can be kept apart on purpose. The first one is then drawn without a hand for the next. */
    const formDrawn = (u: WordUnit, own: typeof parts): LetterForm => {
      const drawnAs = own.length === 1 ? letter(own[0]?.main ?? -1)?.own ?? null : null;
      const forms = drawnAs?.kind === 'letter' ? drawnAs.shapes.filter((s) => s.letters === u.letters).map((s) => s.form) : [];
      let { form } = u;
      if (apart) form = form === 'middle' ? 'first' : form === 'last' ? 'alone' : form;
      apart = (form === 'first' || form === 'middle') && forms.length > 0 && forms.every((f) => f === 'alone' || f === 'last');
      return apart ? (form === 'middle' ? 'last' : 'alone') : form;
    };
    const units = unitsOf(parts.map((p) => ({ letters: p.letters, marks: p.marks.map((i) => lettersOfSign(letter(i))).join('') }))).map((u): PlacedUnit => {
      const own: typeof parts = [];
      for (let n = 0; n < u.letters.length && at < parts.length; at += 1) {
        const p = parts[at];
        if (p === undefined) break;
        own.push(p);
        n += p.letters.length;
      }
      return {
        ...u, form: formDrawn(u, own), signs: own.map((p) => p.main ?? -1).reverse(), markSigns: own.flatMap((p) => p.marks.map((index) => ({ index, text: lettersOfSign(letter(index)) }))),
        x0: Math.min(...own.map((p) => p.c.x0)), x1: Math.max(...own.map((p) => p.c.x1)),
      };
    });
    const touches = (o: Cluster | undefined, gap: number): boolean => o !== undefined && !isSpace(o) && gap < first.size * JOINED_GAP;
    out.push({ line, units, x0: first.x0, x1: last.x1, touchesLeft: touches(before, first.x0 - (before?.x1 ?? 0)), touchesRight: touches(next, (next?.x0 ?? 0) - last.x1) });
  };
  for (const c of line.clusters) {
    const last = run.at(-1);
    if (!isArabic(c) || (last !== undefined && c.x0 - last.x1 > c.size * JOINED_GAP)) finish(c);
    if (isArabic(c)) run.push(c);
  }
  finish(undefined);
  return out;
}

export const wordsOfPage = (look: PageLook): readonly PageWord[] => look.lines.flatMap((s) => wordsOfLine(look.page, s.line));

export const textOfWord = (word: { readonly units: readonly WordUnit[] }): string => word.units.map((u) => `${u.letters}${u.marks}`).join('');

// --- Collecting -------------------------------------------------------------------------------------------------

export const keyOf = (u: Pick<WordUnit, 'letters' | 'form'>): string => `${u.letters}|${u.form}`;
export const markKey = (marks: string): string => `${marks.normalize('NFD').split('').sort().join('')}|mark`;

interface Collected extends LetterShape { count: number; readonly near: string; readonly nearby: Set<string>; readonly picture: LetterPicture | null; readonly from: readonly string[] }
interface Face { readonly look: FontLook; readonly fonts: Set<string>; readonly shapes: Map<string, Map<string, Collected>>; readonly raises: Map<string, { n: number; x: number; y: number }>; letters: number; readonly pages: Set<number> }

/** Goes through the pages of a file and keeps one example of every letter, in every form and font. */
export class LetterCollector {
  readonly faces = new Map<string, Face>();
  constructor(private readonly pdf: PDFDocument) {}

  static faceKey(look: FontLook): string { return `${look.family}|${look.bold ? 'b' : ''}${look.italic ? 'i' : ''}`; }

  private faceOf(font: PDFDict): Face {
    const look = lookOfFont(font);
    const key = LetterCollector.faceKey(look);
    const face = this.faces.get(key) ?? { look, fonts: new Set(), shapes: new Map(), raises: new Map(), letters: 0, pages: new Set() };
    this.faces.set(key, face);
    return face;
  }


  /** Adds what one page shows. `draw` makes a picture of every sign that was not seen before. */
  add(look: PageLook, written: readonly (WrittenLetter | null)[], draw: DrawLetters): void {
    const { page, pageIndex } = look;
    for (const word of wordsOfPage(look)) {
      word.units.forEach((u, i) => {
        const near = `${word.units[i - 1]?.letters.at(-1) ?? ' '}${word.units[i + 1]?.letters.at(0) ?? ' '}`;
        const base = this.keep(page, pageIndex, written, keyOf(u), u.signs, (u.x1 - u.x0), near, word.line.y, draw);
        if (u.markSigns.length === 0) return;
        const mark = this.keep(page, pageIndex, written, markKey(u.marks), u.markSigns.map((m) => m.index), 0, '  ', null, draw);
        const [first, over] = [page.letters[u.signs[0] ?? -1], page.letters[u.markSigns[0]?.index ?? -1]];
        if (base === null || mark === null || first === undefined || over === undefined || base !== mark) return;
        const key = `${keyOf(u)}+${markKey(u.marks)}`;
        const seen = base.raises.get(key) ?? { n: 0, x: 0, y: 0 };
        base.raises.set(key, { n: seen.n + 1, x: seen.x + (over.x - first.x) / first.unit, y: seen.y + (first.y - over.y) / first.size });
      });
    }
    // Digits, wherever they stand.
    page.letters.forEach((l, i) => {
      const digit = l.own === null ? l.text : l.own.kind === 'digit' ? l.own.char : '';
      if (l.visible && l.level && l.unit > 0 && /^[0-9\u0660-\u0669]$/.test(digit)) this.keep(page, pageIndex, written, `${digit}|digit`, [i], l.width, '  ', null, draw);
      // Arabic punctuation, to write it where an English mark stands.
      if (l.visible && l.level && l.unit > 0 && l.outline === null && /^[\u060C\u061B\u061F]$/.test(l.text)) this.keep(page, pageIndex, written, `${l.text}|sign`, [i], l.width, '  ', null, draw);
    });
  }

  private keep(page: PageLetters, pageIndex: number, written: readonly (WrittenLetter | null)[], key: string, signs: readonly number[], width: number, near: string, baseline: number | null, draw: DrawLetters): Face | null {
    const letters = signs.map((i) => page.letters[i]);
    const codes = signs.map((i) => written[i] ?? null);
    const [first] = letters;
    const [own] = codes;
    if (first === undefined || own === undefined || own === null) return null;
    const face = this.faceOf(own.font);
    const placed: ShapeSign[] = [];
    letters.forEach((l, i) => {
      const w = codes[i];
      const ref = w === undefined || w === null ? null : refOfFont(this.pdf, w.font);
      if (l === undefined || w === undefined || w === null || ref === null || this.faceOf(w.font) !== face || Math.abs(l.size - first.size) > 0.01) return;
      const advance = widthOfCode(w.font, w.code);
      if (advance === null) return;
      const plain = lettersOfSign(l);
      placed.push({ font: ref, code: w.code, text: l.text, ...(plain.length > 0 && plain !== l.text ? { plain } : {}), x: rounded((l.x - first.x) / first.unit), y: rounded((first.y - l.y) / first.size), width: rounded(advance) });
    });
    if (placed.length !== signs.length) return null;
    face.letters += /\|(?:digit|sign)$/.test(key) ? 0 : 1;
    face.pages.add(pageIndex);
    for (const p of placed) face.fonts.add(p.font);
    // Some fonts set a letter lower before certain others. Such a shape fits nowhere else.
    if (baseline !== null && Math.abs(first.y - baseline) > first.size * 0.02) return face;
    const id = placed.map((p) => `${p.font}:${p.code}`).join('+');
    const variants = face.shapes.get(key) ?? new Map<string, Collected>();
    face.shapes.set(key, variants);
    const seen = variants.get(id);
    if (seen !== undefined) { seen.count += 1; seen.nearby.add(near); return face; }
    const picture = draw(letters.filter((l) => l !== undefined));
    variants.set(id, { signs: placed, width: rounded(width / first.unit), count: 1, near: '', nearby: new Set([near]), ink: picture?.ink ?? null, picture, from: placed.map((p) => `${p.font}:${p.code}`) });
    return face;
  }

  lettersOf(face: Face): FaceLetters {
    const shapes: Record<string, LetterShape[]> = {};
    for (const [key, variants] of face.shapes) {
      shapes[key] = [...variants.values()].sort((a, b) => b.count - a.count).map(({ signs, width, count, nearby, ink }) => ({ signs, width, count, near: [...nearby].join(''), ink }));
    }
    const raises: Record<string, readonly [number, number]> = {};
    for (const [key, { n, x, y }] of face.raises) raises[key] = [rounded(x / n), rounded(y / n)];
    return { family: face.look.family, bold: face.look.bold, italic: face.look.italic, fonts: [...face.fonts], shapes, raises };
  }

  picturesOf(face: Face, key: string): readonly { readonly id: string; readonly picture: LetterPicture | null; readonly count: number }[] {
    return [...(face.shapes.get(key)?.entries() ?? [])].map(([id, v]) => ({ id, picture: v.picture, count: v.count }));
  }
}

const rounded = (n: number): number => Math.round(n * 10000) / 10000;

// --- Writing a word with the letters of a face ----------------------------------------------------------------

export interface SpelledSign extends ShapeSign { /** From the left end of the word, and above the line, for letters of size 1. */ readonly x: number; readonly y: number }
export interface Spelled { readonly signs: readonly SpelledSign[]; readonly width: number }

const best = (shapes: readonly LetterShape[], near: string): LetterShape | undefined => {
  const fits = (s: LetterShape): number => {
    let points = 0;
    for (let i = 0; i + 1 < s.near.length; i += 2) points = Math.max(points, (s.near[i] === near[0] ? 2 : 0) + (s.near[i + 1] === near[1] ? 2 : 0));
    return points;
  };
  // The most used shape comes first in the list, and wins when nothing speaks for another.
  return shapes.reduce<LetterShape | undefined>((a, b) => (a === undefined || fits(b) > fits(a) ? b : a), undefined);
};

/** The shape of every unit, or the first unit that the face has no letter for. */
export function spell(units: readonly WordUnit[], face: FaceLetters): Spelled | null {
  const signs: SpelledSign[] = [];
  let width = 0;
  // From the left end: the last letter of the word comes first.
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const u = units[i];
    if (u === undefined) continue;
    const near = `${units[i - 1]?.letters.at(-1) ?? ' '}${units[i + 1]?.letters.at(0) ?? ' '}`;
    const parts = shapesFor(u, near, face);
    if (parts === null) return null;
    let base: Rect | null = null;
    for (const shape of parts) {
      for (const s of shape.signs) signs.push({ ...s, x: width + s.x });
      if (shape.ink !== null) base = base === null ? moved(shape.ink, width) : joinBoxes(base, moved(shape.ink, width));
      width += shape.width;
    }
    if (u.marks.length === 0) continue;
    const mark = face.shapes[markKey(u.marks)]?.[0];
    if (mark === undefined || mark.ink === null || base === null) return null;
    const seen = parts.length === 1 ? face.raises[`${keyOf(u)}+${markKey(u.marks)}`] : undefined;
    const from = width - parts.reduce((n, p) => n + p.width, 0);
    const [mx, my] = seen !== undefined ? [from + seen[0], seen[1]] : besideInk(base, mark.ink, /^[\u064D\u0650]/.test(u.marks));
    for (const s of mark.signs) signs.push({ ...s, x: mx + s.x, y: my + s.y });
  }
  return { signs, width };
}

/** One shape for the unit, or one for each of its letters when the face never joined them into one sign. */
function shapesFor(u: WordUnit, near: string, face: FaceLetters): readonly LetterShape[] | null {
  const own = best(face.shapes[keyOf(u)] ?? [], near);
  if (own !== undefined) return [own];
  const letters = Array.from(u.letters);
  // لا can only be written with the sign that the font has for it.
  if (letters.length < 2 || /^\u0644[\u0622\u0623\u0625\u0627]$/.test(u.letters)) return null;
  const [before, after] = [u.form === 'middle' || u.form === 'last', u.form === 'middle' || u.form === 'first'];
  const inner = unitsOf(letters.map((c) => ({ letters: c, marks: '' }))).map((p, i, all) => {
    const joinedBefore = i === 0 ? before : p.form === 'middle' || p.form === 'last';
    const joinedAfter = i === all.length - 1 ? after : p.form === 'middle' || p.form === 'first';
    return { ...p, form: joinedBefore ? (joinedAfter ? 'middle' : 'last') : joinedAfter ? 'first' : 'alone' } as const;
  });
  const out: LetterShape[] = [];
  for (const p of [...inner].reverse()) {
    const shape = best(face.shapes[keyOf(p)] ?? [], '  ');
    if (shape === undefined) return null;
    out.push(shape);
  }
  return out;
}

const moved = ([a, b, c, d]: Rect, x: number): Rect => [a + x, b, c + x, d];
const joinBoxes = (a: Rect, b: Rect): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Where a mark goes on a letter it was never seen with: in the middle, just above it or just below. */
function besideInk(base: Rect, mark: Rect, below: boolean): readonly [number, number] {
  const x = (base[0] + base[2]) / 2 - (mark[0] + mark[2]) / 2;
  return [x, below ? Math.min(base[1], 0) - 0.05 - mark[3] : Math.max(base[3], 0.35) + 0.05 - mark[1]];
}

/** The same for a typed word. */
export const spellText = (word: string, face: FaceLetters): Spelled | null => spell(unitsOf(groupsOf(word)), face);
