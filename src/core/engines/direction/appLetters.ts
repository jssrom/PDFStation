import fontkit from '../../utils/arabicFontkit';
import type { PDFDocument, PDFFont } from 'pdf-lib';
import { splitBiDiVisualRuns } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { plainLetters } from './arabicForms';
import { isArabicLetter } from './directionRules';
import type { Spelled, SpelledSign } from './fileLetters';

/**
 * The app's own font, for lines whose letters the file does not have: a file with separated letters holds
 * only separated letters.
 */

interface ShapedRun {
  readonly glyphs: readonly { readonly id: number; readonly codePoints: readonly number[]; readonly advanceWidth: number }[];
  readonly positions: readonly { readonly xAdvance: number; readonly xOffset: number; readonly yOffset: number }[];
}
interface ShapingFont { readonly unitsPerEm: number; layout(text: string, features?: object): ShapedRun }

const FEATURES = { liga: true, rlig: true, calt: true, mark: true, mkmk: true };

export class AppLetters {
  private constructor(private readonly font: PDFFont, private readonly shaping: ShapingFont) {}

  static async forFile(pdf: PDFDocument): Promise<AppLetters | null> {
    const bytes = await resolveDefaultArabicFontBytes();
    if (bytes === null) return null;
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(new Uint8Array(bytes), { subset: false, features: FEATURES });
    return new AppLetters(font, fontkit.create(new Uint8Array(bytes)));
  }

  /** A whole line, joined and in the order it stands on the page. */
  spell(text: string): Spelled {
    const signs: SpelledSign[] = [];
    let width = 0;
    const em = this.shaping.unitsPerEm;
    for (const run of splitBiDiVisualRuns(text, 'rtl')) {
      for (const part of run.kind === 'an' ? Array.from(run.text) : [run.text]) {
        const { glyphs, positions } = this.shaping.layout(part, FEATURES);
        glyphs.forEach((glyph, i) => {
          const place = positions[i];
          const plain = plainLetters(String.fromCodePoint(...glyph.codePoints)) || ' ';
          signs.push({ font: this.font.ref.toString(), code: glyph.id.toString(16).padStart(4, '0'), text: plain, ...(isArabicLetter(plain.charAt(0)) ? { plain } : {}), x: width + (place?.xOffset ?? 0) / em, y: (place?.yOffset ?? 0) / em, width: glyph.advanceWidth / em });
          width += (place?.xAdvance ?? glyph.advanceWidth) / em;
        });
      }
    }
    return { signs, width };
  }
}
