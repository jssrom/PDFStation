import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFDocument, type PDFRef } from 'pdf-lib';
import { readPageProgram, storedLetters, type ContentStream, type Step, type Token } from '../campus/pageProgram';
import { LetterSize } from '../campus/singleLetters';
import type { Rect } from '../../inspection/pageCoverScan';
import { widthOfCode } from './fontWidths';
import type { Matrix6, PageLetters } from './pageLetters';

/**
 * Moves letters and lines of a page inside the file. The letters stay the same letters in the same
 * font: a PDF can say "a little to the right" before any of them, and that is all that is written.
 */

/** Text written by one step of the page: which letters, and where that is written. */
export interface TextStep {
  readonly step: Step;
  readonly place: PaintStep;
  readonly strings: readonly { readonly token: Token; readonly codes: readonly string[] }[];
  /** The reused part of the file it is in. */
  readonly form: PDFRef | null;
  /** Where its block of text begins, and how that place is stretched and turned. */
  readonly block: { readonly at: number; readonly matrix: Matrix6 } | null;
  /** The size of the letters, the space after each of them, how far they are stretched (100: not at all) and raised. */
  readonly pen: Pen;
  readonly font: LetterSize['font'];
  /** Where the file says in so many words what the letters of this step are read as. */
  readonly says: readonly { readonly stream: ContentStream; readonly token: Token }[];
}
interface Pen { readonly size: number; readonly spacing: number; readonly stretch: number; readonly rise: number }
/** Steps between "keep the settings" and "take them back", or a reused part of the file at the place where it is drawn. */
interface Group {
  readonly stream: ContentStream;
  /** Just after it begins, or for a reused part where it is asked for. */
  readonly from: number;
  /** Only for a reused part. */
  readonly to: number | null;
  readonly form: PDFRef | null;
  readonly matrix: Matrix6;
  /** What is painted in it. */
  readonly holds: PaintStep[];
}
interface PaintStep {
  readonly stream: ContentStream;
  readonly from: number;
  readonly to: number;
  readonly form: PDFRef | null;
  /** How the page is stretched where it is painted. */
  readonly matrix: Matrix6;
  /** The groups around it, from the outermost. */
  readonly groups: readonly Group[];
}
interface DrawStep {
  readonly step: PaintStep;
  /** It also cuts off what comes after it, or draws an outline too. */
  readonly more: boolean;
  /** The commands that chose its colour. */
  readonly colour: string;
}

export interface PageProgram {
  readonly texts: readonly TextStep[];
  readonly draws: readonly DrawStep[];
  readonly pictures: readonly PaintStep[];
  readonly streams: readonly ContentStream[];
  /** The reused parts of the file that it draws, and those that the page itself asks for. */
  readonly forms: readonly PDFRef[];
  readonly ownForms: readonly PDFRef[];
}

const PATH_RX = /^(?:m|l|c|v|y|h|re|W|W\*)$/;
const FILL_RX = /^(?:f|F|f\*)$/;
const STROKE_RX = /^[Ss]$/;
const BOTH_RX = /^(?:B|B\*|b|b\*)$/;

const LEVEL: Matrix6 = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix6, n: Matrix6): Matrix6 => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
function undo(m: Matrix6): Matrix6 | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** A reused part can bring a stretch of its own. */
function matrixOf(doc: PDFDocument, ref: PDFRef): Matrix6 {
  const part = doc.context.lookup(ref);
  const own = part instanceof PDFRawStream ? part.dict.lookup(PDFName.of('Matrix')) : undefined;
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = own instanceof PDFArray ? own.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : [];
  return [a, b, c, d, e, f];
}

/** Reads where every letter and every drawing of a page is written, or null when that cannot be told apart. */
export function readProgram(doc: PDFDocument, pageIndex: number): PageProgram | null {
  const texts: TextStep[] = [];
  const draws: DrawStep[] = [];
  const pictures: PaintStep[] = [];
  const groups: Group[] = [];
  let ctm: Matrix6 = LEVEL;
  const kepts: Matrix6[] = [];
  const forms: PDFRef[] = [];
  const ownForms: PDFRef[] = [];
  const inForms: PDFRef[] = [];
  const letterSize = new LetterSize();
  const unread = { found: false };
  let path: { from: number; clips: boolean } | null = null;
  /** What is in force at this point of the page: the settings and the colour. */
  let state = { settings: '', space: '', colour: '0 g ' };
  const kept: (typeof state)[] = [];
  let block: TextStep['block'] = null;
  let pen: Pen = { size: 0, spacing: 0, stretch: 100, rise: 0 };
  const pens: Pen[] = [];
  const outside: { readonly pen: Pen; readonly pens: number; readonly ctm: Matrix6; readonly kepts: number; readonly groups: number }[] = [];
  const says: (TextStep['says'][number] | null)[] = [];
  const paint = (stream: ContentStream, from: number, to: number): PaintStep => {
    const step: PaintStep = { stream, from, to, form: inForms.at(-1) ?? null, matrix: ctm, groups: [...groups] };
    for (const g of groups) g.holds.push(step);
    return step;
  };
  const streams = readPageProgram(doc, doc.getPage(pageIndex), {
    picture: ({ stream, operands, at }) => { pictures.push(paint(stream, operands[0]?.from ?? at.from, at.to)); },
    enterForm: (ref, { stream, operands, at }) => {
      letterSize.enterForm();
      outside.push({ pen, pens: pens.length, ctm, kepts: kepts.length, groups: groups.length });
      groups.push({ stream, from: operands[0]?.from ?? at.from, to: at.to, form: inForms.at(-1) ?? null, matrix: ctm, holds: [] });
      ctm = times(matrixOf(doc, ref), ctm);
      forms.push(ref);
      if (inForms.length === 0) ownForms.push(ref);
      inForms.push(ref);
      path = null;
    },
    leaveForm: () => {
      letterSize.leaveForm();
      inForms.pop();
      path = null;
      const back = outside.pop();
      if (back === undefined) return;
      ({ pen, ctm } = back);
      pens.length = back.pens;
      kepts.length = back.kepts;
      groups.length = back.groups;
    },
    step: (step) => {
      const { op, at, operands, stream } = step;
      const form = inForms.at(-1) ?? null;
      const number = (i: number): number => { const t = operands.at(i); return t === undefined ? 0 : Number(stream.text.slice(t.from, t.to)); };
      if (op === 'q') {
        groups.push({ stream, from: at.to, to: null, form, matrix: ctm, holds: [] });
        kepts.push(ctm);
        pens.push(pen);
      } else if (op === 'Q') {
        const outer = outside.at(-1);
        if (pens.length > (outer?.pens ?? 0)) {
          pen = pens.pop() ?? pen;
          ctm = kepts.pop() ?? ctm;
          groups.pop();
        }
      } else if (op === 'cm') ctm = times([number(0), number(1), number(2), number(3), number(4), number(5)], ctm);
      else if (op === 'Tf') pen = { ...pen, size: number(-1) };
      else if (op === 'Tc') pen = { ...pen, spacing: number(-1) };
      else if (op === 'Tz') pen = { ...pen, stretch: number(-1) };
      else if (op === 'Ts') pen = { ...pen, rise: number(-1) };
      else if (op === '"') pen = { ...pen, spacing: number(-2) };
      else if (op === 'BMC') says.push(null);
      else if (op === 'BDC') {
        const token = operands.at(-1);
        says.push(token?.kind === 'dict' && stream.text.slice(token.from, token.to).includes('/ActualText') ? { stream, token } : null);
      } else if (op === 'EMC') says.pop();
      if (form === null) {
        const text = stream.text.slice(operands[0]?.from ?? at.from, at.to);
        if (op === 'q') kept.push(state);
        else if (op === 'Q') state = kept.pop() ?? state;
        else if (op === 'gs') state = { ...state, settings: `${state.settings}${text} ` };
        else if (op === 'cs') state = { ...state, space: `${text} `, colour: '' };
        else if (op === 'sc' || op === 'scn') state = { ...state, colour: `${text} ` };
        else if (op === 'g' || op === 'rg' || op === 'k') state = { ...state, space: '', colour: `${text} ` };
        else if (op === 'BT') block = { at: at.from, matrix: ctm };
      }
      if (PATH_RX.test(op)) {
        path ??= { from: operands[0]?.from ?? at.from, clips: false };
        if (op.startsWith('W')) path.clips = true;
        return;
      }
      const count = BOTH_RX.test(op) ? 2 : FILL_RX.test(op) || STROKE_RX.test(op) ? 1 : 0;
      for (let i = 0; i < count; i += 1) draws.push({ step: paint(stream, path?.from ?? at.from, at.to), more: count > 1 || (path?.clips ?? false), colour: `${state.settings}${state.space}${state.colour}` });
      if (count > 0 || op === 'n') { path = null; return; }
      if (op === 'sh') paint(stream, at.from, at.to);
      if (letterSize.follow(step) || !(op === 'Tj' || op === 'TJ' || op === "'" || op === '"')) return;
      const place = paint(stream, at.from, at.to);
      const size = letterSize.now;
      if (size === null) { unread.found = true; return; }
      const strings = (op === 'TJ' ? operands : operands.slice(-1)).filter((t) => t.kind === 'string');
      texts.push({ step, place, form, pen, font: letterSize.font, says: says.filter((o) => o !== null), block: form === null ? block : null, strings: strings.map((token) => ({ token, codes: storedLetters(stream.text.slice(token.from, token.to)).match(new RegExp(`.{1,${String(size * 2)}}`, 'g')) ?? [] })) });
    },
  });
  return unread.found ? null : { texts, draws, pictures, streams, forms, ownForms };
}

export const lettersIn = (program: PageProgram): number => program.texts.reduce((n, t) => n + t.strings.reduce((m, s) => m + s.codes.length, 0), 0);

/** The two readings of a page agree on how many letters it has, so letters can be found by counting. */
export const canMoveText = (program: PageProgram | null, page: PageLetters): program is PageProgram => program !== null && lettersIn(program) === page.letters.length;
export const canMoveDrawings = (program: PageProgram, page: PageLetters): boolean => program.draws.length === page.steps;
export const canMovePictures = (program: PageProgram, page: PageLetters): boolean => program.pictures.length === page.pictures.length;

export interface PageMoves {
  /** How far to the right, in points on the page as people see it. */
  readonly letters: ReadonlyMap<number, number>;
  /** The part of it that a letter goes together with its cell, its box or its column. */
  readonly carried: ReadonlyMap<number, number>;
  readonly drawings: ReadonlyMap<number, number>;
  /** Drawings that are seen in a mirror afterwards: what stood at x stands at this number less x. */
  readonly mirrored: ReadonlyMap<number, number>;
  readonly pictures: ReadonlyMap<number, number>;
  /** Drawings that go somewhere else on the page or get another width, such as the line under a word. */
  readonly reshaped?: ReadonlyMap<number, Matrix6>;
  /** Pictures that are seen in a mirror, given as in `mirrored`. */
  readonly shadows: ReadonlyMap<number, number>;
  /** Lone brackets that have to face the other way. They are drawn in a mirror, at the place where they go. */
  readonly flipped: ReadonlySet<number>;
  /**
   * Coloured boxes that are painted after a word that now stands on them, such as the next cell of a
   * table. They have to be painted before it: the drawing step, with the letter it goes under.
   */
  readonly earlier: ReadonlyMap<number, number>;
  /** Words that are written anew, each at the first of the letters it takes the place of. */
  readonly writes?: ReadonlyMap<number, NewWord>;
  /** The other letters that are taken out. */
  readonly removed?: ReadonlySet<number>;
}

/** One sign that is drawn: which font of the file, its number there, and its place on the page. */
export interface NewSign { readonly font: PDFRef; readonly code: string; readonly text: string; readonly plain: string | null; readonly x: number; readonly y: number; readonly width: number }
export interface NewWord {
  /** From left to right. */
  readonly signs: readonly NewSign[];
  /** How large the letters are beside the old ones, and how far they are stretched to the side. */
  readonly scale: number;
  readonly stretch: number;
}

/** Where a drawing is seen afterwards. */
export function placeAfter(step: number, [x0, y0, x1, y1]: Rect, moves: Pick<PageMoves, 'drawings' | 'mirrored'>): Rect {
  const axis = moves.mirrored.get(step);
  if (axis !== undefined) return [axis - x1, y0, axis - x0, y1];
  const by = moves.drawings.get(step) ?? 0;
  return [x0 + by, y0, x1 + by, y1];
}

export function pictureAfter(index: number, [x0, y0, x1, y1]: Rect, moves: Pick<PageMoves, 'pictures' | 'shadows'>): Rect {
  const axis = moves.shadows.get(index);
  if (axis !== undefined) return [axis - x1, y0, axis - x0, y1];
  const by = moves.pictures.get(index) ?? 0;
  return [x0 + by, y0, x1 + by, y1];
}

/** Whether a box can be painted earlier: a plain colour, straight on the page. */
export function canPaintEarlier(program: PageProgram, page: PageLetters, moves: PageMoves): boolean {
  return [...moves.earlier].every(([step, letter]) => {
    const draw = program.draws[step];
    const text = textOfLetter(program, letter);
    return draw !== undefined && !draw.more && draw.step.form === null && text?.block !== null && text !== null && undo(text.block.matrix) !== null &&
      page.shapes.filter((s) => s.step === step).length === 1 && page.shapes.some((s) => s.step === step && s.plain);
  });
}

/** Whether these brackets can be drawn in a mirror: that takes knowing the size and the stretch of the text. */
export function canFlip(program: PageProgram, page: PageLetters, letters: ReadonlySet<number>): boolean {
  return [...letters].every((index) => {
    const pen = textOfLetter(program, index)?.pen;
    const letter = page.letters[index];
    return pen !== undefined && letter !== undefined && letter.bracket !== null && letter.outline === null && letter.width > 0 && Number.isFinite(pen.size + pen.spacing + pen.stretch) && pen.size !== 0 && pen.stretch !== 0;
  });
}

function textOfLetter(program: PageProgram, letter: number): TextStep | null {
  let index = 0;
  for (const t of program.texts) {
    index += t.strings.reduce((n, s) => n + s.codes.length, 0);
    if (letter < index) return t;
  }
  return null;
}

const exactly = (m: Matrix6): string => m.map((n) => String(Number(n.toFixed(6)))).join(' ');

interface DrawingChange { readonly stream: ContentStream; readonly form: PDFRef | null; readonly puts: readonly { readonly from: number; readonly to: number; readonly put: string }[] }

/**
 * What to write so that drawings and pictures go where they should. Where all that is painted in a group changes in the
 * same way, the whole group does, words included: a frame around it would cut them off at their new place. `together`
 * are the words that go with their group.
 */
function changesOf(program: PageProgram, page: PageLetters, moves: PageMoves): { readonly changes: readonly DrawingChange[]; readonly together: ReadonlySet<PaintStep> } {
  /** For every step: from its own places to the page, and what happens there. */
  const wanted = new Map<PaintStep, { readonly seen: Matrix6; readonly by: Matrix6 }>();
  const matrices = new Map(page.shapes.map((o) => [o.step, o.matrix] as const));
  program.draws.forEach(({ step: place }, step) => {
    const [by, axis, seen] = [moves.drawings.get(step) ?? 0, moves.mirrored.get(step), matrices.get(step)];
    if (moves.earlier.has(step) || seen === undefined) return;
    const other = moves.reshaped?.get(step);
    if (other !== undefined) { wanted.set(place, { seen, by: other }); return; }
    if (axis !== undefined) wanted.set(place, { seen, by: [-1, 0, 0, 1, axis, 0] });
    else if (by !== 0) wanted.set(place, { seen, by: [1, 0, 0, 1, by, 0] });
  });
  program.pictures.forEach((place, i) => {
    const [by, seen] = [moves.pictures.get(i) ?? 0, page.pictures[i]?.matrix];
    const axis = moves.shadows.get(i);
    if (seen !== undefined && axis !== undefined) wanted.set(place, { seen, by: [-1, 0, 0, 1, axis, 0] });
    else if (by !== 0 && seen !== undefined) wanted.set(place, { seen, by: [1, 0, 0, 1, by, 0] });
  });

  const words = new Set<PaintStep>();
  let index = 0;
  for (const { place, strings } of program.texts) {
    const count = strings.reduce((n, t) => n + t.codes.length, 0);
    const by = moves.carried.get(index) ?? 0;
    let same = by !== 0;
    for (let i = index; same && i < index + count; i += 1) same = Math.abs((moves.carried.get(i) ?? 0) - by) < 0.01;
    if (same) { wanted.set(place, { seen: times(place.matrix, page.fromFile), by: [1, 0, 0, 1, by, 0] }); words.add(place); }
    index += count;
  }

  const together = new Set<PaintStep>();
  const out: DrawingChange[] = [];
  const alike = new Map<Group, boolean>();
  const done = new Set<string | Group>();
  for (const [step, { seen, by }] of wanted) {
    const group = step.groups.find((g) => {
      const known = alike.get(g) ?? g.holds.every((o) => wanted.get(o)?.by.every((n, i) => Math.abs(n - (by[i] ?? 0)) < 0.01) === true);
      alike.set(g, known);
      return known;
    });
    const inside = undo(step.matrix);
    if (words.has(step)) {
      if (group === undefined || inside === null) continue;
      together.add(step);
    }
    if (group !== undefined && inside !== null) {
      if (done.has(group)) continue;
      done.add(group);
      const there = times(times(group.matrix, inside), seen);
      const back = undo(there);
      if (back === null) continue;
      const change = `${exactly(times(times(there, by), back))} cm `;
      out.push({ stream: group.stream, form: group.form, puts: group.to === null ? [{ from: group.from, to: group.from, put: ` ${change}` }] : [{ from: group.from, to: group.from, put: `q ${change}` }, { from: group.to, to: group.to, put: ' Q' }] });
      continue;
    }
    const back = undo(seen);
    // A drawing that is filled and has an outline counts twice, and is written once.
    const place = `${String(program.streams.indexOf(step.stream))}:${String(step.from)}`;
    if (back === null || done.has(place)) continue;
    done.add(place);
    out.push({ stream: step.stream, form: step.form, puts: [{ from: step.from, to: step.from, put: `q ${exactly(times(times(seen, by), back))} cm ` }, { from: step.to, to: step.to, put: ' Q' }] });
  }
  return { changes: out, together };
}

/** The reused parts of the file that have to be written anew. */
export function partsToChange(program: PageProgram, page: PageLetters, moves: PageMoves): ReadonlySet<PDFRef> {
  const parts = new Set<PDFRef>();
  const { changes, together } = changesOf(program, page, moves);
  let index = 0;
  for (const { form, place, strings } of program.texts) {
    const own = (i: number): number => (moves.letters.get(i) ?? 0) - (together.has(place) ? moves.carried.get(i) ?? 0 : 0);
    const count = strings.reduce((n, t) => n + t.codes.length, 0);
    if (form !== null && !parts.has(form)) for (let i = index; i < index + count; i += 1) if (Math.abs(own(i)) > 0.0005 || moves.flipped.has(i) || moves.writes?.has(i) === true || moves.removed?.has(i) === true) { parts.add(form); break; }
    index += count;
  }
  for (const { form } of changes) if (form !== null) parts.add(form);
  return parts;
}

const written = (n: number): string => String(Math.round(n * 1000) / 1000);

/** The words a file gives for some letters, taken out of what it says about them. */
const withoutActualText = (dict: string): string => dict.replace(/\/ActualText\s*(?:<[^>]*>|\((?:\\[\s\S]|[^\\)])*\))/, '');

/** Letters can only be taken out, and others written, where the size and the name of the font are known. */
export function canWrite(program: PageProgram, page: PageLetters, letters: readonly number[]): boolean {
  let index = 0;
  const wanted = new Set(letters);
  for (const { font, pen, step, strings } of program.texts) {
    for (let n = strings.reduce((sum, s) => sum + s.codes.length, 0); n > 0; n -= 1) {
      if (wanted.has(index)) {
        const letter = page.letters[index];
        if (letter === undefined || font.dict === null || font.name === null || !(pen.size !== 0 && pen.stretch > 0 && letter.unit > 0) || step.resources === undefined) return false;
      }
      index += 1;
    }
  }
  return true;
}

/** The name under which a page knows a font. It is added to the list of the page when it is not there yet. */
function nameOfFont(resources: PDFDict, ref: PDFRef): string {
  const known = resources.lookup(PDFName.of('Font'));
  const fonts = known instanceof PDFDict ? known : PDFDict.withContext(resources.context);
  if (fonts !== known) resources.set(PDFName.of('Font'), fonts);
  for (const [name, value] of fonts.entries()) if (value === ref) return name.toString();
  const name = `PS${String(ref.objectNumber)}`;
  fonts.set(PDFName.of(name), ref);
  return `/${name}`;
}

/**
 * What to write for a new word in the middle of a line of text. The pen stands at `pen` and has to stand at
 * `back` afterwards, both in points on the page, and all settings are as before.
 */
function wordAt(word: NewWord, letter: { readonly unit: number; readonly size: number; readonly y: number }, text: TextStep, from: number, back: number): string {
  const { pen, font, step: { resources } } = text;
  if (resources === undefined) return '';
  const unit = letter.unit * word.scale * word.stretch;
  let [at, name, rise] = [from, '', pen.rise];
  let out = `]TJ ${written(pen.stretch * word.stretch)} Tz 0 Tc `;
  for (const s of word.signs) {
    const own = nameOfFont(resources, s.font);
    if (own !== name) { out += `${own} ${written(pen.size * word.scale)} Tf `; name = own; }
    const up = pen.rise + ((letter.y - s.y) / letter.size) * pen.size;
    if (Math.abs(up - rise) > 0.001) { out += `${written(up)} Ts `; rise = up; }
    const by = ((at - s.x) * 1000) / unit;
    const draw = `[${Math.abs(by) < 0.001 ? '' : `${written(by)} `}<${s.code}>]TJ `;
    // Said letter by letter: a reader that gets a whole word would turn it around once more.
    out += s.plain === null ? draw : `/Span <</ActualText <FEFF${Array.from({ length: s.plain.length }, (_, i) => (s.plain ?? '').charCodeAt(i).toString(16).padStart(4, '0')).join('')}>>> BDC ${draw}EMC `;
    at = s.x + s.width * unit;
  }
  if (rise !== pen.rise) out += `${written(pen.rise)} Ts `;
  return `${out}/${font.name ?? ''} ${written(pen.size)} Tf ${written(pen.stretch)} Tz ${written(pen.spacing)} Tc [ ${written(((at - back) * 1000) / letter.unit)} `;
}

/** Writes the moves into the page. `toStored` turns a place on the page into one in the file. The document still has to be saved. */
export function moveOnPage(program: PageProgram, page: PageLetters, moves: PageMoves, toStored: (area: Rect) => Rect): void {
  const { changes, together } = changesOf(program, page, moves);
  let index = 0;
  for (const text of program.texts) {
    const { step: { op, at, operands, stream }, place, strings, pen, font } = text;
    let shifted = 0;
    let unit = 0;
    const anew: true[] = [];
    const words = strings.map(({ token, codes }) => {
      let out = '';
      let run = '';
      let changed = false;
      for (const code of codes) {
        const letter = page.letters[index];
        const by = (moves.letters.get(index) ?? 0) - (together.has(place) ? moves.carried.get(index) ?? 0 : 0);
        const flip = moves.flipped.has(index);
        const word = moves.writes?.get(index);
        if (letter !== undefined && font.dict !== null && (word !== undefined || moves.removed?.has(index) === true)) {
          index += 1;
          if (run.length > 0) out += `<${run}>`;
          run = '';
          const advance = (widthOfCode(font.dict, code) ?? letter.width / letter.unit) + pen.spacing / pen.size;
          const pens = letter.x + shifted;
          out += word === undefined ? ` ${written(-advance * 1000)} ` : wordAt(word, letter, text, pens, pens + advance * letter.unit);
          unit = letter.unit;
          changed = true;
          anew.push(true);
          continue;
        }
        index += 1;
        if (letter !== undefined && Math.abs(by - shifted) > 0.0005) {
          if (run.length > 0) out += `<${run}>`;
          run = '';
          out += ` ${written(((shifted - by) * 1000) / letter.unit)} `;
          shifted = by;
          changed = true;
        }
        unit = letter?.unit ?? unit;
        if (flip && letter !== undefined) {
          // In a mirror the letter is drawn from its right side to the left, and the pen goes back over it.
          if (run.length > 0) out += `<${run}>`;
          run = '';
          const width = letter.width / Math.abs(letter.unit);
          const step = width + pen.spacing / pen.size;
          out += ` ${written(-width * 1000)} ]TJ ${written(-pen.stretch)} Tz [<${code}>]TJ ${written(pen.stretch)} Tz [ ${written((width - 2 * step) * 1000)} `;
          changed = true;
          continue;
        }
        run += code;
      }
      return { token, changed, text: `${out}${run.length > 0 || out.length === 0 ? `<${run}>` : ''}` };
    });
    if (!words.some((w) => w.changed)) continue;
    // What the file says about the old letters is not true of the new ones.
    if (anew.length > 0) for (const { stream: own, token } of text.says) own.changes.push({ from: token.from, to: token.to, put: withoutActualText(own.text.slice(token.from, token.to)) });
    // What comes after counts on the pen being where it was.
    const back = shifted === 0 ? '' : ` ${written((shifted * 1000) / unit)}`;
    if (op === 'TJ') {
      words.forEach((w, i) => { stream.changes.push({ from: w.token.from, to: w.token.to, put: `${w.text}${i === words.length - 1 ? back : ''}` }); });
      continue;
    }
    const slice = (t: Token | undefined): string => (t === undefined ? '' : stream.text.slice(t.from, t.to));
    const first = op === '"' && operands.length >= 3 ? operands.at(-3) : operands.at(-1);
    const before = op === 'Tj' ? '' : op === "'" ? 'T* ' : `${slice(operands.at(-3))} Tw ${slice(operands.at(-2))} Tc T* `;
    stream.changes.push({ from: first?.from ?? at.from, to: at.to, put: `${before}[${words.map((w) => w.text).join('')}${back}]TJ` });
  }
  for (const { stream, puts } of changes) stream.changes.push(...puts);
  for (const [step, letter] of [...moves.earlier].sort(([a], [b]) => a - b)) {
    const draw = program.draws[step];
    const block = textOfLetter(program, letter)?.block;
    const back = block === undefined || block === null ? null : undo(block.matrix);
    const shape = page.shapes.find((s) => s.step === step);
    if (draw === undefined || block === undefined || block === null || back === null || shape === undefined) continue;
    const [x0, y0, x1, y1] = toStored(placeAfter(step, shape.rect, moves));
    draw.step.stream.changes.push(
      { from: block.at, to: block.at, put: `q ${exactly(back)} cm ${draw.colour}${[x0, y0, x1 - x0, y1 - y0].map(written).join(' ')} re f Q ` },
      { from: draw.step.from, to: draw.step.to, put: ' ' },
    );
  }
  for (const stream of program.streams) stream.write();
}

/** Reused parts that got a copy of their own for one page. */
export class PartCopies {
  private readonly made: { readonly from: PDFRef; readonly copy: PDFRef; readonly put: (ref: PDFRef) => void }[] = [];
  constructor(private readonly doc: PDFDocument) {}

  /** Gives a page its own copy of parts that other pages use too, so that it can be changed alone. */
  giveOwn(pageIndex: number, parts: ReadonlySet<PDFRef>): void {
    if (parts.size === 0) return;
    const { node } = this.doc.getPage(pageIndex);
    const resources = node.Resources();
    const list = resources?.lookup(PDFName.of('XObject'));
    if (resources === undefined || !(list instanceof PDFDict)) return;
    const own = resources.clone(this.doc.context);
    const names = list.clone(this.doc.context);
    for (const [name, ref] of list.entries()) {
      const from = [...parts].find((p) => p === ref);
      const part = from === undefined ? undefined : this.doc.context.lookup(from);
      if (from === undefined || !(part instanceof PDFRawStream)) continue;
      const copy = this.doc.context.register(PDFRawStream.of(part.dict.clone(this.doc.context), part.contents));
      names.set(name, copy);
      this.made.push({ from, copy, put: (other) => { names.set(name, other); } });
    }
    own.set(PDFName.of('XObject'), names);
    node.set(PDFName.of('Resources'), own);
  }

  /** Pages whose copies came out the same share one. */
  joinEqual(): void {
    const kept: { readonly from: PDFRef; readonly copy: PDFRef; readonly bytes: Uint8Array }[] = [];
    for (const { from, copy, put } of this.made) {
      const part = this.doc.context.lookup(copy);
      if (!(part instanceof PDFRawStream)) continue;
      const bytes = part.contents;
      const twin = kept.find((k) => k.from === from && k.bytes.length === bytes.length && k.bytes.every((b, i) => b === bytes[i]));
      if (twin === undefined) { kept.push({ from, copy, bytes }); continue; }
      put(twin.copy);
      this.doc.context.delete(copy);
    }
  }
}
