import fontkit from './arabicFontkit';
import type { Color, PDFDocument, PDFFont, PDFPage, Rotation } from 'pdf-lib';
import { detectBaseDirection, drawBiDiText, measureBiDiTextWidth } from './bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from './localArabicFontLoader';
import { containsArabicScript, sanitizeForWinAnsi } from './securityUtils';

/**
 * Writes what people typed (titles, captions, names) next to the fixed English labels of a sheet.
 * The built-in PDF fonts have no Arabic letters, so Arabic used to vanish without a word. Text with
 * Arabic in it is written with the app's own font, which is only added to files that need it.
 */
export interface WriteOptions {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly font: PDFFont;
  readonly color?: Color;
  readonly rotate?: Rotation;
  /** Longer text is cut at a word. */
  readonly maxWidth?: number;
  /** Arabic text ends here, at the right, instead of starting at `x`. */
  readonly right?: number;
}

export interface AnyTextWriter {
  readonly write: (page: PDFPage, text: string, options: WriteOptions) => void;
  readonly width: (text: string, font: PDFFont, size: number) => number;
}

/** `texts` is everything a person typed for this file: it decides whether the Arabic font is needed. */
export async function createAnyTextWriter(doc: PDFDocument, texts: readonly (string | undefined)[]): Promise<AnyTextWriter> {
  let arabic: PDFFont | null = null;
  if (texts.some((t) => t !== undefined && containsArabicScript(t))) {
    const bytes = await resolveDefaultArabicFontBytes();
    if (bytes !== null) {
      doc.registerFontkit(fontkit);
      arabic = await doc.embedFont(new Uint8Array(bytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    }
  }

  const fontFor = (text: string): PDFFont | null => (arabic !== null && containsArabicScript(text) ? arabic : null);
  const width = (text: string, font: PDFFont, size: number): number => {
    const own = fontFor(text);
    return own === null ? font.widthOfTextAtSize(sanitizeForWinAnsi(text), size) : measureBiDiTextWidth(text, own, size);
  };
  const fit = (text: string, font: PDFFont, size: number, room: number | undefined): string => {
    if (room === undefined || width(text, font, size) <= room) return text;
    const words = text.split(/\s+/);
    while (words.length > 1 && width(`${words.join(' ')}…`, font, size) > room) words.pop();
    let short = words.join(' ');
    while (short.length > 1 && width(`${short}…`, font, size) > room) short = short.slice(0, -1);
    return `${short}…`;
  };

  return {
    width,
    write: (page, raw, { maxWidth, right, ...options }) => {
      const line = raw.replace(/\s+/g, ' ').trim();
      const own = fontFor(line);
      const room = maxWidth ?? (right !== undefined ? right - options.x : undefined);
      const text = fit(line, options.font, options.size, room);
      if (own === null) {
        const plain = sanitizeForWinAnsi(text.replace(/…$/, '...'));
        if (plain.length > 0) page.drawText(plain, options);
        return;
      }
      const baseDir = detectBaseDirection(text);
      const x = right !== undefined && baseDir === 'rtl' ? right - measureBiDiTextWidth(text, own, options.size, baseDir) : options.x;
      drawBiDiText(page, text, { ...options, x, font: own, baseDir });
    },
  };
}
