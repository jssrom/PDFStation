import { degrees, PDFDict, PDFHexString, PDFName, PDFOperator, PDFOperatorNames, type Color, type PDFFont, type PDFPage, type Rotation } from 'pdf-lib';
import { prepareArabicPdfText } from './securityUtils';

export type BiDiRunKind = 'rtl' | 'ltr' | 'an' | 'neutral';

export interface BiDiVisualRun {
  readonly text: string;
  readonly kind: BiDiRunKind;
}

const ARABIC_LETTER_REGEX = /[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_INDIC_DIGIT_REGEX = /[\u0660-\u0669]/;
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
    /https?:\/\/\S+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9]+(?:(?:[:/._%+-]|\s+(?=[A-Za-z0-9]))+[A-Za-z0-9]+)*%?|[\u0660-\u0669]+(?:[.,٫٬:/٪%-]+[\u0660-\u0669]+)*[٪%]?|[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF]+(?:(?:[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF،؛؟]|\s+(?=[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF]))*[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF])?|\s+|[^\s]/g;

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
  const runs = splitBiDiVisualRuns(text, baseDir);
  let total = 0;
  for (const run of runs) {
    total += measureRunWidth(run, font, size);
  }
  return total;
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
  const runs = splitBiDiVisualRuns(text, options.baseDir);
  if (runs.length === 0) return;

  const angleDeg = options.rotate?.angle ?? 0;
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const rotObj = options.rotate ?? degrees(0);

  // Logic 8: Wrap Arabic runs with PDF /Span << /ActualText <UTF-16BE> >> BDC ... EMC
  // so copying or extracting text from generated Arabic PDFs returns logical reading order!
  const logicalText = prepareArabicPdfText(text);
  const tagWithActualText = ARABIC_LETTER_REGEX.test(logicalText);
  if (tagWithActualText) {
    const propsDict = page.doc.context.obj({
      ActualText: PDFHexString.fromText(logicalText),
    });
    const existingRes = page.node.normalizedEntries().Resources;
    const resDict =
      page.node.lookupMaybe(PDFName.of('Resources'), PDFDict) ??
      (() => {
        const cloned = page.doc.context.obj({});
        for (const [k, v] of existingRes.entries()) cloned.set(k, v);
        page.node.set(PDFName.of('Resources'), cloned);
        return cloned;
      })();
    const propsRaw = resDict.get(PDFName.of('Properties'));
    const propsResolved = propsRaw !== undefined ? page.doc.context.lookup(propsRaw) : undefined;
    const propertiesDict = propsResolved instanceof PDFDict ? propsResolved : page.doc.context.obj({});
    resDict.set(PDFName.of('Properties'), propertiesDict);
    const propKey = PDFName.of(`MC${String(propertiesDict.entries().length)}`);
    propertiesDict.set(propKey, page.doc.context.register(propsDict));
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('Span'), propKey]),
    );
  }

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

  if (tagWithActualText) {
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent, []));
  }
}
