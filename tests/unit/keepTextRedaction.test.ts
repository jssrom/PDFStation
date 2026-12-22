import fs from 'node:fs';
import path from 'node:path';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeStripHeaderFooter, redactWithReport } from '@core/engines/campus/reviewPrivacyEngine';
import { executeFixTypo } from '@core/engines/everyday/normalUserToolsEngine';
import { executeRedactBySearch } from '@core/engines/teacher/teacherEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { loadMuPdfWasm } from '@core/engines/wasm/wasmLoader';
import type { DocumentId } from '@core/types';
import type { RedactionBox } from '@core/types.campus';
import { sameWordsTester } from '@core/utils/sameWords';

/** Redaction that deletes only what is covered: the rest of the page stays real text (v5.10). */
const FIXTURES = path.resolve(__dirname, '../fixtures');
const id = 'doc' as DocumentId;
const noop = (): void => { /* progress is not tested here */ };
const toBuffer = (bytes: Uint8Array): ArrayBuffer => { const c = new Uint8Array(bytes.byteLength); c.set(bytes); return c.buffer; };
const load = (name: string): ArrayBuffer => toBuffer(fs.readFileSync(path.join(FIXTURES, name)));

/** Everything written in the file, shown or not, as Latin text and as the numbers of each letter. */
async function inside(buffer: ArrayBuffer): Promise<{ readonly text: string; readonly hex: string }> {
  const doc = await PDFDocument.load(buffer.slice(0), { updateMetadata: false });
  let text = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) { try { text += new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()); } catch { /* a picture */ } }
    if (obj instanceof PDFDict) for (const [, v] of obj.entries()) if (v instanceof PDFString || v instanceof PDFHexString) text += ` ${v.decodeText()}`;
  }
  let shown = '';
  // Letters of one run are written in pieces, with small gaps between them.
  for (const run of text.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9A-Fa-f]+)>\s*Tj/g)) {
    const body = run[1] ?? `<${run[2] ?? ''}>`;
    for (const piece of body.matchAll(/<([0-9A-Fa-f]*)>|\(((?:\\.|[^\\)])*)\)/g)) shown += piece[1] !== undefined ? Buffer.from(piece[1], 'hex').toString('latin1') : (piece[2] ?? '');
    shown += ' ';
  }
  return { text: `${text} ${shown}`, hex: text.toUpperCase().replace(/\s/g, '') };
}

const utf16 = (word: string): string => Array.from(word, (c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase();

async function pageText(buffer: ArrayBuffer, page = 0): Promise<string> {
  const mupdf = (await loadMuPdfWasm()) as unknown as { PDFDocument: { openDocument(b: Uint8Array, m: string): { loadPage(i: number): { toStructuredText(o: string): { asText(): string } } } } };
  return mupdf.PDFDocument.openDocument(new Uint8Array(buffer.slice(0)), 'application/pdf').loadPage(page).toStructuredText('').asText();
}

const search = (file: string, patternsText: string, keepText = true) =>
  executeRedactBySearch({ tool: 'redact-by-search', documentId: id, patternsText, caseSensitive: false, dpi: 150, keepText, outputFileName: 'o.pdf' }, { [id]: load(file) }, noop);
const redact = (source: ArrayBuffer, boxes: readonly RedactionBox[]) =>
  redactWithReport({ tool: 'true-redaction', documentId: id, boxes, dpi: 150, keepText: true, outputFileName: 'o.pdf' }, { [id]: source }, noop);
const box = (xRatio: number, yRatio: number, widthRatio: number, heightRatio: number, pageIndex = 0): RedactionBox => ({ pageIndex, xRatio, yRatio, widthRatio, heightRatio });

describe('the rest of the page stays text', () => {
  it('in an Arabic letter from Chrome, with the invisible copies of the words gone too', async () => {
    const res = await search('arabic/chrome-exam-notice.pdf', 'عمادة\nCOMP3301');
    expect(res.redactionPages).toEqual({ picturePages: [], textPages: [1], removedBookmarks: 0 });
    expect(res.redactionReport.pixelCoverageVerified).toBe(true);
    const out = res.artifacts[0]?.buffer ?? new ArrayBuffer(0);
    const text = await pageText(out);
    expect(text).toContain('COMP2101');
    expect(text).not.toContain('COMP3301');
    expect((await inside(out)).hex).toContain('ACTUALTEXT'); // the other words keep theirs
    const again = await executeRedactBySearch({ tool: 'redact-by-search', documentId: id, patternsText: 'عمادة', caseSensitive: false, dpi: 150, keepText: true, outputFileName: 'o.pdf' }, { [id]: out.slice(0) }, noop).then(() => 'found', () => 'nothing left');
    expect(again).toBe('nothing left');
  });

  it('in a LibreOffice report of three pages, and the file stays small', async () => {
    const source = load('arabic/libreoffice-report-3-pages.pdf');
    const res = await search('arabic/libreoffice-report-3-pages.pdf', 'Moodle');
    expect(res.redactionPages.picturePages).toEqual([]);
    const out = res.artifacts[0]?.buffer ?? new ArrayBuffer(0);
    expect(out.byteLength).toBeLessThan(source.byteLength * 1.2);
    for (const p of [0, 1, 2]) expect((await pageText(out, p)).includes('Moodle')).toBe(false);
    expect((await inside(out)).hex).not.toContain(utf16('Moodle'));
  });

  it('and pictures are still there for people who prefer them', async () => {
    const res = await search('arabic/chrome-exam-notice.pdf', 'COMP3301', false);
    expect(res.redactionPages.picturePages).toEqual([1]);
    expect((await pageText(res.artifacts[0]?.buffer ?? new ArrayBuffer(0))).trim()).toBe('');
  });
});

async function contract(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i += 1) {
    const page = doc.addPage([400, 300]);
    page.drawText(`Page ${String(i + 1)} about Salim Example and others`, { x: 40, y: 200, size: 12, font });
    page.drawText('The line right below it stays whole.', { x: 40, y: 187, size: 12, font });
  }
  return doc;
}
const NAME_BOX = box(0.28, 0.285, 0.22, 0.058); // over "Salim Example", brushing the line below

describe('what is covered really goes', () => {
  it('but not the letters of the next line that a box only brushes', async () => {
    const res = await redact(toBuffer(await (await contract()).save()), [NAME_BOX]);
    expect(res.pages.textPages).toEqual([1]);
    const text = await pageText(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    expect(text).not.toMatch(/Salim|Example/);
    expect(text).toContain('The line right below it stays whole.');
    expect(await pageText(res.artifacts[0]?.buffer ?? new ArrayBuffer(0), 1)).toContain('Salim Example');
  });

  it('a page with a drawing that runs under the box becomes a picture', async () => {
    const doc = await contract();
    doc.getPage(0).drawSvgPath('M 0 0 C 40 -40 80 40 160 0 S 240 -20 300 10', { x: 60, y: 200, borderColor: rgb(0, 0, 0.6), borderWidth: 2 });
    const res = await redact(toBuffer(await doc.save()), [NAME_BOX]);
    expect(res.pages.picturePages).toEqual([1]);
  });

  it('a scan becomes a picture', async () => {
    const res = await redact(load('redaction/clean-searchable-scan.pdf'), [box(0.18, 0.32, 0.4, 0.06)]);
    expect(res.pages).toEqual({ picturePages: [1], textPages: [], removedBookmarks: 0 });
  });

  it('a form box and a comment under a box go with it', async () => {
    const doc = await contract();
    const field = doc.getForm().createTextField('client');
    field.setText('Salim Example 99887766');
    field.addToPage(doc.getPage(0), { x: 110, y: 190, width: 90, height: 20 });
    const res = await redact(toBuffer(await doc.save()), [NAME_BOX]);
    expect((await inside(res.artifacts[0]?.buffer ?? new ArrayBuffer(0))).text).not.toContain('99887766');
  });
});

interface Placed { readonly c: string; readonly x: number; readonly y: number }
/** Every letter of the first page with the place where it stands. */
async function placed(buffer: ArrayBuffer): Promise<readonly Placed[]> {
  const mupdf = (await loadMuPdfWasm()) as unknown as { PDFDocument: { openDocument(b: Uint8Array, m: string): { loadPage(i: number): { toStructuredText(o: string): { walk(w: { onChar(c: string, at: readonly number[]): void }): void } } } } };
  const out: Placed[] = [];
  mupdf.PDFDocument.openDocument(new Uint8Array(buffer.slice(0)), 'application/pdf').loadPage(0).toStructuredText('preserve-whitespace,inhibit-spaces').walk({
    onChar: (c, [x = 0, y = 0]) => { if (c.trim().length > 0) out.push({ c, x, y }); },
  });
  return out;
}

/** A page whose drawing program is given as it is, with Helvetica as /F. */
async function pageThatDraws(program: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.node.setFontDictionary(PDFName.of('F'), font.ref);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(program)));
  return toBuffer(await doc.save({ useObjectStreams: false }));
}

describe('letters behind the removed ones do not move', () => {
  // MuPDF 1.28 alone moves them to the left by the width of the first removed letter.
  it.each([
    ['one string', '(Dear Salim Example, your results) Tj'],
    ['pieces with gaps', '[(Dear Sal)-20(im Exa)15(mple, your)-300( results)] TJ'],
    ['a next-line operator', "14 TL 0 14 Td (Dear Salim Example, your results) '"],
    ['spacing given with the text', '14 TL 0 14 Td 3 1 (Dear Salim Example, your results) "'],
    ['spaced letters', '1.5 Tc 4 Tw (Dear Salim Example, your results) Tj'],
    ['brackets and escapes', '(Dear \\(Salim\\) Ex\\141mple, your results) Tj'],
  ])('written as %s', async (_how, text) => {
    const source = await pageThatDraws(`BT /F 12 Tf 40 200 Td ${text} ET`);
    const before = await placed(source);
    const first = before.findIndex((p) => p.c === 'S');
    const last = before.findIndex((p) => p.c === 'e' && p.x > (before[first]?.x ?? 0) + 40 && before[before.indexOf(p) + 1]?.c === ',');
    const from = before[first]?.x ?? 0;
    const to = before[last + 1]?.x ?? 0;
    expect(to - from).toBeGreaterThan(60);
    const res = await redact(source, [box((from + 0.5) / 400, 88 / 300, (to - from - 1) / 400, 14 / 300)]);
    expect(res.pages.textPages).toEqual([1]);
    const after = await placed(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    const expected = before.filter((_, i) => i < first || i > last);
    expect(after.map((p) => p.c).join('')).toBe(expected.map((p) => p.c).join(''));
    after.forEach((p, i) => {
      expect(Math.abs(p.x - (expected[i]?.x ?? 0))).toBeLessThan(0.1);
      expect(Math.abs(p.y - (expected[i]?.y ?? 0))).toBeLessThan(0.1);
    });
  });

  it('a page where MuPDF would move them becomes a picture', async () => {
    // Stretched text has a second mistake in MuPDF 1.28, which cannot be avoided from here.
    const source = await pageThatDraws('BT /F 12 Tf 120 Tz 40 200 Td [(Dear Sa)-90(lim)-90( Example, y)-90(our results)] TJ ET');
    const res = await redact(source, [box(70 / 400, 88 / 300, 100 / 400, 14 / 300)]);
    expect(res.pages.picturePages).toEqual([1]);
  });

  it('in every line of a real Arabic page', async () => {
    const source = load('arabic/chrome-exam-notice.pdf');
    const before = await placed(source);
    const doc = await PDFDocument.load(source.slice(0));
    const { width, height } = doc.getPage(0).getSize();
    const middle = before[Math.floor(before.length / 2)] ?? { c: '', x: 0, y: 0 };
    const place = { x0: middle.x - 30, x1: middle.x + 30, y0: middle.y - 9, y1: middle.y + 2 };
    const res = await redact(source, [box(place.x0 / width, place.y0 / height, 60 / width, 11 / height)]);
    expect(res.pages.textPages).toEqual([1]);
    const after = await placed(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    const outside = (p: Placed): boolean => p.y < place.y0 - 2 || p.y > place.y1 + 12 || p.x < place.x0 - 14 || p.x > place.x1 + 4;
    const near = (p: Placed, all: readonly Placed[]): boolean => all.some((q) => Math.abs(p.x - q.x) < 0.2 && Math.abs(p.y - q.y) < 0.2);
    expect(before.filter(outside).filter((p) => !near(p, after))).toEqual([]);
    expect(after.filter((p) => !near(p, before))).toEqual([]);
  });
});

it('vowel marks go with the letter they stand on', async () => {
  const source = load('arabic/libreoffice-fully-vowelled.pdf');
  const before = await placed(source);
  const doc = await PDFDocument.load(source.slice(0));
  const { width, height } = doc.getPage(0).getSize();
  const line = before.filter((p) => Math.abs(p.y - (before[40]?.y ?? 0)) < 6);
  const xs = line.map((p) => p.x);
  const y = before[40]?.y ?? 0;
  const res = await redact(source, [box((Math.min(...xs) - 3) / width, (y - 16) / height, (Math.max(...xs) - Math.min(...xs) + 24) / width, 24 / height)]);
  if (res.pages.textPages.length === 0) return; // a picture is safe too
  const after = await placed(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
  expect(after.filter((p) => Math.abs(p.y - y) < 6)).toEqual([]);
});

describe('bookmarks', () => {
  it('stay, except those that repeat what was removed', async () => {
    const doc = await contract();
    attachRootOutlines(doc, [
      { title: 'Introduction', targetPageIndex: 0 },
      { title: 'Payments to Salim', targetPageIndex: 0, children: [{ title: 'Dates', targetPageIndex: 1 }] },
    ]);
    const res = await redact(toBuffer(await doc.save()), [NAME_BOX]);
    const kept = extractRootOutlines(await PDFDocument.load(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(kept.map((b) => [b.title, b.targetPageIndex])).toEqual([['Introduction', 0], ['Dates', 1]]);
    expect(res.pages.removedBookmarks).toBe(1);
  });

  it('to a scanned page go when the words under the box are unknown', async () => {
    const doc = await PDFDocument.load(load('redaction/leak-box-on-scan.pdf'));
    doc.addPage([420, 300]);
    attachRootOutlines(doc, [{ title: 'Contract of S. E.', targetPageIndex: 0 }, { title: 'Annex', targetPageIndex: 1 }]);
    const res = await redact(toBuffer(await doc.save()), [box(0.18, 0.32, 0.4, 0.06)]);
    const kept = extractRootOutlines(await PDFDocument.load(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(kept.map((b) => b.title)).toEqual(['Annex']);
  });

  it('are compared the way people read them', () => {
    const mentions = sameWordsTester(['سالم بن أحمد', 'Total paid on Monday to the office in Muscat', '٩١٢٣٤٥٦٧']);
    expect(mentions('عقد سَالِم')).toBe(true);
    expect(mentions('Phone 91234567')).toBe(true);
    expect(mentions('Paid on Monday')).toBe(true);
    expect(mentions('Office hours')).toBe(false);
    expect(mentions('مقدمة')).toBe(false);
  });
});

describe('correcting and trimming', () => {
  it('Fix a Typo deletes the old word from the file', async () => {
    const out = (await executeFixTypo(
      { tool: 'fix-typo', documentId: id, patches: [{ pageNumber: 1, ...NAME_BOX, replacementText: 'Huda', fontSize: 12, fontFamily: 'sans' }], outputFileName: 'o.pdf' } as unknown as Parameters<typeof executeFixTypo>[0],
      { [id]: toBuffer(await (await contract()).save()) }, noop,
    ))[0]?.buffer ?? new ArrayBuffer(0);
    const text = await pageText(out);
    expect(text).toContain('Huda');
    expect(text).not.toMatch(/Salim|Example/);
    expect(text).toContain('The line right below it stays whole.');
  });

  it.each([true, false])('Trim Header & Footer deletes the text in the margins (white bar: %s)', async (white) => {
    const doc = await contract();
    doc.getPage(0).drawText('CONFIDENTIAL student 20231234', { x: 40, y: 282, size: 10 });
    const out = (await executeStripHeaderFooter(
      { tool: 'strip-header-footer', documentId: id, topMm: 10, bottomMm: 0, leftMm: 0, rightMm: 0, whiteoutInsteadOfCrop: white, outputFileName: 'o.pdf' },
      { [id]: toBuffer(await doc.save()) }, noop,
    ))[0]?.buffer ?? new ArrayBuffer(0);
    const all = await inside(out);
    expect(all.text).not.toContain('20231234');
    expect(await pageText(out)).toContain('Page 1 about Salim Example');
  });
});
