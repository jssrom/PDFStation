import type { PDFDocument, PDFRef } from 'pdf-lib';
import { readPageProgram, storedLetters, type ContentStream, type Step, type Token } from '../campus/pageProgram';
import { LetterSize } from '../campus/singleLetters';
import type { Rect } from '../../inspection/pageCoverScan';
import type { PageLetters } from './pageLetters';

/**
 * Moves letters and lines of a page inside the file. The letters stay the same letters in the same
 * font: a PDF can say "a little to the right" before any of them, and that is all that is written.
 */

/** Text written by one step of the page: which letters, and where that is written. */
interface TextStep {
  readonly step: Step;
  readonly strings: readonly { readonly token: Token; readonly codes: readonly string[] }[];
  /** The reused part of the file it is in. */
  readonly form: PDFRef | null;
  /** Where its block of text begins, and how that place is stretched and turned. */
  readonly block: { readonly at: number; readonly matrix: Matrix6 } | null;
}
interface DrawStep {
  readonly stream: ContentStream;
  readonly from: number;
  readonly to: number;
  /** It also cuts off what comes after it, or draws an outline too. */
  readonly more: boolean;
  readonly form: PDFRef | null;
  /** The commands that chose its colour. */
  readonly colour: string;
}

export interface PageProgram {
  readonly texts: readonly TextStep[];
  readonly draws: readonly DrawStep[];
  readonly streams: readonly ContentStream[];
  readonly forms: readonly PDFRef[];
}

const PATH_RX = /^(?:m|l|c|v|y|h|re|W|W\*)$/;
const FILL_RX = /^(?:f|F|f\*)$/;
const STROKE_RX = /^[Ss]$/;
const BOTH_RX = /^(?:B|B\*|b|b\*)$/;

type Matrix6 = readonly [number, number, number, number, number, number];
const LEVEL: Matrix6 = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix6, n: Matrix6): Matrix6 => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
function undo(m: Matrix6): Matrix6 | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** Reads where every letter and every drawing of a page is written, or null when that cannot be told apart. */
export function readProgram(doc: PDFDocument, pageIndex: number): PageProgram | null {
  const texts: TextStep[] = [];
  const draws: DrawStep[] = [];
  const forms: PDFRef[] = [];
  const inForms: PDFRef[] = [];
  const letterSize = new LetterSize();
  const unread = { found: false };
  let path: { from: number; clips: boolean } | null = null;
  /** What is in force at this point of the page: the stretch, the settings and the colour. */
  let state = { matrix: LEVEL, settings: '', space: '', colour: '0 g ' };
  const kept: (typeof state)[] = [];
  let block: TextStep['block'] = null;
  const streams = readPageProgram(doc, doc.getPage(pageIndex), {
    enterForm: (ref) => { letterSize.enterForm(); forms.push(ref); inForms.push(ref); path = null; },
    leaveForm: () => { letterSize.leaveForm(); inForms.pop(); path = null; },
    step: (step) => {
      const { op, at, operands, stream } = step;
      const form = inForms.at(-1) ?? null;
      if (form === null) {
        const text = stream.text.slice(operands[0]?.from ?? at.from, at.to);
        if (op === 'q') kept.push(state);
        else if (op === 'Q') state = kept.pop() ?? state;
        else if (op === 'cm') {
          const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = operands.map((t) => Number(stream.text.slice(t.from, t.to)));
          state = { ...state, matrix: times([a, b, c, d, e, f], state.matrix) };
        } else if (op === 'gs') state = { ...state, settings: `${state.settings}${text} ` };
        else if (op === 'cs') state = { ...state, space: `${text} `, colour: '' };
        else if (op === 'sc' || op === 'scn') state = { ...state, colour: `${text} ` };
        else if (op === 'g' || op === 'rg' || op === 'k') state = { ...state, space: '', colour: `${text} ` };
        else if (op === 'BT') block = { at: at.from, matrix: state.matrix };
      }
      if (PATH_RX.test(op)) {
        path ??= { from: operands[0]?.from ?? at.from, clips: false };
        if (op.startsWith('W')) path.clips = true;
        return;
      }
      const count = BOTH_RX.test(op) ? 2 : FILL_RX.test(op) || STROKE_RX.test(op) ? 1 : 0;
      for (let i = 0; i < count; i += 1) draws.push({ stream, from: path?.from ?? at.from, to: at.to, more: count > 1 || (path?.clips ?? false), form, colour: `${state.settings}${state.space}${state.colour}` });
      if (count > 0 || op === 'n') { path = null; return; }
      if (letterSize.follow(step) || !(op === 'Tj' || op === 'TJ' || op === "'" || op === '"')) return;
      const size = letterSize.now;
      if (size === null) { unread.found = true; return; }
      const strings = (op === 'TJ' ? operands : operands.slice(-1)).filter((t) => t.kind === 'string');
      texts.push({ step, form, block: form === null ? block : null, strings: strings.map((token) => ({ token, codes: storedLetters(stream.text.slice(token.from, token.to)).match(new RegExp(`.{1,${String(size * 2)}}`, 'g')) ?? [] })) });
    },
  });
  return unread.found ? null : { texts, draws, streams, forms };
}

export const lettersIn = (program: PageProgram): number => program.texts.reduce((n, t) => n + t.strings.reduce((m, s) => m + s.codes.length, 0), 0);

/** The two readings of a page agree on how many letters it has, so letters can be found by counting. */
export const canMoveText = (program: PageProgram | null, page: PageLetters): program is PageProgram => program !== null && lettersIn(program) === page.letters.length;
export const canMoveDrawings = (program: PageProgram, page: PageLetters): boolean => program.draws.length === page.steps;

/** For every letter and drawing: the reused part of the file it is written in, if any. */
export function formsOf(program: PageProgram): { readonly ofLetter: (index: number) => PDFRef | null; readonly ofDrawing: (step: number) => PDFRef | null } {
  const forms: (PDFRef | null)[] = [];
  for (const t of program.texts) for (const s of t.strings) for (let i = 0; i < s.codes.length; i += 1) forms.push(t.form);
  return { ofLetter: (index) => forms[index] ?? null, ofDrawing: (step) => program.draws[step]?.form ?? null };
}

export interface PageMoves {
  /** How far to the right, in points on the page as people see it. */
  readonly letters: ReadonlyMap<number, number>;
  readonly drawings: ReadonlyMap<number, number>;
  /**
   * Coloured boxes that are painted after a word that now stands on them, such as the next cell of a
   * table. They have to be painted before it: the drawing step, with the letter it goes under.
   */
  readonly earlier: ReadonlyMap<number, number>;
}

/** Whether a box can be painted earlier: a plain colour, straight on the page. */
export function canPaintEarlier(program: PageProgram, page: PageLetters, moves: PageMoves): boolean {
  return [...moves.earlier].every(([step, letter]) => {
    const draw = program.draws[step];
    const text = textOfLetter(program, letter);
    return draw !== undefined && !draw.more && draw.form === null && text?.block !== null && text !== null && undo(text.block.matrix) !== null &&
      page.shapes.filter((s) => s.step === step).length === 1 && page.shapes.some((s) => s.step === step && s.plain);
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

const written = (n: number): string => String(Math.round(n * 1000) / 1000);

/** Writes the moves into the page. `toStored` turns a place on the page into one in the file. The document still has to be saved. */
export function moveOnPage(program: PageProgram, page: PageLetters, moves: PageMoves, toStored: (area: Rect) => Rect): void {
  let index = 0;
  for (const { step: { op, at, operands, stream }, strings } of program.texts) {
    let shifted = 0;
    let unit = 0;
    const words = strings.map(({ token, codes }) => {
      let out = '';
      let run = '';
      let changed = false;
      for (const code of codes) {
        const letter = page.letters[index];
        const by = moves.letters.get(index) ?? 0;
        index += 1;
        if (letter !== undefined && Math.abs(by - shifted) > 0.0005) {
          if (run.length > 0) out += `<${run}>`;
          run = '';
          out += ` ${written(((shifted - by) * 1000) / letter.unit)} `;
          shifted = by;
          changed = true;
        }
        unit = letter?.unit ?? unit;
        run += code;
      }
      return { token, changed, text: `${out}<${run}>` };
    });
    if (!words.some((w) => w.changed)) continue;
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
  const unitOf = new Map(page.shapes.map((s) => [s.step, s.unit] as const));
  const done = new Set<string>();
  program.draws.forEach((d, step) => {
    const by = moves.drawings.get(step) ?? 0;
    const unit = unitOf.get(step);
    const place = `${String(program.streams.indexOf(d.stream))}:${String(d.from)}`;
    if (by === 0 || unit === undefined || unit === null || done.has(place)) return;
    done.add(place);
    d.stream.changes.push({ from: d.from, to: d.from, put: `q 1 0 0 1 ${written(by / unit)} 0 cm ` }, { from: d.to, to: d.to, put: ' Q' });
  });
  for (const [step, letter] of [...moves.earlier].sort(([a], [b]) => a - b)) {
    const draw = program.draws[step];
    const block = textOfLetter(program, letter)?.block;
    const back = block === undefined || block === null ? null : undo(block.matrix);
    const shape = page.shapes.find((s) => s.step === step);
    if (draw === undefined || block === undefined || block === null || back === null || shape === undefined) continue;
    const [x0, y0, x1, y1] = toStored(shape.rect);
    draw.stream.changes.push(
      { from: block.at, to: block.at, put: `q ${back.map((n) => String(Number(n.toFixed(6)))).join(' ')} cm ${draw.colour}${[x0, y0, x1 - x0, y1 - y0].map(written).join(' ')} re f Q ` },
      { from: draw.from, to: draw.to, put: ' ' },
    );
  }
  for (const stream of program.streams) stream.write();
}
