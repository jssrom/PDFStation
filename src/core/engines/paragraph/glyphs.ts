import { PDFName, StandardFontEmbedder, StandardFonts, type PDFDict, type PDFDocument } from 'pdf-lib';
import type { FaceLetters } from '../../types.direction';
import type { AppLetters } from '../direction/appLetters';
import { isArabicLetter } from '../direction/directionRules';
import { LetterCollector, lookOfFont, refOfFont, spellText, type Spelled, type SpelledSign, type WrittenLetter } from '../direction/fileLetters';
import { widthOfCode } from '../direction/fontWidths';
import type { PageLetters } from '../direction/pageLetters';
import { isBracket, mirrored, type Piece } from './readingOrder';

/** Writes words with the signs that a file has: Arabic from its joined letters, everything else sign by sign. */

interface Sign { readonly font: string; readonly code: string; readonly text: string; readonly width: number; count: number }

/** A bracket under the shape it is drawn with. */
const shapeOf = (text: string, bracket: 'opens-right' | 'opens-left' | null): string => {
  if (bracket === null || !isBracket(text)) return text;
  return '([{«‹<﴾'.includes(text) === (bracket === 'opens-right') ? text : mirrored(text);
};

/** Helvetica, Times and Courier are in every viewer with all their letters, so a file only names them. */
function everyLetterOf(font: PDFDict): StandardFontEmbedder | null {
  const name = font.lookup(PDFName.of('BaseFont'));
  const plain = name instanceof PDFName ? name.decodeText() : '';
  const standard = Object.values(StandardFonts).find((f: string) => f === plain);
  if (standard === undefined || /Symbol|Zapf/.test(standard) || font.has(PDFName.of('FontDescriptor')) || font.lookup(PDFName.of('Encoding')) !== PDFName.of('WinAnsiEncoding')) return null;
  return StandardFontEmbedder.for(standard as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
}

export class FileSigns {
  private readonly whole = new Map<string, { readonly font: string; readonly letters: StandardFontEmbedder } | null>();
  private readonly faces = new Map<string, Map<string, Sign>>();
  constructor(private readonly pdf: PDFDocument) {}

  add(page: PageLetters, written: readonly (WrittenLetter | null)[]): void {
    page.letters.forEach((l, i) => {
      const w = written[i];
      if (w === null || w === undefined || !l.visible || !l.level || l.unit <= 0 || l.outline !== null || l.glyph === 0 || l.text.length !== 1 || l.text.trim().length === 0 || isArabicLetter(l.text)) return;
      const key = LetterCollector.faceKey(lookOfFont(w.font));
      const signs = this.faces.get(key) ?? new Map<string, Sign>();
      this.faces.set(key, signs);
      const shape = shapeOf(l.text, l.bracket);
      if (!this.whole.has(key)) {
        const [letters, ref] = [everyLetterOf(w.font), refOfFont(this.pdf, w.font)];
        this.whole.set(key, letters === null || ref === null ? null : { font: ref, letters });
      }
      const known = signs.get(shape);
      if (known !== undefined) { known.count += 1; return; }
      const [font, width] = [refOfFont(this.pdf, w.font), widthOfCode(w.font, w.code) ?? l.width / l.unit];
      if (font !== null && width > 0) signs.set(shape, { font, code: w.code, text: l.text, width, count: 1 });
    });
  }

  spell(text: string, face: string): Spelled | null {
    const own = this.faces.get(face);
    if (own === undefined) return null;
    const signs: SpelledSign[] = [];
    let width = 0;
    for (const c of text.normalize('NFC')) {
      const sign = own.get(c) ?? this.fromWhole(face, c);
      if (sign === null) return null;
      signs.push({ font: sign.font, code: sign.code, text: sign.text, x: width, y: 0, width: sign.width });
      width += sign.width;
    }
    return { signs, width };
  }

  private fromWhole(face: string, c: string): Sign | null {
    const whole = this.whole.get(face) ?? null;
    if (whole === null || !/^[\x21-\x7E\u00A1-\u00FF]$/.test(c)) return null;
    return { font: whole.font, code: whole.letters.encodeText(c).asString(), text: c, width: whole.letters.widthOfTextAtSize(c, 1), count: 0 };
  }

  /** Every face, the most used first. */
  names(): readonly string[] {
    const uses = (signs: ReadonlyMap<string, Sign>): number => [...signs.values()].reduce((n, s) => n + s.count, 0);
    return [...this.faces].sort((a, b) => uses(b[1]) - uses(a[1])).map(([name]) => name);
  }
}

export interface Letters {
  readonly signs: FileSigns;
  readonly arabic: readonly FaceLetters[];
  readonly app: AppLetters | null;
  /** The marks ، ؛ ؟ for a file that has only English ones. */
  readonly marks: ((mark: string) => Spelled | null) | null;
}
export interface Spelling { readonly put: Spelled; /** It is not in a font of this paragraph. */ readonly otherFont: boolean }

const faceName = (f: FaceLetters): string => LetterCollector.faceKey(f);

/**
 * A new piece of text in the font of `like`, or in the next best one. `beside` are the fonts that the
 * paragraph uses already: an English word in an Arabic paragraph has a font of its own.
 */
export function spellPiece(piece: Piece, fromRight: boolean, like: PDFDict, beside: readonly PDFDict[], letters: Letters): Spelling | null {
  const own = LetterCollector.faceKey(lookOfFont(like));
  const near = [...new Set([own, ...beside.map((f) => LetterCollector.faceKey(lookOfFont(f)))])];
  const { bold } = lookOfFont(like);
  const isBold = (name: string): boolean => /\|b/.test(name);
  const text = piece.kind === 'mark' && fromRight ? mirrored(piece.text) : piece.text.replace(/[\u200C\u200D]/g, '');
  const tryIn = (name: string): Spelled | null => {
    if (piece.kind !== 'arabic') return letters.signs.spell(text, name);
    const face = letters.arabic.find((f) => faceName(f) === name);
    return face === undefined ? null : spellText(text, face);
  };
  const usable = (put: Spelled | null): put is Spelled => put !== null && put.width > 0;
  for (const name of near) {
    const put = tryIn(name);
    if (usable(put)) return { put, otherFont: name !== own && isBold(name) !== bold };
  }
  const others = (piece.kind === 'arabic' ? letters.arabic.map(faceName) : letters.signs.names()).filter((n) => !near.includes(n) && isBold(n) === bold);
  for (const name of others) {
    const put = tryIn(name);
    // A comma of another font is not seen. A word is.
    if (usable(put)) return { put, otherFont: piece.kind !== 'mark' };
  }
  const mark = piece.kind === 'mark' ? letters.marks?.(piece.text) ?? null : null;
  if (usable(mark)) return { put: mark, otherFont: false };
  if (letters.app === null) return null;
  const put = letters.app.spell(text);
  return usable(put) ? { put, otherFont: piece.kind !== 'mark' } : null;
}
