import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, type PDFPage, type PDFRef } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { PagePicture, type Rect } from '../../inspection/pageCoverScan';
import type { DocumentId, OutputArtifact } from '../../types';
import type { DirectionFinding, DirectionLean, DirectionOperation, DirectionReport, DirectionResult, FileLetters } from '../../types.direction';
import { languageOfText } from '../../utils/arabicLanguages';
import { chooseArabicFontFor } from '../../utils/localArabicFontLoader';
import { savePdfClean } from '../../utils/pdfCleanSave';
import { readGlyphText } from '../arabic/muPdfGlyphText';
import { readFormDrawing } from '../everyday/pageLayoutReader';
import { placeItems } from '../office/officeReader';
import { findRuledTables } from '../office/tableFinder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import type { AppLetters } from './appLetters';
import { plainLetters } from './arabicForms';
import { findBroken } from './brokenLines';
import { expectedLetters, planChanges, planLines, together, type ChangePlan } from './changeWords';
import { digitsUsed, isArabicLetter, isLatinLetter } from './directionRules';
import { fontFamily, LetterCollector, refOfFont, textOfWord, wordsOfPage, writtenLetters } from './fileLetters';
import { canFlip, canMoveDrawings, canMovePictures, canMoveText, canPaintEarlier, moveOnPage, partsToChange, PartCopies, pictureAfter, placeAfter, readProgram, type PageProgram } from './moveInFile';
import { findOnPage, leanOf, planPage, type PagePlan, type PlannedFinding } from './pageDirection';
import { readPageLetters, type BracketMemory, type Letter, type MuDirectionDocument, type MuDirectionPage, type MuDirectionRuntime, type PageLetters, type Shape } from './pageLetters';
import { isArabicLine, lookAt, type PageLook } from './pageLook';
import { correctSpelling } from './spellingRules';
import { fileLetters, findWords, mayTurnYears, type PageWords } from './wordFindings';

/**
 * Fix Arabic Direction. What Fixer (https://github.com/jssrom/fixer) does for PowerPoint and Word files,
 * for PDF files: Arabic that was laid out from left to right is moved to where it belongs.
 *
 * Only places change. Every letter stays the same letter in the same font, and every page is read
 * again afterwards: if one letter is not exactly where it should be, the page is left as it was.
 */

const N = (name: string): PDFName => PDFName.of(name);
const SLIDE_SMALLEST = 12;
const PREVIEW_WIDTH = 1100;

interface Session {
  readonly mupdf: MuDirectionRuntime;
  readonly doc: MuDirectionDocument;
  readonly brackets: BracketMemory;
}

async function openSession(bytes: Uint8Array): Promise<Session> {
  const mupdf = (await loadMuPdfWasm()) as unknown as MuDirectionRuntime;
  const doc = mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf');
  if (doc.countPages() === 0) {
    doc.destroy();
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'No readable pages were found. The file is damaged or was not fully downloaded.');
  }
  return { mupdf, doc, brackets: new Map() };
}

function withPage<T>({ doc }: Session, index: number, work: (page: MuDirectionPage) => T): T {
  const page = doc.loadPage(index);
  try { return work(page); } finally { page.destroy(); }
}

const isArabicText = (letters: readonly Letter[]): boolean => letters.some((l) => l.visible && isArabicLetter(l.char));

/** Reads one page. Pages without Arabic are not looked at any closer. */
function lookAtPage(session: Session, index: number): PageLook {
  return withPage(session, index, (page) => {
    const letters = readPageLetters(session.mupdf, page, session.brackets);
    if (!isArabicText(letters.letters)) return lookAt(index, letters, [], []);
    const read = readGlyphText(page, session.mupdf).items;
    const items = placeItems(read, page.getTransform(), page.getBounds(), letters.height);
    const drawing = readFormDrawing(session.mupdf, page);
    const placed = items.map((it) => ({ x: it.transform?.[4] ?? 0, y: letters.height - (it.transform?.[5] ?? 0), width: it.width ?? 0, size: Math.hypot(it.transform?.[2] ?? 0, it.transform?.[3] ?? 12), text: it.str ?? '' }));
    return lookAt(index, letters, placed, findRuledTables(drawing, items));
  });
}

interface Survey { readonly looks: readonly PageLook[]; readonly findings: readonly (readonly PlannedFinding[])[]; readonly closed: ReadonlySet<number>; readonly lean: DirectionLean }

/**
 * Reads the file and lists what is wrong in it. The same file always gives the same list. Once it is
 * known how the whole file leans, single pages can be read alone.
 */
function survey(session: Session, pdf: PDFDocument, onProgress: (share: number) => void, only: { readonly pages: ReadonlySet<number>; readonly lean: DirectionLean } | null): Survey {
  const pages = Array.from({ length: Math.min(session.doc.countPages(), pdf.getPageCount()) }, (_, i) => i).filter((i) => only === null || only.pages.has(i));
  const looks = pages.map((index, i) => {
    const look = lookAtPage(session, index);
    onProgress(((i + 1) / pages.length) * 0.8);
    return look;
  });
  const lean = only?.lean ?? leanOf(looks);
  const closed = new Set<number>();
  const uses = new UseCount(pdf);
  const findings = looks.map((look, i) => {
    const found = findOnPage(look, lean, new Set(findBroken(look).map((b) => b.line)));
    onProgress(0.8 + ((i + 1) / looks.length) * 0.2);
    if (!found.some((f) => f.level !== 'look')) return found;
    const program = readProgram(pdf, look.pageIndex);
    if (!canMoveText(program, look.page)) {
      closed.add(look.pageIndex);
      return found.map((f): PlannedFinding => ({ ...f, level: 'look', reason: null }));
    }
    const drawings = canMoveDrawings(program, look.page);
    const pictures = canMovePictures(program, look.page);
    return found.map((f): PlannedFinding => {
      if (f.level === 'look') return f;
      const plan = planPage(look, [f]);
      if ((!drawings && plan.drawings.size + plan.mirrored.size + plan.earlier.size > 0) || (!pictures && plan.pictures.size + plan.shadows.size > 0) || (plan.earlier.size > 0 && !canPaintEarlier(program, look.page, plan))) return { ...f, level: 'look', reason: 'drawing' };
      if (!canFlip(program, look.page, plan.flipped)) return { ...f, level: 'look', reason: 'lone-bracket' };
      const used = partsToChange(program, look.page, plan);
      // The page can have its own copy of a part, unless it draws the part twice itself or finds it inside another one.
      const shared = [...used].some((part) => uses.of(part) > 1 && !(program.ownForms.includes(part) && program.forms.filter((o) => o === part).length === 1));
      return shared ? { ...f, level: 'look', reason: 'repeated' } : f;
    });
  });
  return { looks, findings, closed, lean };
}

/** How often a reused part of the file is drawn. Counted once, and only if it matters. */
class UseCount {
  private counts: Map<PDFRef, number> | null = null;
  constructor(private readonly pdf: PDFDocument) {}
  of(ref: PDFRef): number { return this.count().get(ref) ?? 0; }
  private count(): ReadonlyMap<PDFRef, number> {
    if (this.counts !== null) return this.counts;
    this.counts = new Map();
    for (let i = 0; i < this.pdf.getPageCount(); i += 1) for (const form of readProgram(this.pdf, i)?.forms ?? []) this.counts.set(form, (this.counts.get(form) ?? 0) + 1);
    return this.counts;
  }
}

// --- Words written anew ------------------------------------------------------------------------------------

const NO_LETTERS: FileLetters = { faces: [], mainFont: '', otherFonts: [], digits: null };

const languageOf = (looks: readonly PageLook[]): DirectionReport['language'] => languageOfText(looks.map((l) => l.items.map((it) => it.text).join(' ')).join(' ').slice(0, 40_000));

/** Collects the letters of the file, when there is something they could be used for. */
function studyLetters(session: Session, pdf: PDFDocument, looks: readonly PageLook[], broken: ReadonlySet<PageLook>, onProgress: (share: number) => void): FileLetters | null {
  const arabic = looks.filter((l) => isArabicText(l.page.letters) && !broken.has(l));
  const fonts = new Set(arabic.flatMap((l) => l.page.letters.filter((o) => o.visible && isArabicLetter(o.char)).map((o) => fontFamily(o.font))));
  // The spelling of Arabic is not that of Persian: "او" is a word there. Their digits have other shapes too.
  const isArabic = languageOf(looks) === 'ar';
  const rare = isArabic ? digitsOf(looks) : null;
  const misspelled = (look: PageLook): boolean => {
    const words = wordsOfPage(look).map(textOfWord);
    return words.some((w, i) => correctSpelling(w, words[i - 1] ?? null) !== null);
  };
  if (fonts.size < 2 && rare === null && !(isArabic && arabic.some(misspelled))) return null;
  const collector = new LetterCollector(pdf);
  arabic.forEach((look, i) => {
    const program = readProgram(pdf, look.pageIndex);
    withPage(session, look.pageIndex, (page) => readPageLetters(session.mupdf, page, session.brackets, (letters, draw) => {
      if (canMoveText(program, letters)) collector.add({ ...look, page: letters }, writtenLetters(program), draw);
    }));
    onProgress((i + 1) / arabic.length);
  });
  return fileLetters(collector, rare === null ? null : rare.style === '123' ? '١٢٣' : '123');
}

function wordsOn(pdf: PDFDocument, look: PageLook, letters: FileLetters, uses: UseCount): { readonly words: PageWords; readonly program: PageProgram } | null {
  const program = readProgram(pdf, look.pageIndex);
  if (!canMoveText(program, look.page)) return null;
  // A part that several pages share can be changed for one of them, unless it is drawn twice or inside another one.
  const open = program.texts.flatMap(({ form, strings }) => {
    const mine = form === null || uses.of(form) <= 1 || (program.ownForms.includes(form) && program.forms.filter((o) => o === form).length === 1);
    return strings.flatMap((s) => s.codes.map(() => mine));
  });
  return { program, words: findWords(look, program, writtenLetters(program), letters, (w) => refOfFont(pdf, w.font), (list) => list.every((i) => open[i] === true)) };
}

/** Offers for the whole file. */
function findNewWords(session: Session, pdf: PDFDocument, looks: readonly PageLook[], onProgress: (share: number) => void): { readonly letters: FileLetters | null; readonly findings: readonly DirectionFinding[] } {
  const broken = new Set(looks.filter((l) => findBroken(l).length > 0));
  const letters = studyLetters(session, pdf, looks, broken, onProgress);
  const uses = new UseCount(pdf);
  const findings = looks.filter((l) => letters !== null || mayTurnYears(l) || broken.has(l)).flatMap((look) => wordsOn(pdf, look, letters ?? NO_LETTERS, uses)?.words.findings ?? []);
  return { letters, findings };
}

/** The ids of findings about words are told apart by the letter after the page. */
const isWordFinding = (id: string): boolean => /^\d+-[fnhrxg]/.test(id);

async function appLettersFor(pdf: PDFDocument, looks: readonly PageLook[]): Promise<AppLetters | null> {
  chooseArabicFontFor(looks.map((l) => l.page.letters.map((o) => o.text).join('')).join(''));
  return (await import('./appLetters')).AppLetters.forFile(pdf);
}

/** Writes the chosen words anew. Works on a finished file, so that what was moved before is already in its place. */
async function writeWords(brackets: BracketMemory, source: Uint8Array, letters: FileLetters, ids: ReadonlySet<string>, onProgress: (share: number) => void): Promise<Written> {
  const session: Session = { ...(await openSession(source)), brackets };
  const failed = new Set<number>();
  const pages = [...new Set([...ids].map((id) => parseInt(id, 10)))].sort((a, b) => a - b);
  try {
    const looks = pages.map((index) => withPage(session, index, (page) => lookAt(index, readPageLetters(session.mupdf, page, brackets), [], [])));
    onProgress(0.3);
    for (;;) {
      const pdf = await loadPdf(source);
      const uses = new UseCount(pdf);
      const copies = new PartCopies(pdf);
      const plans = new Map<PageLook, ChangePlan>();
      // Lines that are not joined have to be written with another font, because the file has no joined letters.
      const own = [...ids].some((id) => /-[xg]$/.test(id)) ? await appLettersFor(pdf, looks) : null;
      let done = 0;
      for (const look of looks) {
        if (failed.has(look.pageIndex)) continue;
        const found = wordsOn(pdf, look, letters, uses);
        if (found === null) { failed.add(look.pageIndex); continue; }
        const lines = found.words.linesFor(ids);
        if (lines.length > 0 && own === null) throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'A font with Arabic letters is needed to write these lines again.');
        const plan = together(planChanges(look, found.words.changesFor(ids)), planLines(look, own === null ? [] : lines.map((l) => ({ line: l.line, put: own.spell(l.text) }))));
        if ((plan.writes?.size ?? 0) === 0) continue;
        let { program } = found;
        const shared = new Set([...partsToChange(program, look.page, plan)].filter((part) => uses.of(part) > 1));
        if (shared.size > 0) {
          copies.giveOwn(look.pageIndex, shared);
          const again = readProgram(pdf, look.pageIndex);
          if (!canMoveText(again, look.page)) { failed.add(look.pageIndex); continue; }
          program = again;
        }
        const places = withPage(session, look.pageIndex, (page) => new PagePlaces(page));
        moveOnPage(program, look.page, plan, (area) => places.storedArea(area));
        moveAreas(pdf.getPage(look.pageIndex), places, plan);
        plans.set(look, plan);
        done += plan.writes?.size ?? 0;
      }
      if (plans.size === 0) return { bytes: source, failed, done: 0 };
      copies.joinEqual();
      const bytes = await savePdfClean(pdf);
      onProgress(0.6);
      const result = await openSession(bytes);
      let clean = true;
      try {
        for (const [look, plan] of plans) {
          const after = withPage(result, look.pageIndex, (page) => readPageLetters(result.mupdf, page, brackets));
          const scale = Math.min(1.5, 2000 / Math.max(look.page.width, look.page.height));
          if (isAsWritten(look, after, plan) && looksRight(lookOf(session, look.pageIndex, scale), lookOf(result, look.pageIndex, scale), scale, { ...plan, shapes: [] }, [])) continue;
          failed.add(look.pageIndex);
          clean = false;
        }
      } finally {
        result.doc.destroy();
      }
      onProgress(1);
      if (clean) return { bytes, failed, done };
    }
  } finally {
    session.doc.destroy();
  }
}

/** Every letter that stayed is where it should be, and every new sign too. */
function isAsWritten(look: PageLook, after: PageLetters, plan: ChangePlan): boolean {
  const expected = expectedLetters(look, plan);
  return expected.length === after.letters.length && look.page.pictures.length === after.pictures.length && look.page.shapes.length === after.shapes.length && expected.every((e, i) => {
    const now = after.letters[i];
    return now !== undefined && (now.char === e.char || (e.plain !== null && plainLetters(now.text) === e.plain)) && Math.abs(now.x - e.x) < 0.3 && Math.abs(now.y - e.y) < 0.15 && Math.abs(now.size - e.size) < 0.05;
  });
}

// --- The rest of the report ------------------------------------------------------------------------------

/** Fonts drawn by the file itself come without a name. */
const NAMELESS_FONT_RX = /^Type3\b/;

function fontsOf(looks: readonly PageLook[], known: FileLetters | null): Pick<DirectionReport, 'mainFont' | 'extraFonts'> {
  const fonts = new Map<string, { letters: number; readonly pages: Set<number> }>();
  for (const look of looks) {
    for (const l of look.page.letters) {
      if (!l.visible || !isArabicLetter(l.char)) continue;
      const name = fontFamily(l.font);
      if (name.length === 0 || NAMELESS_FONT_RX.test(name)) continue;
      const font = fonts.get(name) ?? { letters: 0, pages: new Set<number>() };
      font.letters += 1;
      font.pages.add(look.pageIndex + 1);
      fonts.set(name, font);
    }
  }
  const [main, ...others] = [...fonts].sort((a, b) => b[1].letters - a[1].letters);
  const arabicPages = new Set([...fonts.values()].flatMap((f) => [...f.pages])).size;
  const letters = [...fonts.values()].reduce((n, f) => n + f.letters, 0);
  return {
    mainFont: main?.[0] ?? null,
    // A second font on half of the pages is the design, such as a font for titles. In a short file its share of the text tells.
    extraFonts: others.filter(([name]) => known === null || known.otherFonts.includes(name)).filter(([, f]) => (arabicPages < 6 ? f.letters < letters * 0.1 : f.pages.size < Math.max(3, arabicPages / 2))).map(([name, f]) => ({ name, pages: [...f.pages].sort((a, b) => a - b) })),
  };
}

function digitsOf(looks: readonly PageLook[]): DirectionReport['otherDigits'] {
  const western: number[] = [];
  const indic: number[] = [];
  let [w, a] = [0, 0];
  for (const look of looks) {
    let [here, there] = [false, false];
    for (const s of look.lines) {
      if (!isArabicLine(s)) continue;
      const use = digitsUsed(look.items.filter((it) => Math.abs(it.y - s.line.y) < s.line.size * 0.45 && it.x > s.line.x0 - 1 && it.x < s.line.x1 + 1).sort((p, q) => q.x - p.x).map((it) => it.text).join(' '));
      if (use.western) { w += 1; here = true; }
      if (use.arabicIndic) { a += 1; there = true; }
    }
    if (here) western.push(look.pageIndex + 1);
    if (there) indic.push(look.pageIndex + 1);
  }
  if (w === 0 || a === 0) return null;
  return w < a ? { style: '123', pages: western } : { style: '١٢٣', pages: indic };
}

/** Fonts that the pages use but the file does not carry, leaving out the ones every viewer has. */
function missingFonts(pdf: PDFDocument): readonly string[] {
  const missing = new Set<string>();
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || object.get(N('Type')) !== N('Font') || object.get(N('Subtype')) === N('Type3') || object.get(N('Subtype')) === N('Type0')) continue;
    const name = object.lookup(N('BaseFont'));
    const described = object.lookup(N('FontDescriptor'));
    const inside = described instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => described.has(N(k)));
    if (inside || !(name instanceof PDFName)) continue;
    const plain = fontFamily(name.decodeText());
    if (!/^(?:Helvetica|Times|Courier|Symbol|ZapfDingbats)/i.test(plain)) missing.add(plain);
  }
  return [...missing];
}

const COMMENT_RX = /^(?:Text|FreeText|Highlight|Underline|StrikeOut|Squiggly|Ink|Stamp|Caret|Note)$/;

function needsMarking(pdf: PDFDocument): boolean {
  const language = pdf.catalog.lookup(N('Lang'));
  const said = language instanceof PDFString || (language !== undefined && 'decodeText' in language) ? (language as PDFString).decodeText() : '';
  const preferences = pdf.catalog.lookup(N('ViewerPreferences'));
  return !/^(?:ar|fa|ur|per)/i.test(said) || !(preferences instanceof PDFDict) || preferences.get(N('Direction')) !== N('R2L');
}

/** "????" in place of a word. A question that ends in "???" is not one. */
const LOST_RX = /(?:^|[\s:،(-])\?{3,}/m;

function reportOf(session: Session, pdf: PDFDocument, bytes: Uint8Array, { looks, findings, closed, lean }: Survey, words: { readonly letters: FileLetters | null; readonly findings: readonly DirectionFinding[] }): DirectionReport {
  const isArabicPage = (look: PageLook): boolean => look.lines.some(isArabicLine);
  const pages = (test: (look: PageLook) => boolean): readonly number[] => looks.filter(test).map((l) => l.pageIndex + 1);
  const arabicPages = pages(isArabicPage);
  const mostlyArabic = arabicPages.length * 2 > looks.length;
  const latinWords = (look: PageLook): boolean => look.lines.some((s) => s.line.clusters.map((c) => (isLatinLetter(c.char) ? c.char : ' ')).join('').trim().split(/\s+/).filter((w) => w.length > 1).length > 2);
  return {
    pageCount: looks.length,
    arabicPages,
    findings: [...findings.flat().map(({ id, pageIndex, kinds, text, box, level, reason }) => ({ id, pageIndex, kinds, text, box, level, reason })), ...words.findings],
    letters: words.letters,
    language: languageOf(looks),
    otherDigits: languageOf(looks) === 'ar' ? digitsOf(looks) : null,
    ...fontsOf(looks, words.letters),
    missingFonts: missingFonts(pdf),
    smallTextPages: pages((l) => l.page.width > l.page.height * 1.2 && isArabicPage(l) && l.lines.some((s) => s.line.size < SLIDE_SMALLEST - 0.5 && s.line.clusters.length > 3)),
    englishPages: mostlyArabic ? pages((l) => !isArabicText(l.page.letters) && latinWords(l)) : [],
    commentPages: looks.filter((l) => withPage(session, l.pageIndex, (page) => page.getAnnotations().some((a) => COMMENT_RX.test(a.getType())))).map((l) => l.pageIndex + 1),
    picturePages: pages((l) => l.lines.length === 0 && l.page.pictures.some(({ rect: p }) => (p[2] - p[0]) * (p[3] - p[1]) > l.page.width * l.page.height * 0.4)),
    lostPages: pages((l) => LOST_RX.test(l.lines.map((s) => s.line.clusters.map((c) => c.char).join('')).join('\n'))),
    closedPages: [...closed].map((p) => p + 1).sort((a, b) => a - b),
    lean,
    needsMarking: mostlyArabic && needsMarking(pdf),
    hasSignature: /\/ByteRange/.test(new TextDecoder('latin1').decode(bytes)),
  };
}

// --- Writing the new file ------------------------------------------------------------------------------------

/** Turns places in the file into places on the page as people see it, and back. */
class PagePlaces {
  private readonly m: readonly [number, number, number, number, number, number];
  constructor(page: MuDirectionPage) {
    const [a = 1, b = 0, c = 0, d = -1, e = 0, f = 0] = page.getTransform();
    const [ox = 0, oy = 0] = page.getBounds();
    this.m = [a, b, c, d, e - ox, f - oy];
  }
  seen(x: number, y: number): readonly [number, number] {
    const [a, b, c, d, e, f] = this.m;
    return [x * a + y * c + e, x * b + y * d + f];
  }
  stored(x: number, y: number): readonly [number, number] {
    const [a, b, c, d, e, f] = this.m;
    const det = a * d - b * c;
    const [u, v] = [x - e, y - f];
    return [(u * d - v * c) / det, (v * a - u * b) / det];
  }
  storedArea(r: Rect): Rect { return boxAround([this.stored(r[0], r[1]), this.stored(r[2], r[3])]); }
}
const boxAround = (points: readonly (readonly [number, number])[]): Rect => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];

/** Links and highlights lie on the page as places of their own, so they have to follow their words. */
function moveAreas(page: PDFPage, places: PagePlaces, plan: Pick<PagePlan, 'areas'>): void {
  const annotations = page.node.lookup(N('Annots'));
  if (!(annotations instanceof PDFArray) || plan.areas.length === 0) return;
  const numbers = (list: unknown): number[] | null => {
    if (!(list instanceof PDFArray)) return null;
    const out = list.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN));
    return out.some(Number.isNaN) ? null : out;
  };
  /** The new place of an area, or null when none of the words under it moved. */
  const moved = (area: Rect): Rect | null => {
    const under = plan.areas.filter(({ from }) => (from[1] + from[3]) / 2 > area[1] && (from[1] + from[3]) / 2 < area[3] && Math.min(from[2], area[2]) - Math.max(from[0], area[0]) > 0.5);
    if (under.length === 0) return null;
    const parts = under.map(({ from, to }): Rect => {
      const by = to[0] - from[0];
      return [Math.max(from[0], area[0]) + by, area[1], Math.min(from[2], area[2]) + by, area[3]];
    });
    return boxAround(parts.flatMap((p) => [[p[0], p[1]], [p[2], p[3]]] as const));
  };
  for (let i = 0; i < annotations.size(); i += 1) {
    const annotation = annotations.lookup(i);
    if (!(annotation instanceof PDFDict) || !/^\/(?:Link|Highlight|Underline|StrikeOut|Squiggly)$/.test(annotation.get(N('Subtype'))?.toString() ?? '')) continue;
    const rect = numbers(annotation.lookup(N('Rect')));
    if (rect?.length !== 4) continue;
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = rect;
    const quads = numbers(annotation.lookup(N('QuadPoints')));
    const onPage = boxAround([places.seen(x0, y0), places.seen(x1, y1)]);
    const to = moved(onPage);
    if (to === null) continue;
    annotation.set(N('Rect'), pdfNumbers(annotation, places.storedArea(to)));
    if (quads !== null && quads.length % 8 === 0) {
      const out: number[] = [];
      for (let q = 0; q < quads.length; q += 8) {
        const corners = [0, 2, 4, 6].map((k) => places.seen(quads[q + k] ?? 0, quads[q + k + 1] ?? 0));
        const own = boxAround(corners);
        const next = moved(own) ?? own;
        const stretch = (next[2] - next[0]) / Math.max(own[2] - own[0], 0.01);
        for (const [x, y] of corners) out.push(...places.stored(next[0] + (x - own[0]) * stretch, y));
      }
      annotation.set(N('QuadPoints'), pdfNumbers(annotation, out));
      // The drawn look of a highlight has the old place in it. Viewers draw it again from the points.
      annotation.delete(N('AP'));
    }
  }
}
const pdfNumbers = (owner: PDFDict, values: readonly number[]): PDFArray => {
  const list = PDFArray.withContext(owner.context);
  for (const v of values) list.push(PDFNumber.of(Math.round(v * 1000) / 1000));
  return list;
};

const shown = ({ x, width, frame }: Letter): number => Math.max(0, Math.min(x + width, frame[1]) - Math.max(x, frame[0]));

/** Reads the page again and compares every letter with where it should be now. */
function isAsPlanned(before: PageLetters, after: PageLetters, plan: PagePlan): boolean {
  if (before.letters.length !== after.letters.length || before.pictures.length !== after.pictures.length) return false;
  const lettersFit = before.letters.every((l, i) => {
    const now = after.letters[i];
    return now !== undefined && now.char === l.char && (now.bracket === l.bracket) !== plan.flipped.has(i) && Math.abs(now.x - l.x - (plan.letters.get(i) ?? 0)) < 0.3 && Math.abs(now.y - l.y) < 0.1 &&
      // As much of it can be seen as before.
      (l.char.trim().length === 0 || Math.abs(shown(now) - shown(l)) < 0.6);
  });
  if (!before.pictures.every(({ rect }, i) => pictureAfter(i, rect, plan).every((v, k) => Math.abs((after.pictures[i]?.rect[k] ?? Infinity) - v) < 0.5))) return false;
  if (!lettersFit || before.shapes.length !== after.shapes.length) return false;
  // A frame may have cut off a hair of a letter at its old place.
  const sides = (a: number, b: number): boolean => Math.min(Math.abs(a), Math.abs(b)) < 0.5 && Math.max(Math.abs(a), Math.abs(b)) < 1.5;
  const fits = (s: Shape, now: Shape | undefined): boolean => {
    const to = placeAfter(s.step, s.rect, plan);
    return now !== undefined && now.colour === s.colour && sides(now.rect[0] - to[0], now.rect[2] - to[2]) && Math.abs(now.rect[1] - s.rect[1]) < 0.3;
  };
  if (plan.earlier.size === 0) return before.shapes.every((s, i) => fits(s, after.shapes[i]));
  // Boxes that are painted earlier have changed places in the list, but none may be missing.
  const left = [...after.shapes];
  return before.shapes.every((s) => {
    const i = left.findIndex((o) => fits(s, o));
    return i >= 0 && left.splice(i, 1).length === 1;
  });
}

/** Everything beside the moved words looks as before, and the words can be seen where they stand now. */
function looksRight(before: PagePicture, after: PagePicture, scale: number, plan: Pick<PagePlan, 'areas' | 'shapes' | 'drawings' | 'mirrored' | 'pictures' | 'shadows'>, pictures: PageLetters['pictures']): boolean {
  const pad = 3;
  const around = plan.areas.flatMap(({ from, to }) => [from, to]).map((r): Rect => [(r[0] - pad) * scale, (r[1] - (r[3] - r[1]) * 0.5 - pad) * scale, (r[2] + pad) * scale, (r[3] + (r[3] - r[1]) * 0.5 + pad) * scale]);
  const padded = ([x0, y0, x1, y1]: Rect): Rect => [(x0 - pad) * scale, (y0 - pad) * scale, (x1 + pad) * scale, (y1 + pad) * scale];
  for (const s of plan.shapes) if (plan.drawings.has(s.step) || plan.mirrored.has(s.step)) around.push(padded(s.rect), padded(placeAfter(s.step, s.rect, plan)));
  pictures.forEach(({ rect }, i) => { if (plan.pictures.has(i) || plan.shadows.has(i)) around.push(padded(rect), padded(pictureAfter(i, rect, plan))); });
  if (before.countDifferent(after, around) > Math.max(120, before.width * before.height * 0.0002)) return false;
  return plan.areas.filter((a) => a.words).every(({ from, to }) => {
    const [was, is] = [before.stats(from), after.stats(to)];
    return was === null || was.range < 40 || (is !== null && is.range > was.range * 0.5);
  });
}

function markAsArabic(pdf: PDFDocument, language: DirectionReport['language']): void {
  pdf.catalog.set(N('Lang'), PDFString.of(language));
  const known = pdf.catalog.lookup(N('ViewerPreferences'));
  const preferences = known instanceof PDFDict ? known : pdf.context.obj({});
  preferences.set(N('Direction'), N('R2L'));
  if (!(known instanceof PDFDict)) pdf.catalog.set(N('ViewerPreferences'), preferences);
}

const loadPdf = (bytes: Uint8Array): Promise<PDFDocument> => PDFDocument.load(bytes.slice(), { updateMetadata: false });

interface Written { readonly bytes: Uint8Array; readonly failed: ReadonlySet<number>; readonly done: number }

/** Makes the new file. A page that does not come out as planned is left out, and the file is made again without it. */
async function writeFixed(session: Session, source: Uint8Array, { looks, findings }: Survey, ids: ReadonlySet<string>, mark: DirectionReport['language'] | null, onProgress: (share: number) => void): Promise<Written> {
  const failed = new Set<number>();
  for (;;) {
    const pdf = await loadPdf(source);
    const plans = new Map<number, PagePlan>();
    const uses = new UseCount(pdf);
    const copies = new PartCopies(pdf);
    let done = 0;
    looks.forEach((look, i) => {
      const chosen = failed.has(look.pageIndex) ? [] : (findings[i] ?? []).filter((f) => f.level !== 'look' && ids.has(f.id));
      if (chosen.length === 0) return;
      const plan = planPage(look, chosen);
      let program: PageProgram | null = readProgram(pdf, look.pageIndex);
      if (!canMoveText(program, look.page)) { failed.add(look.pageIndex); return; }
      const shared = new Set([...partsToChange(program, look.page, plan)].filter((part) => uses.of(part) > 1));
      if (shared.size > 0) {
        copies.giveOwn(look.pageIndex, shared);
        program = readProgram(pdf, look.pageIndex);
        if (!canMoveText(program, look.page)) { failed.add(look.pageIndex); return; }
      }
      const places = withPage(session, look.pageIndex, (page) => new PagePlaces(page));
      moveOnPage(program, look.page, plan, (area) => places.storedArea(area));
      moveAreas(pdf.getPage(look.pageIndex), places, plan);
      plans.set(look.pageIndex, plan);
      done += chosen.length;
    });
    copies.joinEqual();
    onProgress(0.4);
    if (mark !== null) markAsArabic(pdf, mark);
    const bytes = await savePdfClean(pdf);
    onProgress(0.6);
    const result = await openSession(bytes);
    let clean = true;
    try {
      for (const [index, plan] of plans) {
        const look = looks.find((l) => l.pageIndex === index);
        const after = withPage(result, index, (page) => readPageLetters(result.mupdf, page, session.brackets));
        if (look !== undefined && isAsPlanned(look.page, after, plan)) {
          const scale = Math.min(1.5, 2000 / Math.max(look.page.width, look.page.height));
          if (looksRight(lookOf(session, index, scale), lookOf(result, index, scale), scale, plan, look.page.pictures)) continue;
        }
        failed.add(index);
        clean = false;
      }
    } finally {
      result.doc.destroy();
    }
    onProgress(1);
    if (clean) return { bytes, failed, done };
  }
}

function lookOf(session: Session, pageIndex: number, scale: number): PagePicture {
  return withPage(session, pageIndex, (page) => {
    const picture = page.toPixmap(session.mupdf.Matrix.scale(scale, scale), session.mupdf.ColorSpace.DeviceRGB, false, false);
    try { return new PagePicture(picture, scale); } finally { picture.destroy(); }
  });
}

function pictureOf(session: Session, pageIndex: number): Uint8Array {
  return withPage(session, pageIndex, (page) => {
    const [x0 = 0, , x1 = 1] = page.getBounds();
    const scale = Math.min(3, PREVIEW_WIDTH / Math.max(1, x1 - x0));
    const picture = page.toPixmap(session.mupdf.Matrix.scale(scale, scale), session.mupdf.ColorSpace.DeviceRGB, false, true);
    try { return picture.asPNG().slice(); } finally { picture.destroy(); }
  });
}

export async function executeDirection(
  op: DirectionOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly direction: DirectionResult }> {
  const buffer = sourceBuffers[op.documentId];
  if (buffer === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  const source = new Uint8Array(buffer);
  const empty: DirectionResult = { mode: op.mode, report: null, fixedCount: 0, newWords: 0, unchangedPages: [], left: [], scoreBefore: null, before: null, after: null };
  onProgress(2, 'opening');
  const pdf = await loadPdf(source);
  const session = await openSession(source);
  try {
    const share = op.mode === 'check' ? 70 : 50;
    const chosen = op.mode === 'preview' ? op.ids.filter((id) => id.startsWith(`${String(op.pageIndex)}-`)) : op.ids;
    const ids = new Set(chosen.filter((id) => !isWordFinding(id)));
    const wordIds = new Set(chosen.filter(isWordFinding));
    const only = op.mode === 'check' || op.lean === null ? null : { lean: op.lean, pages: new Set([...ids].map((id) => parseInt(id, 10))) };
    const found = survey(session, pdf, (part) => { onProgress(2 + Math.round(part * share), 'checking-direction'); }, only);
    if (op.mode === 'check') {
      const words = findNewWords(session, pdf, found.looks, (part) => { onProgress(72 + Math.round(part * 24), 'checking-direction'); });
      const report = reportOf(session, pdf, source, found, words);
      onProgress(100, 'done');
      return { artifacts: [], direction: { ...empty, report } };
    }
    if (chosen.length === 0 && op.mode === 'fix' && !op.markFile) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Nothing was chosen to fix.');
    const moved = await writeFixed(session, source, found, ids, op.mode === 'fix' && op.markFile ? op.language ?? languageOf(found.looks) : null, (part) => { onProgress(52 + Math.round(part * 25), 'moving-text'); });
    const words = wordIds.size === 0 ? null : await writeWords(session.brackets, moved.bytes, op.letters ?? NO_LETTERS, wordIds, (part) => { onProgress(77 + Math.round(part * 20), 'moving-text'); });
    const written = { bytes: words?.bytes ?? moved.bytes, done: moved.done, anew: words?.done ?? 0 };
    const unchangedPages = [...new Set([...moved.failed, ...(words?.failed ?? [])])].map((p) => p + 1).sort((a, b) => a - b);
    if (op.mode === 'preview') {
      const result = await openSession(written.bytes);
      try {
        return { artifacts: [], direction: { ...empty, unchangedPages, fixedCount: written.done, newWords: written.anew, before: pictureOf(session, op.pageIndex), after: pictureOf(result, op.pageIndex) } };
      } finally {
        result.doc.destroy();
      }
    }
    onProgress(100, 'done');
    const out = written.bytes.slice();
    return {
      artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: out.byteLength, buffer: out.buffer }],
      direction: { ...empty, unchangedPages, fixedCount: written.done, newWords: written.anew, left: op.left ?? [], scoreBefore: op.scoreBefore ?? null },
    };
  } finally {
    session.doc.destroy();
  }
}
