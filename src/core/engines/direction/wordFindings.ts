import type { DirectionFinding, FaceLetters, FileLetters } from '../../types.direction';
import { findBroken, type BrokenLine } from './brokenLines';
import { planChanges, type LineChange, type WordChange } from './changeWords';
import { isLatinLetter } from './directionRules';
import { LetterCollector, lookOfFont, markKey, spell, spellText, textOfWord, wordsOfLine, type PageWord, type Spelled, type WrittenLetter } from './fileLetters';
import { isSameDrawing } from './letterPictures';
import type { Cluster, TextLine } from './lineLayout';
import { canWrite, type PageProgram } from './moveInFile';
import { boxOf, isArabicLine, paragraphsOf, type PageLook, type SeenLine } from './pageLook';
import { languageOfText } from '../../utils/arabicLanguages';
import { correctSpelling, doubtfulSpelling } from './spellingRules';

/**
 * Words that can be written anew with the letters the file already has: words in another font, numbers in
 * the other style, spelling mistakes, English commas in Arabic sentences, and years that stand the wrong way round. All of them are
 * offers: they start without a tick.
 */

type Kind = 'font' | 'digits' | 'spelling' | 'marks' | 'range';
interface Found { readonly kind: Kind; /** The same on every page and at every look, so that a tick stays with it. */ readonly key: string; readonly line: SeenLine; readonly letters: readonly number[]; readonly x0: number; readonly x1: number; readonly from: string; readonly to: string; readonly word: PageWord | null; readonly doubtful?: boolean }

const faceKey = (f: Pick<FaceLetters, 'family' | 'bold' | 'italic'>): string => LetterCollector.faceKey(f);
const faceBy = (letters: FileLetters, family: string, like: Pick<FaceLetters, 'bold' | 'italic'>): FaceLetters | undefined => letters.faces.find((f) => f.family === family && f.bold === like.bold && f.italic === like.italic);

// --- What a file has ---------------------------------------------------------------------------------------------

/** Two fonts whose Arabic is one design. Nobody sees which of them a word is in. */
function looksTheSame(collector: LetterCollector, a: string, b: string): boolean {
  let [same, all] = [0, 0];
  for (const [key, face] of collector.faces) {
    if (face.look.family !== a) continue;
    const other = collector.faces.get(LetterCollector.faceKey({ ...face.look, family: b }));
    if (other === undefined || key.length === 0) continue;
    for (const shape of face.shapes.keys()) {
      if (/\|(?:digit|mark|sign)$/.test(shape)) continue;
      const [p, q] = [collector.picturesOf(face, shape)[0]?.picture, collector.picturesOf(other, shape)[0]?.picture];
      if (p === undefined || p === null || q === undefined || q === null) continue;
      all += 1;
      if (isSameDrawing(p, q)) same += 1;
    }
  }
  return all >= 3 && same >= all * 0.8;
}

export function fileLetters(collector: LetterCollector, digits: FileLetters['digits']): FileLetters {
  const families = new Map<string, number>();
  for (const face of collector.faces.values()) families.set(face.look.family, (families.get(face.look.family) ?? 0) + face.letters);
  const [main, ...others] = [...families].filter(([name, n]) => n > 0 && name.length > 0).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return {
    faces: [...collector.faces.values()].map((f) => collector.lettersOf(f)),
    mainFont: main ?? '', otherFonts: main === undefined ? [] : others.filter((o) => !looksTheSame(collector, o, main)), digits,
  };
}

// --- What is on a page -------------------------------------------------------------------------------------------

const WESTERN_RX = /[0-9]/;
const INDIC_RX = /[\u0660-\u0669]/;
const toWestern = (s: string): string => s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660));
const toIndic = (s: string): string => s.replace(/[0-9]/g, (d) => String.fromCharCode(0x660 + Number(d)));

interface Digits { readonly clusters: readonly Cluster[]; readonly text: string }
function numbersOf(line: TextLine): readonly Digits[] {
  const out: Cluster[][] = [];
  line.clusters.forEach((c, i) => {
    if (c.kind !== 'digit') return;
    const before = line.clusters[i - 1];
    if (before?.kind === 'digit' && c.x0 - before.x1 < c.size * 0.2) out.at(-1)?.push(c); else out.push([c]);
  });
  return out.map((clusters) => ({ clusters, text: clusters.map((c) => c.char).join('') }));
}

/** "Office 365" and "B2" are names: their numbers belong to the English word beside them. */
function belongsToName(line: TextLine, { clusters }: Digits): boolean {
  const [first, last] = [clusters[0], clusters.at(-1)];
  if (first === undefined || last === undefined) return false;
  const beside = (from: number, step: number): boolean => {
    for (let i = from; ; i += step) {
      const c = line.clusters[i];
      if (c === undefined || c.kind === 'arabic') return false;
      if (c.kind === 'latin') return isLatinLetter(c.char);
      if (c.kind === 'mark' && !/[.\-_/#+]/.test(c.char)) return false;
    }
  };
  return beside(line.clusters.indexOf(first) - 1, -1) || beside(line.clusters.indexOf(last) + 1, 1);
}

/** Two numbers of four digits with a dash between them, the larger one on the left. */
export const mayTurnYears = (look: PageLook): boolean => look.lines.some((s) => isArabicLine(s) && /\d{4}\s*[-\u2013\u2014]\s*\d{4}/.test(toWestern(s.line.clusters.map((c) => c.char).join(''))));

// --- English marks in Arabic sentences ---------------------------------------------------------------------------

const ARABIC_MARKS: Readonly<Record<string, string>> = { ',': '\u060C', ';': '\u061B', '?': '\u061F' };

/** Commas and question marks that belong to Arabic words. Those of numbers, English names and web addresses stay. */
export function englishMarks(line: TextLine): readonly Cluster[] {
  return line.clusters.filter((c, i) => {
    if (c.kind !== 'mark' || ARABIC_MARKS[c.char] === undefined) return false;
    const [left, right] = [line.clusters[i - 1], line.clusters[i + 1]];
    const spaceLeft = left === undefined || left.kind === 'space' || c.x0 - left.x1 > c.size * 0.14;
    const spaceRight = right === undefined || right.kind === 'space' || right.x0 - c.x1 > c.size * 0.14;
    const before = line.clusters.slice(i + 1).find((o) => o.kind !== 'space');
    const after = line.clusters.slice(0, i).findLast((o) => o.kind !== 'space');
    // "????" is what is left of a lost word.
    if (before === undefined || (c.char === '?' && (left?.char === '?' || right?.char === '?'))) return false;
    // A mark that stands alone between two words is spoken about, not used: "ضع ? مكان الحرف".
    if (spaceRight && after !== undefined) return false;
    if (before.kind === 'arabic') return after === undefined || after.kind === 'arabic' || spaceLeft || (after.kind === 'mark' && after.char !== c.char);
    if (!spaceLeft) return false;
    return after?.kind === 'arabic' || (after === undefined && c.char !== ';');
  });
}

function findOn(look: PageLook, written: readonly (WrittenLetter | null)[], letters: FileLetters, anew: ReadonlySet<SeenLine>): readonly Found[] {
  const out: Found[] = [];
  const isArabic = languageOfText(look.items.map((it) => it.text).join(' ')) === 'ar';
  /** "شكراً" can be written "شكرا" where the font of the file has no sign for the two strokes. */
  const withKnownMarks = (word: string, font: WrittenLetter['font']): string => {
    const face = letters.faces.find((f) => faceKey(f) === LetterCollector.faceKey(lookOfFont(font)));
    const [mark] = /[\u064B\u0650]/.exec(word) ?? [];
    return mark === undefined || word.includes('\u0621') || face === undefined || face.shapes[markKey(mark)] !== undefined ? word : word.replace(mark, '');
  };
  for (const s of look.lines) {
    if (anew.has(s)) continue;
    const words = wordsOfLine(look.page, s.line);
    words.forEach((word, i) => {
      const own = written[word.units[0]?.signs[0] ?? -1];
      const place = { line: s, letters: word.units.flatMap((u) => [...u.signs, ...u.markSigns.map((m) => m.index)]), x0: word.x0, x1: word.x1, word };
      if (own === undefined || own === null) return;
      const { family } = lookOfFont(own.font);
      if (letters.otherFonts.includes(family)) out.push({ ...place, kind: 'font', key: `f${String(letters.otherFonts.indexOf(family))}`, from: family, to: letters.mainFont });
      const text = textOfWord(word);
      // Only the very next word counts, not one behind a word that could not be read.
      const textBeside = (left: PageWord | undefined, right: PageWord | undefined, wanted: PageWord | undefined): string | null =>
        left === undefined || right === undefined || wanted === undefined || s.line.clusters.some((c) => c.kind !== 'space' && c.x0 > left.x1 - 0.5 && c.x1 < right.x0 + 0.5) ? null : textOfWord(wanted);
      const correct = !isArabic ? null : correctSpelling(text, textBeside(words[i - 1], word, words[i - 1]), textBeside(word, words[i + 1], words[i + 1]));
      const doubtful = !isArabic || correct !== null ? null : doubtfulSpelling(text);
      // The same word can be right in one place and wrong in another, and then it is two findings.
      if (correct !== null) { const to = withKnownMarks(correct, own.font); out.push({ ...place, kind: 'spelling', key: correct === correctSpelling(text, null) ? `h${text}` : `h${text}:${correct}`, from: text, to }); }
      if (doubtful !== null) out.push({ ...place, kind: 'spelling', key: `h?${text}`, from: text, to: doubtful, doubtful: true });
    });
    if (isArabic && isArabicLine(s)) for (const c of englishMarks(s.line)) out.push({ kind: 'marks', key: `,${c.char}`, line: s, letters: c.letters, x0: c.x0, x1: c.x1, from: c.char, to: ARABIC_MARKS[c.char] ?? c.char, word: null });
    const numbers = numbersOf(s.line);
    if (letters.digits !== null && (isArabicLine(s) || (s.signs.latin === 0 && s.signs.arabic === 0))) {
      // Both ways are offered. Which of them the file should have is a matter of taste.
      for (const n of numbers) {
        const [first, last] = [n.clusters[0], n.clusters.at(-1)];
        if (first === undefined || last === undefined) continue;
        const place = { kind: 'digits', line: s, letters: n.clusters.flatMap((c) => c.letters), x0: first.x0, x1: last.x1, from: n.text, word: null } as const;
        if (INDIC_RX.test(n.text)) out.push({ ...place, key: 'n1', to: toWestern(n.text) });
        if (WESTERN_RX.test(n.text) && !belongsToName(s.line, n)) out.push({ ...place, key: 'n2', to: toIndic(n.text) });
      }
    }
    if (!isArabicLine(s)) continue;
    numbers.forEach((n, i) => {
      const next = numbers[i + 1];
      const [last, first] = [n.clusters.at(-1), next?.clusters[0]];
      if (next === undefined || last === undefined || first === undefined || !/^\d{4}$/.test(toWestern(n.text)) || !/^\d{4}$/.test(toWestern(next.text))) return;
      const between = s.line.clusters.slice(s.line.clusters.indexOf(last) + 1, s.line.clusters.indexOf(first));
      const dash = between.filter((c) => c.kind !== 'space');
      const [a, b] = [Number(toWestern(n.text)), Number(toWestern(next.text))];
      if (dash.length !== 1 || !/^[-\u2013\u2014]$/.test(dash[0]?.char ?? '') || a <= b || b < 1300 || a > 2199 || a - b > 150) return;
      const all = [...n.clusters, ...dash, ...next.clusters];
      out.push({ kind: 'range', key: `r${n.text}-${next.text}`, line: s, letters: all.flatMap((c) => c.letters), x0: all[0]?.x0 ?? 0, x1: next.clusters.at(-1)?.x1 ?? 0, from: `${n.text}-${next.text}`, to: `${next.text}-${n.text}`, word: null });
    });
  }
  return out;
}

// --- Writing them ------------------------------------------------------------------------------------------------

/** The same letters in another order: the two years change places around their dash. */
function turnedRange(look: PageLook, written: readonly (WrittenLetter | null)[], found: Found, refOf: (w: WrittenLetter) => string | null): Spelled | null {
  const all = found.letters.map((i) => ({ i, l: look.page.letters[i], w: written[i] ?? null })).sort((a, b) => (a.l?.x ?? 0) - (b.l?.x ?? 0));
  const dash = all.findIndex(({ l }) => /[-\u2013\u2014]/.test(l?.char ?? ''));
  const [left, middle, right] = [all.slice(0, dash), all[dash], all.slice(dash + 1)];
  const first = all[0]?.l;
  if (dash < 1 || middle === undefined || first === undefined) return null;
  const signs: Spelled['signs'][number][] = [];
  let x = 0;
  for (const { l, w } of [...right, middle, ...left]) {
    const ref = w === null ? null : refOf(w);
    if (l === undefined || w === null || ref === null || Math.abs(l.size - first.size) > 0.01) return null;
    signs.push({ font: ref, code: w.code, text: l.text, x, y: (first.y - l.y) / first.size, width: l.width / first.unit });
    x += l.width / first.unit;
  }
  return { signs, width: x };
}

function spellNumber(digits: string, faces: readonly FaceLetters[]): Spelled | null {
  for (const face of faces) {
    const shapes = Array.from(digits).map((d) => face.shapes[`${d}|digit`]?.[0]);
    if (shapes.some((s) => s === undefined)) continue;
    let width = 0;
    const signs = shapes.flatMap((s) => { const at = width; width += s?.width ?? 0; return s?.signs.map((o) => ({ ...o, x: at + o.x })) ?? []; });
    return { signs, width };
  }
  return null;
}

/** A comma, from the font of the text if it has one, or else from another font of the file or the app. */
function spellMark(mark: string, faces: readonly FaceLetters[], other: ((mark: string) => Spelled | null) | null): Spelled | null {
  for (const face of faces) {
    const [shape] = face.shapes[`${mark}|sign`] ?? [];
    if (shape !== undefined) return { signs: shape.signs, width: shape.width };
  }
  // While the file is only being checked, it is enough to know about how wide it will be.
  return other === null ? { signs: [], width: mark === '\u061F' ? 0.45 : 0.28 } : other(mark);
}

/** Two words written with a space between them. */
function spellPhrase(text: string, face: FaceLetters): Spelled | null {
  let out: Spelled = { signs: [], width: 0 };
  for (const [i, word] of text.split(' ').reverse().entries()) {
    const own = spellText(word, face);
    if (own === null) return null;
    const at = out.width + (i === 0 ? 0 : 0.28);
    out = { signs: [...out.signs, ...own.signs.map((s) => ({ ...s, x: at + s.x }))], width: at + own.width };
  }
  return out;
}

export interface PageWords {
  readonly findings: readonly DirectionFinding[];
  /** The changes that belong to some of the findings. */
  readonly changesFor: (ids: ReadonlySet<string>) => readonly LineChange[];
  /** The lines among them that are written anew as a whole. */
  readonly linesFor: (ids: ReadonlySet<string>) => readonly BrokenLine[];
}

const FAR_FROM_USUAL = 1.45;

export function findWords(look: PageLook, program: PageProgram, written: readonly (WrittenLetter | null)[], letters: FileLetters, refOf: (w: WrittenLetter) => string | null, isOpen: (letters: readonly number[]) => boolean, otherMarks: ((mark: string) => Spelled | null) | null = null): PageWords {
  const broken = findBroken(look);
  const found = findOn(look, written, letters, new Set(broken.map((b) => b.line)));
  const idOf = (f: Found): string => `${String(look.pageIndex)}-${f.key}`;
  const faceOf = (f: Found): FaceLetters | undefined => {
    const own = written[f.letters[0] ?? -1];
    if (own === undefined || own === null) return undefined;
    const key = LetterCollector.faceKey(lookOfFont(own.font));
    return letters.faces.find((o) => faceKey(o) === key);
  };
  /** Everything that is to change about the same letters, as one word. */
  const putFor = (all: readonly Found[]): Spelled | null => {
    const [f] = all;
    const own = f === undefined ? undefined : faceOf(f);
    if (f === undefined || own === undefined) return null;
    if (f.kind === 'range') return turnedRange(look, written, f, refOf);
    if (f.kind === 'digits') return spellNumber(f.to, [own, ...letters.faces.filter((o) => o !== own && o.bold === own.bold && !o.italic).sort((a, b) => Number(b.family === letters.mainFont) - Number(a.family === letters.mainFont))]);
    if (f.kind === 'marks') return spellMark(f.to, [own, ...letters.faces.filter((o) => o !== own).sort((a, b) => Number(b.bold === own.bold) - Number(a.bold === own.bold))], otherMarks);
    const face = all.some((o) => o.kind === 'font') ? faceBy(letters, letters.mainFont, own) : own;
    const spelling = all.find((o) => o.kind === 'spelling');
    if (face === undefined || f.word === null) return null;
    return spelling === undefined ? spell(f.word.units, face) : spellPhrase(spelling.to, face);
  };
  const widthNow = (f: Found): number => (f.x1 - f.x0) / (look.page.letters[f.letters[0] ?? -1]?.unit ?? 1);

  const byKey = new Map<string, Found[]>();
  for (const f of found) byKey.set(f.key, [...(byKey.get(f.key) ?? []), f]);
  const possible = new Map<Found, boolean>();
  for (const list of byKey.values()) {
    const put = list.map((f) => { const p = isOpen(f.letters) && canWrite(program, look.page, f.letters) ? putFor([f]) : null; return p === null || p.width === 0 ? null : widthNow(f) / p.width; });
    const usual = put.filter((r) => r !== null).sort((a, b) => a - b);
    const middle = usual[Math.floor(usual.length / 2)] ?? 1;
    // One word that would come out much wider or narrower than the others was not read right.
    list.forEach((f, i) => { const r = put[i] ?? null; possible.set(f, r !== null && (f.kind !== 'font' || (r < middle * FAR_FROM_USUAL && r > middle / FAR_FROM_USUAL))); });
  }

  // A phrase in another font changes as a whole or not at all: half of it would look worse than before. In a long one a word may stay.
  const phrases = phrasesOf(look, found.filter((f) => f.kind === 'font'));
  // "9:30" is one number for whoever reads it.
  const joined: Found[][] = [];
  for (const f of found.filter((o) => o.kind === 'digits').sort((a, b) => a.key.localeCompare(b.key) || a.line.line.y - b.line.line.y || a.x0 - b.x0)) {
    const last = joined.at(-1)?.at(-1);
    if (last !== undefined && last.key === f.key && last.line === f.line && f.x0 - last.x1 < f.line.line.size * 0.6 && !f.line.line.clusters.some((c) => c.kind === 'space' && c.x0 > last.x0 && c.x1 < f.x1)) joined.at(-1)?.push(f); else joined.push([f]);
  }
  const holdTogether = (): void => {
    for (const number of joined) if (number.some((f) => possible.get(f) !== true)) for (const f of number) possible.set(f, false);
    for (const phrase of phrases) {
      const stay = phrase.filter((f) => possible.get(f) !== true).length;
      if (stay > (phrase.length >= 10 ? phrase.length * 0.1 : 0)) for (const f of phrase) possible.set(f, false);
    }
  };
  holdTogether();
  const changesFor = (ids: ReadonlySet<string>): readonly LineChange[] => {
    const chosen = found.filter((f) => ids.has(idOf(f)) && possible.get(f) === true);
    const lines = new Map<SeenLine, { words: WordChange[]; sameSize: boolean }>();
    const done = new Set<number>();
    for (const f of chosen) {
      const anchor = f.letters[0] ?? -1;
      if (f.letters.some((l) => done.has(l))) continue;
      const together = chosen.filter((o) => o.letters[0] === anchor && o.line === f.line);
      const put = putFor(together) ?? putFor([f]);
      if (put === null) continue;
      for (const l of f.letters) done.add(l);
      const line = lines.get(f.line) ?? { words: [], sameSize: false };
      line.words.push({ letters: f.letters, x0: f.x0, x1: f.x1, put });
      line.sameSize ||= f.kind === 'font';
      lines.set(f.line, line);
    }
    return [...lines].map(([line, { words, sameSize }]) => ({ line, words, sameSize }));
  };
  const crowded = new Set<string>();
  for (const [key, list] of byKey) {
    const { full } = planChanges(look, changesFor(new Set([list[0] === undefined ? '' : idOf(list[0])])));
    if (full.size === 0) continue;
    crowded.add(key);
    for (const f of list) if (full.has(f.line)) possible.set(f, false);
  }
  holdTogether();

  const findings = [...byKey].map(([, list]): DirectionFinding => {
    const [first] = list;
    const can = list.filter((f) => possible.get(f) === true).length;
    const boxes = list.map((f) => { const [, y0, , y1] = boxOf(f.line.line); return [f.x0, y0, f.x1, y1] as const; });
    const { width, height } = look.page;
    const [x0, y0, x1, y1] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    const words = list.map((f) => (f.word === null ? f.from : textOfWord(f.word)));
    return {
      id: first === undefined ? '' : idOf(first), pageIndex: look.pageIndex, kinds: [first?.kind ?? 'font'], text: first?.kind === 'spelling' || first?.kind === 'range' || first?.kind === 'marks' ? first.to : wordsInOrder(list, words),
      box: { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height },
      level: can > 0 ? 'choice' : 'look', reason: can > 0 ? 'your-choice' : crowded.has(first?.key ?? '') ? 'no-space' : 'no-letters',
      change: { from: first?.kind === 'digits' ? '' : first?.from ?? '', to: first?.kind === 'digits' ? (first.key === 'n1' ? '123' : '١٢٣') : first?.to ?? '', can, all: list.length, ...(first?.doubtful === true ? { doubtful: true } : {}) },
    };
  });

  const lettersOf = (s: SeenLine): readonly number[] => [...s.line.clusters, ...s.line.loose].flatMap((c) => c.letters);
  const again = (['broken', 'garbled'] as const).flatMap((kind): DirectionFinding[] => {
    const all = broken.filter((b) => b.kind === kind);
    const can = all.filter((b) => isOpen(lettersOf(b.line)) && canWrite(program, look.page, lettersOf(b.line)));
    if (all.length === 0) return [];
    const boxes = all.map((b) => boxOf(b.line.line));
    const { width, height } = look.page;
    const [x0, y0, x1, y1] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    const text = all.map((b) => b.text).join(' ');
    return [{
      id: `${String(look.pageIndex)}-${kind === 'broken' ? 'x' : 'g'}`, pageIndex: look.pageIndex, kinds: [kind], text: text.length > 160 ? `${text.slice(0, 160).replace(/\s+\S*$/u, '')}…` : text,
      box: { x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height }, level: can.length > 0 ? 'fix' : 'look', reason: null, change: { from: '', to: '', can: can.length, all: all.length },
    }];
  });
  const linesFor = (ids: ReadonlySet<string>): readonly BrokenLine[] =>
    broken.filter((b) => ids.has(`${String(look.pageIndex)}-${b.kind === 'broken' ? 'x' : 'g'}`) && isOpen(lettersOf(b.line)) && canWrite(program, look.page, lettersOf(b.line)));
  // As they come on the page: from the top, and in a line from the right.
  const inOrder = [...findings].sort((a, b) => (Math.abs(a.box.y - b.box.y) > 0.004 ? a.box.y - b.box.y : b.box.x + b.box.w - a.box.x - a.box.w));
  return { findings: [...again, ...inOrder], changesFor, linesFor };
}

/** Words of one font that follow each other in a paragraph, with no word of another font between them. */
function phrasesOf(look: PageLook, found: readonly Found[]): readonly (readonly Found[])[] {
  const out: Found[][] = [];
  const byLetter = new Map(found.map((f) => [f.letters[0] ?? -1, f] as const));
  for (const paragraph of paragraphsOf(look.lines)) {
    let phrase: Found[] = [];
    for (const s of paragraph) {
      for (const word of [...wordsOfLine(look.page, s.line)].reverse()) {
        const f = byLetter.get(word.units[0]?.signs[0] ?? -1);
        if (f === undefined || (phrase[0] !== undefined && phrase[0].key !== f.key)) { if (phrase.length > 0) out.push(phrase); phrase = []; }
        if (f !== undefined) phrase.push(f);
      }
    }
    if (phrase.length > 0) out.push(phrase);
  }
  return out;
}

/** The first words of a list as they are read: from the right, line by line. */
function wordsInOrder(list: readonly Found[], words: readonly string[]): string {
  const sorted = list.map((f, i) => ({ f, text: words[i] ?? '' })).sort((a, b) => a.f.line.line.y - b.f.line.line.y || b.f.x0 - a.f.x0);
  const shown = sorted.slice(0, 8).map((o) => o.text).join(list[0]?.kind === 'digits' ? '، ' : ' ');
  return sorted.length > 8 ? `${shown}…` : shown;
}
