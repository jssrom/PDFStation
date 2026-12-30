import fontkit from '@pdf-lib/fontkit';

/**
 * fontkit, with the letters behind one joined glyph written the way PDF readers expect.
 *
 * A font draws "لا" as a single glyph. pdf-lib noted its letters in reading order, but the glyphs of an
 * Arabic line lie from left to right and every reader (pdf.js, Poppler, PDFium, MuPDF) turns the whole
 * line round, that pair included: "غلاف" was drawn well and copied or searched as "غالف".
 */
interface GlyphSource {
  getGlyph?: (id: number, codePoints?: readonly number[]) => unknown;
}

const isArabic = (code: number): boolean =>
  (code >= 0x0600 && code <= 0x06ff) || (code >= 0x0750 && code <= 0x077f) || (code >= 0x08a0 && code <= 0x08ff);

/** U+FEFB and its like: one code for a joined pair, which some readers leave as it is. */
const isJoinedForm = (code: number): boolean => code >= 0xfef5 && code <= 0xfefc;

export function lettersForReaders(codePoints: readonly number[]): readonly number[] {
  const single = codePoints.length === 1 ? codePoints[0] : undefined;
  const letters = single !== undefined && isJoinedForm(single)
    ? Array.from(String.fromCodePoint(single).normalize('NFKC'), (ch) => ch.codePointAt(0) ?? 0)
    : codePoints;
  return letters.length > 1 && letters.every(isArabic) ? [...letters].reverse() : codePoints;
}

const arabicFontkit: typeof fontkit = {
  ...fontkit,
  create: (...args: Parameters<typeof fontkit.create>): ReturnType<typeof fontkit.create> => {
    const font = fontkit.create(...args);
    const source = font as unknown as GlyphSource;
    const original = source.getGlyph;
    if (typeof original === 'function') {
      source.getGlyph = (id, codePoints) => original.call(font, id, codePoints === undefined ? undefined : lettersForReaders(codePoints));
    }
    return font;
  },
};

export default arabicFontkit;
