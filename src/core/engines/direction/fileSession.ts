import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, type PDFPage, type PDFRef } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { PagePicture, type Rect } from '../../inspection/pageCoverScan';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { plainLetters } from './arabicForms';
import { expectedLetters, type ChangePlan } from './changeWords';
import { pictureAfter, placeAfter, readProgram } from './moveInFile';
import type { PagePlan } from './pageDirection';
import type { BracketMemory, MuDirectionDocument, MuDirectionPage, MuDirectionRuntime, PageLetters } from './pageLetters';
import type { PageLook } from './pageLook';

/** What every change of the words of a page needs: the open file, places on its pages, and a look at the result. */

const N = (name: string): PDFName => PDFName.of(name);
const PREVIEW_WIDTH = 1100;

export interface Session {
  readonly mupdf: MuDirectionRuntime;
  readonly doc: MuDirectionDocument;
  readonly brackets: BracketMemory;
}

export async function openSession(bytes: Uint8Array): Promise<Session> {
  const mupdf = (await loadMuPdfWasm()) as unknown as MuDirectionRuntime;
  const doc = mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf');
  if (doc.countPages() === 0) {
    doc.destroy();
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'No readable pages were found. The file is damaged or was not fully downloaded.');
  }
  return { mupdf, doc, brackets: new Map() };
}

export function withPage<T>({ doc }: Session, index: number, work: (page: MuDirectionPage) => T): T {
  const page = doc.loadPage(index);
  try { return work(page); } finally { page.destroy(); }
}


export const loadPdf = (bytes: Uint8Array): Promise<PDFDocument> => PDFDocument.load(bytes.slice(), { updateMetadata: false });

/** How often a reused part of the file is drawn. Counted once, and only if it matters. */
export class UseCount {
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

/** Turns places in the file into places on the page as people see it, and back. */
export class PagePlaces {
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
export function moveAreas(page: PDFPage, places: PagePlaces, plan: Pick<PagePlan, 'areas'>): void {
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

/** Every letter that stayed is where it should be, and every new sign too. */
export function isAsWritten(look: PageLook, after: PageLetters, plan: ChangePlan): boolean {
  const expected = expectedLetters(look, plan);
  return expected.length === after.letters.length && look.page.pictures.length === after.pictures.length && look.page.shapes.length === after.shapes.length && expected.every((e, i) => {
    const now = after.letters[i];
    return now !== undefined && (now.char === e.char || (e.plain !== null && plainLetters(now.text) === e.plain)) && Math.abs(now.x - e.x) < 0.3 && Math.abs(now.y - e.y) < 0.15 && Math.abs(now.size - e.size) < 0.05;
  });
}

/** Everything beside the moved words looks as before, and the words can be seen where they stand now. */
export function looksRight(before: PagePicture, after: PagePicture, scale: number, plan: Pick<PagePlan, 'areas' | 'shapes' | 'drawings' | 'mirrored' | 'pictures' | 'shadows'>, pictures: PageLetters['pictures']): boolean {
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

export function lookOf(session: Session, pageIndex: number, scale: number): PagePicture {
  return withPage(session, pageIndex, (page) => {
    const picture = page.toPixmap(session.mupdf.Matrix.scale(scale, scale), session.mupdf.ColorSpace.DeviceRGB, false, false);
    try { return new PagePicture(picture, scale); } finally { picture.destroy(); }
  });
}

export function pictureOf(session: Session, pageIndex: number): Uint8Array {
  return withPage(session, pageIndex, (page) => {
    const [x0 = 0, , x1 = 1] = page.getBounds();
    const scale = Math.min(3, PREVIEW_WIDTH / Math.max(1, x1 - x0));
    const picture = page.toPixmap(session.mupdf.Matrix.scale(scale, scale), session.mupdf.ColorSpace.DeviceRGB, false, true);
    try { return picture.asPNG().slice(); } finally { picture.destroy(); }
  });
}

