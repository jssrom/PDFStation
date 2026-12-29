import { degrees, type Color, type PDFFont, type PDFPage, type Rotation } from 'pdf-lib';
import { prepareArabicPdfText } from './securityUtils';

export type BiDiRunKind = 'rtl' | 'ltr' | 'an' | 'neutral';

export interface BiDiVisualRun {
  readonly text: string;
  readonly kind: BiDiRunKind;
}

const ARABIC_LETTER_REGEX = /[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** With the digits of Persian and Urdu: they run from the left as well. */
const ARABIC_INDIC_DIGIT_REGEX = /[\u0660-\u0669\u06F0-\u06F9]/;
const STRONG_LTR_REGEX = /[A-Za-z]/;

const MIRROR_BRACKETS: Readonly<Record<string, string>> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '«': '»',
  '»': '«',
};

/**
 * Detects paragraph base direction from the first strong directional character (UAX #9 P2/P3).
 */
export function detectBaseDirection(text: string): 'rtl' | 'ltr' {
  for (const ch of text) {
    if (ARABIC_LETTER_REGEX.test(ch)) return 'rtl';
    if (STRONG_LTR_REGEX.test(ch)) return 'ltr';
  }
  return 'ltr';
}

/**
 * Splits mixed Arabic / English / Number text into typed directional runs ordered visually
 * from LEFT to RIGHT for pdf-lib + fontkit drawing:
 * - Pure Arabic runs ('rtl') are drawn alone so fontkit shapes ligatures and orders Arabic RTL.
 * - Latin & Western numbers/dates/IDs/URLs ('ltr') are drawn alone so fontkit keeps them LTR.
 * - Arabic-Indic numbers ('an', e.g. ١٢، ٣٤) are tagged separately so each digit is drawn LTR
 *   without fontkit reversing them as Arabic script.
 */
export function splitBiDiVisualRuns(
  rawText: string,
  explicitBaseDir?: 'rtl' | 'ltr',
): readonly BiDiVisualRun[] {
  const cleaned = prepareArabicPdfText(rawText);
  if (cleaned.length === 0) return [];

  // Fast path: pure LTR text with no Arabic letters or Arabic-Indic digits
  if (!ARABIC_LETTER_REGEX.test(cleaned) && !ARABIC_INDIC_DIGIT_REGEX.test(cleaned)) {
    return [{ text: cleaned, kind: 'ltr' }];
  }

  const baseDir = explicitBaseDir ?? detectBaseDirection(cleaned);

  // Tokenize into: URLs, emails, Latin/Western-number phrases (including IDs, ISO dates, percentages),
  // Arabic-Indic number runs, multi-word Arabic runs, whitespace, and individual neutral punctuation.
  const tokenRegex =
    /https?:\/\/\S+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9]+(?:(?:[:/._%+-]|\s+(?=[A-Za-z0-9]))+[A-Za-z0-9]+)*%?|[\u0660-\u0669\u06F0-\u06F9]+(?:[.,٫٬:/٪%-]+[\u0660-\u0669\u06F0-\u06F9]+)*[٪%]?|[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF]+(?:(?:[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF،؛؟]|\s+(?=[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF]))*[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF])?|\s+|[^\s]/g;

  const rawTokens = cleaned.match(tokenRegex);
  if (rawTokens === null) return [{ text: cleaned, kind: 'ltr' }];

  const logicalRuns: BiDiVisualRun[] = rawTokens.map((tok) => {
    if (ARABIC_LETTER_REGEX.test(tok)) {
      return { text: tok, kind: 'rtl' };
    }
    if (ARABIC_INDIC_DIGIT_REGEX.test(tok)) {
      return { text: tok, kind: 'an' };
    }
    if (/[A-Za-z0-9]/.test(tok)) {
      return { text: tok, kind: 'ltr' };
    }
    const displayNeutral = baseDir === 'rtl' ? (MIRROR_BRACKETS[tok] ?? tok) : tok;
    return { text: displayNeutral, kind: 'neutral' };
  });

  if (baseDir === 'rtl') {
    return logicalRuns.reverse();
  }
  return logicalRuns;
}

/**
 * The runs as they are drawn. "fi", "fl" and "ff" are cut between the letters: the font would join
 * them into one glyph whose width pdf-lib does not write down, which left a gap ("certifi cate").
 */
function drawableRuns(text: string, baseDir: 'rtl' | 'ltr' | undefined): readonly BiDiVisualRun[] {
  return splitBiDiVisualRuns(text, baseDir).flatMap((run) =>
    run.kind === 'ltr' && /f[fil]/.test(run.text) ? run.text.split(/(?<=f)(?=[fil])/).map((part) => ({ ...run, text: part })) : [run],
  );
}

function measureRunWidth(run: BiDiVisualRun, font: PDFFont, size: number): number {
  if (run.kind === 'an') {
    let total = 0;
    for (const ch of Array.from(run.text)) {
      total += font.widthOfTextAtSize(ch, size);
    }
    return total;
  }
  return font.widthOfTextAtSize(run.text, size);
}

export function measureBiDiTextWidth(
  text: string,
  font: PDFFont,
  size: number,
  baseDir?: 'rtl' | 'ltr',
): number {
  const runs = drawableRuns(text, baseDir);
  let total = 0;
  for (const run of runs) {
    total += measureRunWidth(run, font, size);
  }
  return total;
}

/** The letters of a mixed line from left to right, as the font numbers them. */
export function encodeBiDiText(text: string, font: PDFFont, baseDir?: 'rtl' | 'ltr'): string {
  const encoded = (part: string): string => font.encodeText(part).asString();
  return drawableRuns(text, baseDir).map((run) => (run.kind === 'an' ? Array.from(run.text).map(encoded).join('') : encoded(run.text))).join('');
}

export interface DrawBiDiTextOptions {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly font: PDFFont;
  readonly color?: Color;
  readonly opacity?: number;
  readonly rotate?: Rotation;
  readonly baseDir?: 'rtl' | 'ltr';
}

/**
 * Draws mixed Arabic / English / Number text on a pdf-lib page with accurate per-run
 * directionality and full support for arbitrary rotation angles.
 */
export function drawBiDiText(
  page: PDFPage,
  text: string,
  options: DrawBiDiTextOptions,
): void {
  const runs = drawableRuns(text, options.baseDir);
  if (runs.length === 0) return;

  const angleDeg = options.rotate?.angle ?? 0;
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const rotObj = options.rotate ?? degrees(0);

  // Glyphs go into the page in visual order (left to right), the way Word and Chrome write
  // Arabic. Every reader (PDFium, Poppler, MuPDF, pdf.js) turns that back into logical order.
  // An /ActualText span is deliberately NOT added: readers place the logical ActualText on the
  // visual glyph positions and reverse it a second time, which read OCR layers and added text
  // backwards in Chrome, Poppler and MuPDF (fixed in v5.9).
  let offset = 0;
  for (const run of runs) {
    if (run.kind === 'an') {
      for (const ch of Array.from(run.text)) {
        page.drawText(ch, {
          x: options.x + offset * cosA,
          y: options.y + offset * sinA,
          size: options.size,
          font: options.font,
          ...(options.color !== undefined ? { color: options.color } : {}),
          ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
          rotate: rotObj,
        });
        offset += options.font.widthOfTextAtSize(ch, options.size);
      }
    } else {
      page.drawText(run.text, {
        x: options.x + offset * cosA,
        y: options.y + offset * sinA,
        size: options.size,
        font: options.font,
        ...(options.color !== undefined ? { color: options.color } : {}),
        ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
        rotate: rotObj,
      });
      offset += options.font.widthOfTextAtSize(run.text, options.size);
    }
  }

}
