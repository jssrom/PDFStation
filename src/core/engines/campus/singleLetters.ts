import { PDFArray, PDFDict, PDFName, PDFRawStream, decodePDFRawStream, type PDFDocument, type PDFPage } from 'pdf-lib';
import { readPageProgram, storedLetters, type Step, type Token } from './pageProgram';

/**
 * MuPDF 1.28 forgets the width of the first letter it deletes from the middle of a run, so whatever
 * follows in that run moves to the left (fixed in its later source, not yet in a release). A run
 * that writes every letter on its own looks exactly the same and does not have that problem.
 * Stretched text (Tz) has a second problem that this does not solve; those pages become pictures.
 */

const N = (name: string): PDFName => PDFName.of(name);

/** How many bytes make one letter in a font, or null if that differs from letter to letter. */
function bytesPerLetter(font: PDFDict): number | null {
  if (font.lookup(N('Subtype')) !== N('Type0')) return 1;
  const encoding = font.lookup(N('Encoding'));
  if (encoding instanceof PDFName) return /^\/(?:Identity|.*UCS2)-[HV]$/.test(encoding.toString()) ? 2 : null;
  if (!(encoding instanceof PDFRawStream) || encoding.dict.has(N('UseCMap'))) return null;
  try {
    const map = new TextDecoder('latin1').decode(decodePDFRawStream(encoding).decode());
    const sizes = new Set<number>();
    for (const block of map.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
      for (const code of (block[1] ?? '').matchAll(/<\s*([0-9A-Fa-f\s]+)>/g)) sizes.add((code[1] ?? '').replace(/\s/g, '').length / 2);
    }
    const [only] = sizes;
    return sizes.size === 1 && only !== undefined && Number.isInteger(only) ? only : null;
  } catch {
    return null;
  }
}

/** Follows which font is in use, to know how many bytes make one letter at every step of a page. */
export class LetterSize {
  /** null: it differs from letter to letter, or no font has been chosen yet. */
  now: number | null = null;
  private readonly known = new Map<PDFDict, number | null>();
  private readonly kept: (number | null)[] = [];
  private readonly outer: { readonly size: number | null; readonly kept: number }[] = [];

  enterForm(): void { this.outer.push({ size: this.now, kept: this.kept.length }); }
  leaveForm(): void { const back = this.outer.pop(); this.now = back?.size ?? null; this.kept.length = back?.kept ?? 0; }

  /** Takes in one step. True when the step was about fonts or the saved state, and nothing else is to be done with it. */
  follow({ op, operands, stream, resources }: Step): boolean {
    if (op === 'q') { this.kept.push(this.now); return true; }
    if (op === 'Q') { if (this.kept.length > (this.outer.at(-1)?.kept ?? 0)) this.now = this.kept.pop() ?? null; return true; }
    if (op !== 'Tf' && op !== 'gs') return false;
    // A graphics state can bring its own font.
    const lists = resources?.lookup(N(op === 'Tf' ? 'Font' : 'ExtGState'));
    const name = operands[0] === undefined ? '' : stream.text.slice(operands[0].from + 1, operands[0].to);
    const entry = lists instanceof PDFDict ? lists.lookup(N(name)) : undefined;
    const own = op === 'gs' && entry instanceof PDFDict ? entry.lookup(N('Font')) : undefined;
    if (op === 'gs' && own === undefined) return true;
    const font = own instanceof PDFArray ? own.lookup(0) : entry;
    if (!(font instanceof PDFDict)) { this.now = null; return true; }
    if (!this.known.has(font)) this.known.set(font, bytesPerLetter(font));
    this.now = this.known.get(font) ?? null;
    return true;
  }
}

/** Rewrites the text of a page letter by letter. It looks the same afterwards. */
export function writeLettersSingly(doc: PDFDocument, page: PDFPage): void {
  const letterSize = new LetterSize();

  const streams = readPageProgram(doc, page, {
    enterForm: () => { letterSize.enterForm(); },
    leaveForm: () => { letterSize.leaveForm(); },
    step: (step) => {
      if (letterSize.follow(step)) return;
      const { op, at, operands, stream } = step;
      const size = letterSize.now;
      const word = (t: Token | undefined): string => (t === undefined ? '' : stream.text.slice(t.from, t.to));
      if (size === null || !(op === 'Tj' || op === 'TJ' || op === "'" || op === '"')) return;
      const digits = size * 2;
      const singly = (t: Token): string => (storedLetters(word(t)).match(new RegExp(`.{1,${String(digits)}}`, 'g')) ?? []).map((code) => `<${code}>`).join('');
      if (op === 'TJ') {
        for (const t of operands) if (t.kind === 'string' && t.bytes > size) stream.changes.push({ from: t.from, to: t.to, put: singly(t) });
        return;
      }
      const text = operands.at(-1);
      if (text?.kind !== 'string' || (op === 'Tj' && text.bytes <= size)) return;
      const first = operands.length >= 3 && op === '"' ? operands.at(-3) : text;
      const before = op === 'Tj' ? '' : op === "'" ? 'T* ' : `${word(operands.at(-3))} Tw ${word(operands.at(-2))} Tc T* `;
      stream.changes.push({ from: (first ?? text).from, to: at.to, put: `${before}[${singly(text)}]TJ` });
    },
  });
  for (const stream of streams) stream.write();
}
