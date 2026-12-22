import type { PdfJsTextItem, PdfJsViewport } from '../../rendering/pdfjsLoader';
import type { RedactionBox } from '../../types.campus';
import { findNormalizedRedactionMatches } from '../../utils/arabicSearchIndex';
import { loadMuPdfWasm } from '../wasm/wasmLoader';

/**
 * A second text source for pages whose pdf.js text layer lost letters.
 *
 * Chrome and other Skia-made PDFs draw Arabic dots as separate glyphs and map many glyphs to
 * U+0000 in their ToUnicode table. pdf.js then returns "\u0000" where the letters were, so search,
 * redaction, text export, CSV tables and word counts saw only fragments of the text. MuPDF reads
 * the same glyphs from the embedded font and gets the real letters, so for those pages we rebuild
 * pdf.js-style text items from MuPDF's structured text.
 */

const ARABIC_LETTER_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
// eslint-disable-next-line no-control-regex -- pdf.js returns U+0000 for glyphs it could not map
const NULL_CHAR_RX = /\u0000/;

interface MuPdfStextPoint {
  readonly [index: number]: number;
}
type MuPdfQuad = readonly number[];
interface MuPdfStextFont {
  getName(): string;
}
interface MuPdfStextWalker {
  beginLine?(bbox: readonly number[], wmode: number, direction: MuPdfStextPoint): void;
  onChar?(c: string, origin: MuPdfStextPoint, font: MuPdfStextFont, size: number, quad: MuPdfQuad): void;
  endLine?(): void;
}
interface MuPdfStructuredText {
  walk(walker: MuPdfStextWalker): void;
  destroy?(): void;
}
interface MuPdfPdfObject {
  get(key: string | number): MuPdfPdfObject | null;
  isNull?(): boolean;
  isArray?(): boolean;
  asNumber?(): number;
}
interface MuPdfTextPage {
  toStructuredText(options: string): MuPdfStructuredText;
  getObject?(): MuPdfPdfObject;
  getBounds(): readonly number[];
  destroy?(): void;
}
interface MuPdfTextDocument {
  countPages(): number;
  loadPage(index: number): MuPdfTextPage;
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

/**
 * How damaged a page's text items look: letters lost to U+0000 (Chrome), raw glyph codes left as
 * control characters or symbols (LibreOffice vowel marks), and Latin letters stuck inside Arabic
 * words (LibreOffice dotted letters read without their ActualText).
 */
export function textLayerPenalty(items: readonly PdfJsTextItem[]): number {
  let penalty = 0;
  for (const it of items) {
    const s = it.str ?? '';
    if (s.length === 0) continue;
    if (NULL_CHAR_RX.test(s)) penalty += 1;
    penalty += (s.match(CONTROL_RX) ?? []).length;
    penalty += (s.match(LATIN_GLUED_TO_ARABIC_RX) ?? []).length;
    penalty += (s.match(SYMBOL_AFTER_ARABIC_RX) ?? []).length;
    penalty += (s.match(DOUBLED_MARK_RX) ?? []).length * 2;
    // A letter written twice in a row (vowel marks aside) is rare in Arabic, which uses shadda;
    // لل and مم are the common real cases (الله، ممكن).
    const bare = s.replace(/[\u064B-\u0652\u0670]/g, '');
    penalty += (bare.match(/([\u0621-\u0643\u0646-\u064A])\1/g) ?? []).length * 2;
  }
  return penalty;
}

/** True when pdf.js probably lost or garbled letters on this page. */
export function isLossyPdfJsTextLayer(items: readonly PdfJsTextItem[]): boolean {
  let arabicItems = 0;
  for (const it of items) if (ARABIC_LETTER_RX.test(it.str ?? '')) arabicItems += 1;
  return arabicItems >= 3 && textLayerPenalty(items) >= 3;
}

function isMissing(obj: MuPdfPdfObject | null | undefined): obj is null | undefined {
  // MuPDF returns a PDF null object, not JavaScript null, for a missing key.
  return obj === null || obj === undefined || (typeof obj.isNull === 'function' && obj.isNull());
}

function readNumber(obj: MuPdfPdfObject | null | undefined): number | undefined {
  if (isMissing(obj)) return undefined;
  if (typeof obj.asNumber !== 'function') return undefined;
  const n = obj.asNumber();
  return Number.isFinite(n) ? n : undefined;
}

function readBox(page: MuPdfTextPage, key: string): readonly [number, number, number, number] | undefined {
  const pageObj = typeof page.getObject === 'function' ? page.getObject() : undefined;
  let node: MuPdfPdfObject | null | undefined = pageObj;
  // Inherited boxes live on a Pages ancestor.
  for (let depth = 0; depth < 8 && !isMissing(node); depth += 1) {
    const box = node.get(key);
    if (!isMissing(box)) {
      const vals = [0, 1, 2, 3].map((i) => readNumber(box.get(i)));
      if (vals.every((v): v is number => v !== undefined)) {
        const [a, b, c, d] = vals as [number, number, number, number];
        return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
      }
    }
    node = node.get('Parent');
  }
  return undefined;
}

function pageRotation(page: MuPdfTextPage): number {
  let node: MuPdfPdfObject | null | undefined = typeof page.getObject === 'function' ? page.getObject() : undefined;
  for (let depth = 0; depth < 8 && !isMissing(node); depth += 1) {
    const r = readNumber(node.get('Rotate'));
    if (r !== undefined) return ((r % 360) + 360) % 360;
    node = node.get('Parent');
  }
  return 0;
}

/** One letter as MuPDF places it: x from the left, baseline from the top. */
export interface MuPdfCharBox {
  readonly c: string;
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  readonly size: number;
  readonly font: string;
}

const WEAK_LTR_RX = /[0-9\u0660-\u0669\u06F0-\u06F9A-Za-z@._\-+/:]/;

function runKind(c: string): 'space' | 'arabic' | 'ltr' | 'other' {
  if (/\s/.test(c)) return 'space';
  if (ARABIC_LETTER_RX.test(c) && !/[\u0660-\u0669\u06F0-\u06F9]/.test(c)) return 'arabic';
  if (WEAK_LTR_RX.test(c)) return 'ltr';
  return 'other';
}

/**
 * Cleans one MuPDF line:
 * - LibreOffice wraps each dotted letter (a dotless base plus a dot glyph) in an ActualText span;
 *   MuPDF repeats the span's letter for the second glyph as a zero-width copy inside the first
 *   letter's box. That copy is dropped. A real double letter has two boxes side by side.
 * - A letter drawn as a dotless base plus a dot (Chrome PDFs) gets a zero-width box at its left
 *   edge; its right edge is where the next character to its right starts (capped at 0.45 em).
 */
function cleanLineChars(line: readonly MuPdfCharBox[]): MuPdfCharBox[] {
  const deduped = line.filter((ch, i) => {
    if (ch.x1 - ch.x0 >= 0.5) return true;
    const neighbours = [line[i - 1], line[i + 1]];
    return !neighbours.some(
      (n) => n !== undefined && n.c === ch.c && n.x1 - n.x0 >= 0.5 && ch.x0 >= n.x0 - 0.5 && ch.x0 <= n.x1 + 0.5,
    );
  });
  const byX = [...deduped].sort((a, b) => a.x0 - b.x0);
  return deduped.map((ch) => {
    if (ch.x1 - ch.x0 >= 0.5) return ch;
    const cap = ch.x0 + ch.size * 0.45;
    const right = byX.find((o) => o !== ch && o.x0 > ch.x0 + 0.3);
    return { ...ch, x1: Math.min(cap, right?.x0 ?? cap) };
  });
}

/**
 * Splits one MuPDF line into word-sized items: at spaces, where the script changes, and where a
 * character is not next to the one before it (MuPDF sometimes puts a line's last Arabic letter at
 * the start of the line; as its own item it lands back in place when items are sorted by x).
 */
function lineToItems(chars: readonly MuPdfCharBox[], pageH: number, cropX0: number): PdfJsTextItem[] {
  const out: PdfJsTextItem[] = [];
  // Separate dot glyphs report their own, shifted origins; one baseline per line keeps every
  // word of the line on the same row for the table and line builders.
  const baselines = chars.filter((c) => !/\s/.test(c.c)).map((c) => c.baseline).sort((a, b) => a - b);
  const baseline = baselines[Math.floor(baselines.length / 2)] ?? 0;
  let run: MuPdfCharBox[] = [];
  let kind: ReturnType<typeof runKind> | null = null;

  const flush = (): void => {
    if (run.length === 0) return;
    const x0 = Math.min(...run.map((r) => r.x0));
    const x1 = Math.max(...run.map((r) => r.x1));
    const size = Math.max(...run.map((r) => r.size));
    // MuPDF's own order is unreliable in short Arabic runs (table cells came out reversed), so
    // every run is read by position: left to right for digits and Latin, right to left for Arabic.
    // The sort is stable, so a vowel mark stays after the letter it shares a position with.
    // A mark drawn over the middle of its letter counts as standing where the letter starts.
    const letters = run.filter((r) => !/\p{M}/u.test(r.c));
    const placeOf = (r: MuPdfCharBox): number =>
      /\p{M}/u.test(r.c) ? (letters.find((l) => r.x0 >= l.x0 - 0.1 && r.x0 < l.x1 - 0.1)?.x0 ?? r.x0) : r.x0;
    const isMark = (r: MuPdfCharBox): number => (/\p{M}/u.test(r.c) ? 1 : 0);
    const indexed = run.map((r, i) => ({ r, i, x: placeOf(r) }));
    const ordered = (
      kind === 'arabic'
        ? indexed.sort((a, b) => b.x - a.x || isMark(a.r) - isMark(b.r) || a.i - b.i)
        : indexed.sort((a, b) => a.r.x0 - b.r.x0 || a.i - b.i)
    ).map((e) => e.r);
    out.push({
      str: ordered.map((r) => r.c).join(''),
      transform: [size, 0, 0, size, x0 + cropX0, pageH - baseline],
      width: Math.max(0.5, x1 - x0),
      fontName: run[0]?.font ?? '',
      logicalOrder: true,
    });
    run = [];
    kind = null;
  };

  for (const ch of chars) {
    const k = runKind(ch.c);
    if (k === 'space') {
      flush();
      continue;
    }
    const prev = run.at(-1);
    if (prev !== undefined) {
      // With 'inhibit-spaces' the only spaces left are real ones, so a word is split only where
      // the script changes or a letter jumps far away (letters made of a dotless base and a dot
      // have zero-width boxes, so small gaps inside a word are normal).
      const far = Math.min(Math.abs(ch.x0 - prev.x1), Math.abs(prev.x0 - ch.x1)) > ch.size * 1.5;
      const sameKind = kind === k || (kind === 'other' && k !== 'arabic') || (k === 'other' && kind !== 'arabic');
      if (far || !sameKind) flush();
    }
    if (kind === null || kind === 'other') kind = k;
    run.push(ch);
  }
  flush();
  return rejoinLoneLetters(out, chars.filter((c) => runKind(c.c) === 'space'));
}

/** The words of one MuPDF line, with Arabic letters in reading order. */
export function muPdfLineItems(chars: readonly MuPdfCharBox[], pageHeight: number): readonly PdfJsTextItem[] {
  return lineToItems(cleanLineChars(chars), pageHeight, 0);
}

/**
 * Puts a word's last letter back on it: "ف" + "ي" is "في". MuPDF hands that letter over apart from
 * its word, and in some fonts a small gap is left between the two. A letter is only a word of its
 * own when the file has a space there, so without one it belongs to the word on its right.
 */
function rejoinLoneLetters(items: readonly PdfJsTextItem[], spaces: readonly MuPdfCharBox[]): PdfJsTextItem[] {
  if (spaces.length === 0) return [...items];
  const out = [...items];
  for (const lone of items) {
    if (!/^\p{Script=Arabic}\p{M}*$/u.test(lone.str ?? '')) continue;
    const size = lone.transform?.[0] ?? 0;
    const x0 = lone.transform?.[4] ?? 0;
    const end = x0 + (lone.width ?? 0);
    const word = out.find((w) => {
      const gap = (w.transform?.[4] ?? 0) - end;
      return w !== lone && /\p{Script=Arabic}\p{M}*$/u.test(w.str ?? '') && gap > -size * 0.2 && gap <= size * 0.3;
    });
    const wordX = word?.transform?.[4];
    if (word === undefined || wordX === undefined) continue;
    const middle = (end + wordX) / 2;
    if (spaces.some((s) => (s.x0 + s.x1) / 2 >= x0 && (s.x0 + s.x1) / 2 <= Math.max(wordX, middle) + size * 0.1)) continue;
    out[out.indexOf(word)] = {
      ...word,
      str: `${word.str ?? ''}${lone.str ?? ''}`,
      width: wordX + (word.width ?? 0) - x0,
      transform: [...(word.transform ?? []).slice(0, 4), x0, word.transform?.[5] ?? 0],
    };
    out.splice(out.indexOf(lone), 1);
  }
  return out;
}

export interface RobustTextSource {
  /** pdf.js items unless they lost letters, then items rebuilt from MuPDF. */
  pageItems(pageIndex0: number, pdfjsItems: readonly PdfJsTextItem[]): Promise<{
    readonly items: readonly PdfJsTextItem[];
    readonly source: 'pdfjs' | 'mupdf';
  }>;
  /** Items rebuilt from MuPDF for this page, or null when MuPDF cannot help (rotated page, error). */
  mupdfItems(pageIndex0: number): Promise<readonly PdfJsTextItem[] | null>;
  close(): void;
}

export function createRobustTextSource(pdfBytes: ArrayBuffer | Uint8Array): RobustTextSource {
  let docPromise: Promise<MuPdfTextDocument | null> | null = null;
  const cache = new Map<number, readonly PdfJsTextItem[] | null>();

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

  const mupdfItems = async (pageIndex0: number): Promise<readonly PdfJsTextItem[] | null> => {
    if (cache.has(pageIndex0)) return cache.get(pageIndex0) ?? null;
    const doc = await openDoc();
    let result: readonly PdfJsTextItem[] | null = null;
    if (doc !== null && pageIndex0 >= 0 && pageIndex0 < doc.countPages()) {
      let page: MuPdfTextPage | undefined;
      try {
        page = doc.loadPage(pageIndex0);
        if (pageRotation(page) === 0) {
          const crop = readBox(page, 'CropBox') ?? readBox(page, 'MediaBox');
          const bounds = page.getBounds();
          const cropX0 = crop?.[0] ?? 0;
          const cropY1 = crop?.[3] ?? (bounds[3] ?? 0) - (bounds[1] ?? 0);
          const st = page.toStructuredText('inhibit-spaces,preserve-whitespace');
          const items: PdfJsTextItem[] = [];
          let line: MuPdfCharBox[] = [];
          st.walk({
            beginLine: () => {
              line = [];
            },
            onChar: (c, origin, font, size, quad) => {
              const xs = [quad[0] ?? 0, quad[2] ?? 0, quad[4] ?? 0, quad[6] ?? 0];
              const x0 = Math.min(...xs);
              const x1 = Math.max(...xs);
              line.push({
                c,
                x0,
                x1,
                baseline: origin[1] ?? 0,
                size,
                font: typeof font.getName === 'function' ? font.getName() : '',
              });
            },
            endLine: () => {
              items.push(...lineToItems(cleanLineChars(line), cropY1, cropX0));
              line = [];
            },
          });
          st.destroy?.();
          result = items;
        }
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
      if (!isLossyPdfJsTextLayer(pdfjsItems)) return { items: pdfjsItems, source: 'pdfjs' };
      const alt = await mupdfItems(pageIndex0);
      if (alt === null || alt.length === 0) return { items: pdfjsItems, source: 'pdfjs' };
      // Use MuPDF only when its reading is cleaner than pdf.js's.
      if (textLayerPenalty(alt) >= textLayerPenalty(pdfjsItems)) return { items: pdfjsItems, source: 'pdfjs' };
      return { items: alt, source: 'mupdf' };
    },
    mupdfItems,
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
