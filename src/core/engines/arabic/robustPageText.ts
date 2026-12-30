import type { PdfJsTextItem, PdfJsViewport } from '../../rendering/pdfjsLoader';
import type { RedactionBox } from '../../types.campus';
import { findNormalizedRedactionMatches } from '../../utils/arabicSearchIndex';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import type { GlyphTextResult, MuPdfDeviceRuntime, MuPdfGlyphPage } from './muPdfGlyphText';

/**
 * A second text source for pages whose pdf.js text layer lost letters.
 *
 * Chrome and other Skia-made PDFs draw Arabic dots as separate glyphs and map many glyphs to
 * U+0000 in their ToUnicode table. pdf.js then returns "\u0000" where the letters were, so search,
 * redaction, text export, CSV tables and word counts saw only fragments of the text. MuPDF reads
 * the same glyphs from the embedded font and gets the real letters, so for those pages we rebuild
 * pdf.js-style text items from the glyphs MuPDF draws (see muPdfGlyphText.ts).
 */

const ARABIC_LETTER_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
// eslint-disable-next-line no-control-regex -- pdf.js returns U+0000 for glyphs it could not map
const NULL_CHAR_RX = /\u0000/;

interface MuPdfTextDocument {
  countPages(): number;
  loadPage(index: number): MuPdfGlyphPage;
  destroy(): void;
}

// eslint-disable-next-line no-control-regex
const CONTROL_RX = /[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g;
const LATIN_GLUED_TO_ARABIC_RX =
  /(?:[A-Za-z][\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFDFF\uFE70-\uFEFF])|(?:[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFDFF\uFE70-\uFEFF][A-Za-z])/g;
const SYMBOL_AFTER_ARABIC_RX = /[\u0621-\u065F][#$&*@^_|~`\\]/g;
// The same vowel mark twice in a row, or a letter-and-mark pair repeated, never occurs in real
// text: it is how a doubled ActualText reading of vowelled LibreOffice text looks.
const DOUBLED_MARK_RX = /([\u064B-\u0652])\1|([\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC])([\u064B-\u0652])\2\3/g;

// What a font's inner codes turn into when read as text: letters of another alphabet stuck to Arabic
// ones or standing alone (Ľ, ę), runs of Greek (WeasyPrint), and Arabic letters without their dots.
const WRONG_LETTER_RX =
  /(?<![A-Za-z\u00C0-\u024F])[\u0100-\u024F\u02B0-\u02FF](?![A-Za-z\u00C0-\u024F])|[\u0370-\u03FF]{3,}|[\uE000-\uF8FF]|[\u066E\u066F\u06A1]/g;

// The letters of لا are drawn as one shape. Read backwards, "الإجمالي" becomes "اإلجمالي", which no
// Arabic word begins with; the other joined letters of the page are then turned around as well.
const REVERSED_LAM_ALEF_RX = /\u0627[\u0622\u0623\u0625]\u0644/g;

/**
 * How damaged a page's text items look: letters lost to U+0000 (Chrome), raw glyph codes left as
 * control characters or symbols (LibreOffice vowel marks), and Latin letters stuck inside Arabic
 * words (LibreOffice dotted letters read without their ActualText).
 */
export function textLayerPenalty(items: readonly PdfJsTextItem[]): number {
  let penalty = 0;
  let arabic = 0;
  let doubled = 0;
  for (const it of items) {
    const s = it.str ?? '';
    if (s.length === 0) continue;
    if (NULL_CHAR_RX.test(s)) penalty += 1;
    // A letter marked as missing is honest; a wrong letter in its place is worse.
    penalty += (s.match(/\uFFFD/g) ?? []).length;
    penalty += (s.match(WRONG_LETTER_RX) ?? []).join('').length * 2;
    penalty += (s.match(REVERSED_LAM_ALEF_RX) ?? []).length * 3;
    penalty += (s.match(CONTROL_RX) ?? []).length;
    penalty += (s.match(LATIN_GLUED_TO_ARABIC_RX) ?? []).length;
    penalty += (s.match(SYMBOL_AFTER_ARABIC_RX) ?? []).length;
    penalty += (s.match(DOUBLED_MARK_RX) ?? []).length * 2;
    // A letter written twice in a row (vowel marks aside) is rare in Arabic, which uses shadda;
    // لل and مم are the common real cases (الله، ممكن).
    const bare = s.replace(/[\u064B-\u0652\u0670]/g, '');
    doubled += (bare.match(/([\u0621-\u0643\u0646-\u064A])\1/g) ?? []).length;
    arabic += (bare.match(/[\u0621-\u064A]/g) ?? []).length;
    // ى only ever ends a word: "إىل" is "إلى" with its joined pair turned round.
    penalty += (bare.match(/\u0649[\u0621-\u064A]/g) ?? []).length * 3;
  }
  // "عدد" and "مؤسسة" are real words, so a few of them in a page of text say nothing.
  return penalty + Math.max(0, doubled - Math.floor(arabic / 60)) * 2;
}

/** True when pdf.js probably lost or garbled letters on this page. */
export function isLossyPdfJsTextLayer(items: readonly PdfJsTextItem[]): boolean {
  let arabicLetters = 0;
  for (const it of items) arabicLetters += Array.from(it.str ?? '').filter((c) => ARABIC_LETTER_RX.test(c)).length;
  return arabicLetters >= 3 && textLayerPenalty(items) >= 3;
}

/**
 * True when pdf.js hands the Arabic over in loose letters (Chrome's Arabic, one item per shaped
 * letter). Nothing is lost, but where one word ends and the next begins is then a guess.
 */
export function isFragmentedPdfJsTextLayer(items: readonly PdfJsTextItem[]): boolean {
  let letters = 0;
  let loose = 0;
  for (const it of items) {
    const arabic = Array.from((it.str ?? '').trim()).filter((c) => ARABIC_LETTER_RX.test(c)).length;
    letters += arabic;
    if (arabic === 1) loose += 1;
  }
  return letters >= 8 && loose >= letters * 0.3;
}

export interface RobustTextSource {
  /** pdf.js items unless they lost letters or came apart, then items rebuilt from MuPDF. */
  pageItems(pageIndex0: number, pdfjsItems: readonly PdfJsTextItem[]): Promise<{
    readonly items: readonly PdfJsTextItem[];
    readonly source: 'pdfjs' | 'mupdf';
    /** Counted on pages rebuilt from MuPDF: letters drawn, and those the file does not name. */
    readonly letters?: number;
    readonly lostLetters?: number;
  }>;
  /** Items rebuilt from MuPDF for this page, or null when MuPDF cannot read it. */
  mupdfItems(pageIndex0: number): Promise<readonly PdfJsTextItem[] | null>;
  close(): void;
}

export function createRobustTextSource(pdfBytes: ArrayBuffer | Uint8Array): RobustTextSource {
  let docPromise: Promise<MuPdfTextDocument | null> | null = null;
  const cache = new Map<number, GlyphTextResult | null>();

  const openDoc = (): Promise<MuPdfTextDocument | null> => {
    if (docPromise === null) {
      docPromise = (async () => {
        try {
          const mupdf = await loadMuPdfWasm();
          const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
          return mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf') as unknown as MuPdfTextDocument;
        } catch {
          return null;
        }
      })();
    }
    return docPromise;
  };

  const readPage = async (pageIndex0: number): Promise<GlyphTextResult | null> => {
    const known = cache.get(pageIndex0);
    if (known !== undefined) return known;
    const doc = await openDoc();
    let result: GlyphTextResult | null = null;
    if (doc !== null && pageIndex0 >= 0 && pageIndex0 < doc.countPages()) {
      let page: MuPdfGlyphPage | undefined;
      try {
        const runtime = (await loadMuPdfWasm()) as unknown as MuPdfDeviceRuntime;
        // Loaded only for a page that needs it, so the app starts without it.
        const { readGlyphText } = await import('./muPdfGlyphText');
        page = doc.loadPage(pageIndex0);
        result = readGlyphText(page, runtime);
      } catch {
        result = null;
      } finally {
        page?.destroy?.();
      }
    }
    cache.set(pageIndex0, result);
    return result;
  };

  return {
    async pageItems(pageIndex0, pdfjsItems) {
      const fragmented = isFragmentedPdfJsTextLayer(pdfjsItems);
      if (!fragmented && !isLossyPdfJsTextLayer(pdfjsItems)) return { items: pdfjsItems, source: 'pdfjs' };
      const alt = await readPage(pageIndex0);
      if (alt === null || alt.items.length === 0) return { items: pdfjsItems, source: 'pdfjs' };
      // Use MuPDF only when its reading is cleaner than pdf.js's, or as clean and in whole words.
      const gain = textLayerPenalty(pdfjsItems) - textLayerPenalty(alt.items);
      if (gain < 0 || (gain === 0 && !fragmented)) return { items: pdfjsItems, source: 'pdfjs' };
      return { items: alt.items, source: 'mupdf', letters: alt.letters, lostLetters: alt.lostLetters };
    },
    async mupdfItems(pageIndex0) {
      return (await readPage(pageIndex0))?.items ?? null;
    },
    close() {
      void docPromise?.then((d) => d?.destroy());
      docPromise = null;
      cache.clear();
    },
  };
}

function boxesOverlap(a: RedactionBox, b: RedactionBox): boolean {
  if (a.pageIndex !== b.pageIndex) return false;
  const ix = Math.min(a.xRatio + a.widthRatio, b.xRatio + b.widthRatio) - Math.max(a.xRatio, b.xRatio);
  const iy = Math.min(a.yRatio + a.heightRatio, b.yRatio + b.heightRatio) - Math.max(a.yRatio, b.yRatio);
  if (ix <= 0 || iy <= 0) return false;
  const inter = ix * iy;
  const smaller = Math.min(a.widthRatio * a.heightRatio, b.widthRatio * b.heightRatio);
  return smaller > 0 && inter / smaller >= 0.4;
}

/**
 * Search one page with pdf.js and, when pdf.js lost or garbled letters, again with MuPDF's
 * reading of the same page. Matches MuPDF finds that pdf.js missed are added after pdf.js's own,
 * so the order (and the match numbers the user can untick) is the same on every run.
 */
export async function findRedactionMatchesWithFallback(
  items: readonly PdfJsTextItem[],
  vp: PdfJsViewport,
  pageIndex0: number,
  rawTerms: readonly string[],
  caseSensitive: boolean,
  textSource: RobustTextSource,
): Promise<ReturnType<typeof findNormalizedRedactionMatches> & { readonly usedFallback: boolean }> {
  const primary = findNormalizedRedactionMatches(items, vp, pageIndex0, rawTerms, caseSensitive);
  if (!isLossyPdfJsTextLayer(items)) return { ...primary, usedFallback: false };
  const alt = await textSource.mupdfItems(pageIndex0);
  if (alt === null || alt.length === 0) return { ...primary, usedFallback: false };
  const second = findNormalizedRedactionMatches(alt, vp, pageIndex0, rawTerms, caseSensitive);

  const boxes = [...primary.boxes];
  const previews = [...primary.previews];
  const termHitsOnPage: Record<string, number> = { ...primary.termHitsOnPage };
  second.previews.forEach((pv) => {
    if (boxes.some((b) => boxesOverlap(b, pv.box))) return;
    boxes.push(pv.box);
    previews.push(pv);
    const term = pv.term;
    if (term !== undefined) termHitsOnPage[term] = (termHitsOnPage[term] ?? 0) + 1;
  });
  return { boxes, previews, termHitsOnPage, usedFallback: true };
}
