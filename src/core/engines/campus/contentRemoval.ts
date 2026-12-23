import { PDFDocument } from 'pdf-lib';
import {
  PagePicture, areaOf, coreOf, intersect, readDrawingOrder, readLines, readingText, shareInside,
  type Glyph, type MuScanPage, type MuScanRuntime, type PageChar, type Rect,
} from '../../inspection/pageCoverScan';
import type { RedactionBox } from '../../types.campus';
import { savePdfClean } from '../../utils/pdfCleanSave';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { removeOrphanedCopies } from './invisibleCopies';
import { writeLettersSingly } from './singleLetters';

/**
 * Deletes what lies in chosen places of a page and leaves everything around it as it was: the rest
 * stays real text that can be searched and copied. Every page is checked afterwards. A page that
 * cannot be done this way is reported, and the caller turns it into a picture instead.
 */

interface MuRemovalPage extends MuScanPage {
  createAnnotation(type: 'Redact'): { setRect(rect: Rect): void };
  getAnnotations(): readonly { getType(): string }[];
  applyRedactions(blackBoxes: boolean, images: number, lineArt: number, text: number): void;
}
interface MuRemovalDocument {
  countPages(): number;
  loadPage(index: number): MuRemovalPage;
  countLayers(): number;
  isLayerVisible(layer: number): boolean;
  saveToBuffer(options: string): { asUint8Array(): Uint8Array; destroy(): void };
  destroy(): void;
}
interface MuRemovalRuntime extends MuScanRuntime {
  readonly PDFDocument: { openDocument(bytes: Uint8Array, magic: string): MuRemovalDocument };
}

const IMAGES_KEEP = 0;
const IMAGES_ERASE = 2;
const DRAWINGS_KEEP = 0;
const DRAWINGS_REMOVE_COVERED = 1;
const TEXT_REMOVE = 0;
const TEXT_KEEP = 1;
/** A letter counts as covered when this much of its middle lies under the box. */
const COVERED = 0.3;
const MARK_RX = /\p{M}/u;
const BLANK_CODES = new Set([0x20, 0xa0]);

/** Finds what stands within half a point of a spot. */
function finder<T>(items: readonly T[], at: (item: T) => readonly [number, number]): (x: number, y: number) => readonly T[] {
  const cells = new Map<string, T[]>();
  const key = (x: number, y: number): string => `${String(x)}:${String(y)}`;
  for (const item of items) {
    const [x, y] = at(item);
    const k = key(Math.round(x), Math.round(y));
    const cell = cells.get(k);
    if (cell === undefined) cells.set(k, [item]); else cell.push(item);
  }
  return (x, y) => [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => cells.get(key(Math.round(x) + dx, Math.round(y) + dy)) ?? []))
    .filter((item) => { const [ix, iy] = at(item); return Math.hypot(ix - x, iy - y) < 0.5; });
}

export interface RemovalPlace {
  readonly pageIndex: number;
  /** In points from the top left of the page as it is shown. May lie outside the page. */
  readonly rect: Rect;
  /** Paint the place black afterwards. */
  readonly black: boolean;
  /**
   * everything: nothing at all may be left there, pictures and drawings included.
   * text: only letters go; the cover above them stays.
   */
  readonly what: 'everything' | 'text';
}

export interface ContentRemoval {
  readonly bytes: Uint8Array;
  /** Pages where it worked, as 0-based positions. */
  readonly donePages: ReadonlySet<number>;
  /** Pages that need another way (a scan, a drawing under the box, or a page that came out different). */
  readonly otherPages: ReadonlySet<number>;
  /** The letters that were there, for taking the same words out of bookmarks. */
  readonly removedText: readonly string[];
  /** Places where no letters were found although something was covered, so the words there are unknown. */
  readonly unknownPages: ReadonlySet<number>;
}

export interface RemovalOptions {
  /** Erase the pixels of a picture under the place instead of giving the page back. For corrections, not for secrets. */
  readonly erasePictures?: boolean;
  /** Take what can be deleted and accept that something may be left. A page that would look different stays as it was. */
  readonly bestEffort?: boolean;
  /** Change nothing: only read which words the places hold. */
  readonly onlyRead?: boolean;
  /** Pages that will become pictures anyway: read them, but leave them alone. */
  readonly leaveOut?: ReadonlySet<number>;
}

export function placeFromBox(box: RedactionBox, page: { readonly width: number; readonly height: number }, rest: Pick<RemovalPlace, 'black' | 'what'>): RemovalPlace {
  const x0 = box.xRatio * page.width;
  const y0 = box.yRatio * page.height;
  return { pageIndex: box.pageIndex, rect: [x0, y0, x0 + box.widthRatio * page.width, y0 + box.heightRatio * page.height], ...rest };
}

/** The size of each page as it is shown, in points. */
export async function readPageSizes(bytes: Uint8Array): Promise<readonly { readonly width: number; readonly height: number }[]> {
  const mupdf = (await loadMuPdfWasm()) as unknown as MuRemovalRuntime;
  const doc = mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf');
  try {
    return Array.from({ length: doc.countPages() }, (_, i) => {
      const page = doc.loadPage(i);
      try {
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.getBounds();
        return { width: x1 - x0, height: y1 - y0 };
      } finally {
        page.destroy();
      }
    });
  } finally {
    doc.destroy();
  }
}

function render(mupdf: MuRemovalRuntime, page: MuRemovalPage, width: number, height: number): { readonly picture: PagePicture; readonly scale: number } {
  const scale = Math.min(1.5, 2400 / Math.max(width, height));
  const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  try {
    return { picture: new PagePicture(pixmap, scale), scale };
  } finally {
    pixmap.destroy();
  }
}

/** Letters that stand in a place, as far as they can be read there. */
const lettersIn = (lines: readonly (readonly PageChar[])[], place: Rect, share: number): readonly (readonly PageChar[])[] =>
  lines
    .map((line) => line.filter((c) => !c.blank && !belongsToNeighbour(c, line) && shareInside(coreOf(c.rect), place) > share))
    .filter((line) => line.length > 0);

/** Two letters drawn as one shape: the second has no size of its own and goes wherever the first one goes. */
function belongsToNeighbour(c: PageChar, line: readonly PageChar[]): boolean {
  if (c.x1 - c.x0 >= 0.2) return false;
  return line.some((o) => o !== c && o.x1 - o.x0 >= 0.2 && !o.blank && c.x0 >= o.x0 - 1 && c.x0 <= o.x1 + 1);
}

/**
 * Vowel marks and accents that are drawn on their own and take up no width. They are not counted as
 * letters above, so they need their own look: a mark goes when the letter it stands on goes.
 */
function marksIn(glyphs: readonly Glyph[], lines: readonly (readonly PageChar[])[], place: Rect): readonly Rect[] {
  const inside = (g: Glyph): boolean => g.middle[0] >= place[0] && g.middle[0] <= place[2] && g.middle[1] >= place[1] && g.middle[1] <= place[3];
  const candidates = glyphs.filter((g) => g.drawn && !BLANK_CODES.has(g.code) && inside(g));
  if (candidates.length === 0) return [];
  const wide = lines.flat().filter((c) => !c.blank && c.x1 - c.x0 >= 0.2);
  const lettersAt = finder(wide, (c) => c.start);
  return candidates
    .filter((g) => {
      if (lettersAt(g.x, g.y).length > 0 && !MARK_RX.test(String.fromCodePoint(g.code))) return false;
      const under = wide.filter((c) => g.middle[0] >= c.rect[0] && g.middle[0] <= c.rect[2] && g.middle[1] >= c.rect[1] && g.middle[1] <= c.rect[3]);
      return under.length === 0 || under.some((c) => shareInside(coreOf(c.rect), place) > COVERED);
    })
    .map(({ middle: [x, y] }): Rect => [x - 0.15, y - 0.15, x + 0.15, y + 0.15]);
}

/** Thin bands through the middle of letters that stand side by side. */
function bandsOf(letters: readonly PageChar[], share: number): readonly Rect[] {
  const out: Rect[] = [];
  let last: PageChar | null = null;
  for (const c of letters) {
    const [x0, y0, x1, y1] = c.rect;
    const midX = (x0 + x1) / 2;
    const midY = (y0 + y1) / 2;
    const w = Math.max(0.4, (x1 - x0) * Math.max(0.4, share));
    const h = Math.max(0.4, (y1 - y0) * share);
    const band: Rect = [midX - w / 2, midY - h / 2, midX + w / 2, midY + h / 2];
    const before = out.at(-1);
    // Neighbours on one line: at most a small gap between them.
    if (before !== undefined && last !== null && Math.abs(last.baseline - c.baseline) < 0.5 && Math.max(c.x0 - last.x1, last.x0 - c.x1) < 1 && Math.abs(midY - (last.rect[1] + last.rect[3]) / 2) < h) {
      out[out.length - 1] = [Math.min(before[0], band[0]), Math.min(before[1], band[1]), Math.max(before[2], band[2]), Math.max(before[3], band[3])];
    } else out.push(band);
    last = c;
  }
  return out;
}

const EDGE = 5;

/** The page must look exactly as before everywhere except in the places themselves and right beside them. */
function looksTheSame(before: PagePicture, after: PagePicture, scale: number, places: readonly Rect[]): boolean {
  if (before.width !== after.width || before.height !== after.height) return false;
  const near = places.map((r): Rect => [(r[0] - EDGE) * scale, (r[1] - EDGE) * scale, (r[2] + EDGE) * scale, (r[3] + EDGE) * scale]);
  const changed = before.countDifferent(after, near);
  return changed <= Math.max(120, before.width * before.height * 0.0002);
}

interface PageLook {
  readonly picture: PagePicture;
  readonly scale: number;
  readonly glyphs: readonly Glyph[];
  readonly lines: readonly (readonly PageChar[])[];
}

/** Every letter that is still there stands where it stood, and only letters in the places are gone. */
function lettersInPlace(look: PageLook, after: readonly Glyph[], places: readonly Rect[]): boolean {
  const spot = (g: Glyph): readonly [number, number] => [g.x, g.y];
  const before = finder(look.glyphs, spot);
  const now = finder(after, spot);
  const read = finder(look.lines.flat(), (c) => c.start);
  if (!after.every((g) => BLANK_CODES.has(g.code) || before(g.x, g.y).some((b) => b.code === g.code))) return false;
  return look.glyphs.every((g) => {
    if (BLANK_CODES.has(g.code) || now(g.x, g.y).some((n) => n.code === g.code)) return true;
    const letters = read(g.x, g.y).filter((c) => !c.blank && !c.tiny);
    if (letters.length > 0) return letters.some((c) => places.some((p) => shareInside(coreOf(c.rect), p) > 0.1));
    return places.some((p) => g.x > p[0] - 12 && g.x < p[2] + 12 && g.y > p[1] - 12 && g.y < p[3] + 12);
  });
}

async function lettersSingly(source: Uint8Array, pages: readonly number[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(source.slice(), { updateMetadata: false, throwOnInvalidObject: false });
  for (const index of pages) writeLettersSingly(doc, doc.getPage(index));
  return savePdfClean(doc);
}

export async function removeContent(source: Uint8Array, places: readonly RemovalPlace[], options: RemovalOptions = {}): Promise<ContentRemoval> {
  const mupdf = (await loadMuPdfWasm()) as unknown as MuRemovalRuntime;
  const wanted = new Map<number, RemovalPlace[]>();
  for (const place of places) wanted.set(place.pageIndex, [...(wanted.get(place.pageIndex) ?? []), place]);

  const first = surveyPages(mupdf, source, wanted, options);
  const skip = new Set([...first.unfit, ...(options.leaveOut ?? [])]);
  const answer = (bytes: Uint8Array, donePages: ReadonlySet<number>): ContentRemoval => ({
    bytes, donePages, otherPages: new Set([...wanted.keys()].filter((p) => !donePages.has(p))), removedText: first.removedText, unknownPages: first.unknownPages,
  });

  if (options.onlyRead === true) return answer(source, new Set());

  const doable = [...wanted.keys()].filter((p) => !skip.has(p));
  const prepared = doable.length === 0 ? source : await lettersSingly(source, doable);
  // A page that fails its check is left out, and the others are done again without it.
  for (;;) {
    const pages = new Set([...wanted.keys()].filter((p) => !skip.has(p)));
    if (pages.size === 0) return answer(source, pages);
    let bytes = prepared;
    let todo: ReadonlySet<number> = pages;
    // Letters can turn up in another spot once their invisible copy is gone, so look again.
    for (let pass = 0; pass < 3 && todo.size > 0; pass += 1) {
      const next = applyRemoval(mupdf, bytes, todo, wanted, pass === 0, options);
      bytes = await dropPlainLetters(next, bytes, todo);
      todo = pagesWithLetters(mupdf, bytes, todo, wanted);
    }
    const bad = new Set([...(options.bestEffort === true ? [] : todo), ...pagesNotClean(mupdf, bytes, pages, wanted, first.looks, options.bestEffort === true)]);
    if (bad.size === 0) return answer(bytes, pages);
    for (const page of bad) skip.add(page);
  }
}

/** Opens a page of a file, hands it over with its top left corner, and closes it again. */
function withPage<T>(doc: MuRemovalDocument, index: number, work: (page: MuRemovalPage, box: { readonly x0: number; readonly y0: number; readonly width: number; readonly height: number }) => T): T {
  const page = doc.loadPage(index);
  try {
    const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
    return work(page, { x0, y0, width: x1 - x0, height: y1 - y0 });
  } finally {
    page.destroy();
  }
}

function withDocument<T>(mupdf: MuRemovalRuntime, bytes: Uint8Array, work: (doc: MuRemovalDocument) => T): T {
  const doc = mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf');
  try { return work(doc); } finally { doc.destroy(); }
}

type Wanted = ReadonlyMap<number, readonly RemovalPlace[]>;
const strictOnes = (places: readonly RemovalPlace[]): readonly RemovalPlace[] => places.filter((p) => p.what === 'everything');
const touches = (r: Rect, p: RemovalPlace): boolean => areaOf(intersect(r, p.rect)) > 0.5;

/** What the pages look like before, what the places say, and which pages need another way. */
function surveyPages(mupdf: MuRemovalRuntime, source: Uint8Array, wanted: Wanted, options: RemovalOptions): {
  readonly unfit: ReadonlySet<number>;
  readonly removedText: readonly string[];
  readonly unknownPages: ReadonlySet<number>;
  readonly looks: ReadonlyMap<number, PageLook>;
} {
  const unfit = new Set<number>();
  const removedText: string[] = [];
  const unknownPages = new Set<number>();
  const looks = new Map<number, PageLook>();
  withDocument(mupdf, source, (doc) => {
    const layers = Array.from({ length: doc.countLayers() }, (_, i) => i);
    const hasHiddenLayer = layers.some((i) => !doc.isLayerVisible(i));
    for (const [index, list] of wanted) {
      if (index < 0 || index >= doc.countPages()) { unfit.add(index); continue; }
      withPage(doc, index, (page, { x0, y0, width, height }) => {
        const drawing = readDrawingOrder(mupdf, page, [1, 0, 0, 1, -x0, -y0], [0, 0, width, height]);
        const lines = readLines(page, [x0, y0]);
        for (const place of list) {
          const covered = new Set(lettersIn(lines, place.rect, COVERED).flat());
          // With the spaces between them, so that the words stay apart.
          const text = readingText(lines.map((line) => line.filter((c) => c.blank || covered.has(c))).filter((line) => line.some((c) => !c.blank)), height);
          if (text.length > 0) removedText.push(...text.split('\n'));
          else if (place.what === 'everything') unknownPages.add(index);
        }
        const strict = strictOnes(list);
        const pictureUnder = strict.some((p) => drawing.pictures.some((r) => touches(r, p)));
        const drawingUnder = strict.some((p) => drawing.art.some((r) => touches(r, p) && shareInside(r, p.rect) < 0.999));
        // Marks that someone else made and never applied would be carried out along with ours.
        const otherMarks = page.getAnnotations().some((a) => a.getType() === 'Redact');
        if (options.bestEffort !== true && (pictureUnder || drawingUnder || otherMarks || (strict.length > 0 && hasHiddenLayer))) { unfit.add(index); return; }
        looks.set(index, { ...render(mupdf, page, width, height), glyphs: drawing.glyphs, lines });
      });
    }
  });
  return { unfit, removedText, unknownPages, looks };
}

function applyRemoval(mupdf: MuRemovalRuntime, bytes: Uint8Array, pages: ReadonlySet<number>, wanted: Wanted, paint: boolean, options: RemovalOptions): Uint8Array {
  return withDocument(mupdf, bytes, (doc) => {
    for (const index of pages) {
      withPage(doc, index, (page, { x0, y0, width, height }) => {
        const list = wanted.get(index) ?? [];
        const mark = (rect: Rect): void => { page.createAnnotation('Redact').setRect([rect[0] + x0, rect[1] + y0, rect[2] + x0, rect[3] + y0]); };
        // Letters go one run at a time, through a thin band along their middle: a whole box would also
        // take letters of the next line that it only brushes. What is left then gets a larger piece.
        for (const share of [0.2, 0.6, 0.95]) {
          const lines = readLines(page, [x0, y0]);
          const { glyphs } = readDrawingOrder(mupdf, page, [1, 0, 0, 1, -x0, -y0], [0, 0, width, height]);
          const bands = list.flatMap((p) => [...lettersIn(lines, p.rect, COVERED).flatMap((line) => bandsOf(line, share)), ...marksIn(glyphs, lines, p.rect)]);
          if (bands.length === 0) break;
          bands.forEach(mark);
          page.applyRedactions(false, IMAGES_KEEP, DRAWINGS_KEEP, TEXT_REMOVE);
        }
        if (!paint) return;
        for (const black of [false, true]) {
          const group = strictOnes(list).filter((p) => p.black === black);
          if (group.length === 0) continue;
          for (const { rect } of group) mark(rect);
          page.applyRedactions(black, options.erasePictures === true ? IMAGES_ERASE : IMAGES_KEEP, DRAWINGS_REMOVE_COVERED, TEXT_KEEP);
        }
      });
    }
    const saved = doc.saveToBuffer('garbage=compact,compress');
    try { return saved.asUint8Array().slice(); } finally { saved.destroy(); }
  });
}

function pagesWithLetters(mupdf: MuRemovalRuntime, bytes: Uint8Array, pages: ReadonlySet<number>, wanted: Wanted): ReadonlySet<number> {
  return withDocument(mupdf, bytes, (doc) => new Set([...pages].filter((index) => withPage(doc, index, (page, { x0, y0, width, height }) => {
    const lines = readLines(page, [x0, y0]);
    const { glyphs } = readDrawingOrder(mupdf, page, [1, 0, 0, 1, -x0, -y0], [0, 0, width, height]);
    return (wanted.get(index) ?? []).some((p) => lettersIn(lines, p.rect, COVERED).length > 0 || marksIn(glyphs, lines, p.rect).length > 0);
  }))));
}

async function dropPlainLetters(bytes: Uint8Array, source: Uint8Array, pages: ReadonlySet<number>): Promise<Uint8Array> {
  const after = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const before = await PDFDocument.load(source.slice(), { updateMetadata: false, throwOnInvalidObject: false });
  let removed = 0;
  for (const page of pages) removed += removeOrphanedCopies(after, before, page);
  // Saved without the parts that were replaced: they still hold the old letters.
  return removed === 0 ? bytes : savePdfClean(after);
}

/** Pages that look different outside the places, still hold a drawing there, or did not turn black. */
function pagesNotClean(mupdf: MuRemovalRuntime, bytes: Uint8Array, pages: ReadonlySet<number>, wanted: Wanted, looks: ReadonlyMap<number, PageLook>, onlyLooks: boolean): readonly number[] {
  return withDocument(mupdf, bytes, (doc) => [...pages].filter((index) => withPage(doc, index, (page, { x0, y0, width, height }) => {
    const places = wanted.get(index) ?? [];
    const strict = strictOnes(places);
    const look = looks.get(index);
    if (look === undefined) return true;
    const { art, glyphs } = readDrawingOrder(mupdf, page, [1, 0, 0, 1, -x0, -y0], [0, 0, width, height]);
    if (strict.length > 0 && !onlyLooks && strict.some((p) => art.some((r) => touches(r, p)))) return true;
    if (!lettersInPlace(look, glyphs, places.map((p) => p.rect))) return true;
    const now = render(mupdf, page, width, height);
    if (!looksTheSame(look.picture, now.picture, look.scale, places.map((p) => p.rect))) return true;
    return places.some((p) => p.black && (now.picture.stats(coreOf(p.rect))?.high ?? 0) > 40);
  })));
}

/**
 * For corrections: deletes the old words (and the picture dots) in some places before something new
 * is written there. If that would harm the page or make the file much larger, less is deleted.
 */
export async function deleteBeforeOverwriting(source: Uint8Array, boxes: readonly RedactionBox[]): Promise<{ readonly bytes: Uint8Array; readonly removedText: readonly string[] }> {
  const usable = boxes.filter((b) => b.widthRatio > 0 && b.heightRatio > 0);
  if (usable.length === 0) return { bytes: source, removedText: [] };
  const sizes = await readPageSizes(source);
  const places = usable.map((b) => placeFromBox(b, sizes[b.pageIndex] ?? { width: 1, height: 1 }, { black: false, what: 'everything' }));
  const full = await removeContent(source, places, { bestEffort: true, erasePictures: true });
  if (full.bytes.length <= source.length * 3 + 3_000_000) return full;
  return removeContent(source, places, { bestEffort: true });
}
