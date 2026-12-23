import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeFixScan, type PageReader, type ReadPage } from '@core/engines/campus/fixScanEngine';
import { findInk, findTilt, hasColour, inkShare, shrinkToGray, straighten, turnQuarters, whitenPaper, type Picture } from '@core/engines/campus/scanPicture';
import { asDocumentId } from '@core/types';
import type { FixScanOperation } from '@core/types.pageWork';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const id = asDocumentId('d');
const quiet = (): void => { /* no progress shown */ };
const DPI = 110;

function pictureOf(bytes: ArrayBuffer | Uint8Array, page = 0): Picture {
  const pixmap = mupdf.Document.openDocument(bytes.slice(0), 'application/pdf').loadPage(page).toPixmap(mupdf.Matrix.scale(DPI / 72, DPI / 72), mupdf.ColorSpace.DeviceRGB, false, true);
  return { width: pixmap.getWidth(), height: pixmap.getHeight(), rgb: pixmap.getPixels().slice() };
}
function jpegOf(p: Picture): Uint8Array {
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, p.width, p.height], false);
  (pixmap.getPixels()).set(p.rgb);
  return pixmap.asJPEG(80, false).slice();
}
/** Yellowish paper that gets darker towards one corner, as in a photograph taken by hand. */
function inShadow(p: Picture): Picture {
  const rgb = p.rgb.slice();
  for (let y = 0; y < p.height; y += 1) {
    for (let x = 0; x < p.width; x += 1) {
      const light = 0.96 - 0.42 * ((x / p.width + y / p.height) / 2) ** 1.5;
      const i = (y * p.width + x) * 3;
      rgb[i] = (rgb[i] ?? 0) * light; rgb[i + 1] = (rgb[i + 1] ?? 0) * light * 0.98; rgb[i + 2] = (rgb[i + 2] ?? 0) * light * 0.92;
    }
  }
  return { ...p, rgb };
}
const page = pictureOf(readFileSync('tests/fixtures/forms/leave-request-en.pdf'));
const arabic = pictureOf(readFileSync('tests/fixtures/arabic/chrome-two-columns.pdf'));
const tiltOf = (p: Picture) => { const g = shrinkToGray(p, 1000); return findTilt(findInk(g), g.width, g.height); };

describe('the picture of a scan', () => {
  it.each([-7, -2.2, 0, 0.6, 3.4])('knows a tilt of %f degrees, in shadow too, and takes it back', (degrees) => {
    for (const source of [page, arabic]) {
      const crooked = inShadow(straighten(source, -degrees));
      expect(Math.abs(tiltOf(crooked).degrees - degrees)).toBeLessThanOrEqual(0.2);
      expect(tiltOf(crooked).sideways).toBe(false);
      expect(Math.abs(tiltOf(straighten(whitenPaper(crooked), tiltOf(crooked).degrees)).degrees)).toBeLessThanOrEqual(0.2);
    }
  });

  it('knows a page that lies on its side', () => {
    for (const quarters of [1, 3]) expect(tiltOf(inShadow(turnQuarters(arabic, quarters)))).toMatchObject({ sideways: true });
    // Compared as a whole: millions of single numbers take a test runner a long time.
    expect(Buffer.from(turnQuarters(turnQuarters(arabic, 1), 3).rgb).equals(Buffer.from(arabic.rgb))).toBe(true);
  });

  it('makes the paper white and keeps the letters dark', () => {
    const clean = whitenPaper(inShadow(page));
    const gray = shrinkToGray(clean, 5000).gray;
    const before = shrinkToGray(page, 5000).gray;
    const paper = before.reduce((n, v, i) => (v === 255 && (gray[i] ?? 0) < 250 ? n + 1 : n), 0);
    const letters = before.reduce((n, v, i) => (v < 40 && (gray[i] ?? 0) > 110 ? n + 1 : n), 0);
    expect(paper / before.length).toBeLessThan(0.012);
    expect(letters).toBeLessThan(20);
  });

  it('tells an empty sheet in shadow from one with a few words, and black from coloured', () => {
    const share = (p: Picture): number => { const g = shrinkToGray(p, 1000); return inkShare(findInk(g), g.width, g.height); };
    const empty: Picture = { ...page, rgb: new Uint8ClampedArray(page.rgb.length).fill(255) };
    expect(share(inShadow(empty))).toBeLessThan(0.0001);
    expect(share(inShadow(page))).toBeGreaterThan(0.002);
    expect(hasColour(whitenPaper(inShadow(page)))).toBe(false);
    const stamp: Picture = { ...page, rgb: page.rgb.slice() };
    for (let y = 300; y < 340; y += 1) for (let x = 200; x < 260; x += 1) stamp.rgb.set([40, 60, 200], (y * page.width + x) * 3);
    expect(hasColour(whitenPaper(inShadow(stamp)))).toBe(true);
  });
});

describe('fixing a scan in one tap', () => {
  beforeAll(() => {
    const font = readFileSync('public/fonts/DejaVuSans-ArabicLatin.ttf');
    setBundledArabicFontBytesForTesting(font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength));
  });
  const op = (more: Partial<FixScanOperation> = {}): FixScanOperation => ({ tool: 'fix-scan', documentId: id, readText: true, allowDownload: false, whitePaper: true, dropBlankPages: true, outputFileName: 'fixed.pdf', ...more });

  /** Reads well only when the title of the page is at the top. */
  const reader = (seen: number[]): (() => Promise<PageReader>) => () => Promise.resolve({
    read: (png): Promise<ReadPage> => {
      const pixmap = new mupdf.Image(png).toPixmap();
      const [w, h, stride, n] = [pixmap.getWidth(), pixmap.getHeight(), pixmap.getStride(), pixmap.getNumberOfComponents()];
      const px = pixmap.getPixels();
      const ink = (from: number, to: number): number => { let sum = 0; for (let y = Math.round(h * from); y < h * to; y += 1) for (let x = 0; x < w; x += 1) if ((px[y * stride + x * n] ?? 255) < 120) sum += 1; return sum; };
      const upright = ink(0, 0.4) > ink(0.6, 1);
      seen.push(upright ? 90 : 20);
      return Promise.resolve({ text: 'تقرير Report', confidence: upright ? 90 : 20, lines: [{ text: 'تقرير Report', bbox: { x0: w * 0.1, y0: h * 0.05, x1: w * 0.6, y1: h * 0.08 } }] });
    },
    close: () => Promise.resolve(),
  });

  async function scan(pictures: readonly Picture[]): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    for (const p of pictures) {
      const size: [number, number] = [(p.width * 72) / DPI, (p.height * 72) / DPI];
      doc.addPage(size).drawImage(await doc.embedJpg(jpegOf(p)), { x: 0, y: 0, width: size[0], height: size[1] });
    }
    const real = doc.addPage([400, 500]);
    real.drawText('This page was never a scan.', { x: 40, y: 400, size: 14, font: await doc.embedFont(StandardFonts.Helvetica) });
    return (await doc.save()).slice().buffer;
  }

  it('straightens, turns, drops the empty page, adds the words and leaves real text alone', async () => {
    const empty: Picture = { ...page, rgb: new Uint8ClampedArray(page.rgb.length).fill(255) };
    const source = await scan([inShadow(straighten(page, -3)), inShadow(empty), inShadow(turnQuarters(page, 2)), inShadow(turnQuarters(page, 1)), inShadow(turnQuarters(page, 3))]);
    const seen: number[] = [];
    const res = await executeFixScan(op(), { [id]: source }, quiet, reader(seen));
    expect(res.removedPages).toEqual([2]);
    expect(res.pageWork.scan).toEqual({ straightened: [1], turned: [3, 4, 5], untouched: [6] });

    const made = mupdf.Document.openDocument(res.artifacts[0]?.buffer ?? new ArrayBuffer(0), 'application/pdf');
    expect(made.countPages()).toBe(5);
    for (let i = 0; i < 4; i += 1) {
      const [, , w, h] = made.loadPage(i).getBounds();
      expect(h).toBeGreaterThan(w);
      expect(made.loadPage(i).toStructuredText('preserve-whitespace').asText()).toContain('Report');
    }
    expect(made.loadPage(4).toStructuredText('preserve-whitespace').asText()).toContain('This page was never a scan.');
  }, 60_000);

  it('without reading, it does not guess which way is up, and keeps the words a scan already has', async () => {
    const seen: number[] = [];
    const first = await executeFixScan(op(), { [id]: await scan([inShadow(straighten(page, -3))]) }, quiet, reader(seen));
    const searchable = first.artifacts[0]?.buffer ?? new ArrayBuffer(0);
    // Read once: 11 letters are too few to count as a text layer, so give it more.
    const doc = await PDFDocument.load(searchable.slice(0));
    doc.getPage(0).drawText('These words can be searched already', { x: 40, y: 40, size: 8, opacity: 0.001, font: await doc.embedFont(StandardFonts.Helvetica) });
    const again = await executeFixScan(op({ readText: false }), { [id]: (await doc.save()).slice().buffer }, quiet, reader(seen));
    expect(again.pageWork.scan.untouched).toEqual([1, 2]);

    const side = await executeFixScan(op({ readText: false }), { [id]: await scan([turnQuarters(page, 1)]) }, quiet, reader(seen));
    expect(side.pageWork.scan).toEqual({ straightened: [], turned: [], untouched: [2] });
    expect(seen).toHaveLength(1);
  }, 60_000);
});
