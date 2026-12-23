import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { PDFDocument, PDFHexString, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeMarkPdf } from '@core/engines/everyday/pageMarksEngine';
import { asDocumentId } from '@core/types';
import type { MarkPdfOperation, PageMark, PageWorkResult } from '@core/types.pageWork';
import { selectText } from '@core/utils/pageSelection';

const id = asDocumentId('d');
const quiet = (): void => { /* no progress shown */ };
const op = (more: Partial<MarkPdfOperation>): MarkPdfOperation => ({ tool: 'mark-pdf', documentId: id, mode: 'make', pageIndex: 0, marks: [], removeRefs: [], author: '', outputFileName: 'x.pdf', ...more });
const mark = (more: Partial<PageMark>): PageMark => ({ id: 'a', pageIndex: 0, kind: 'highlight', color: '#ffe066', boxes: [], comment: '', ...more });
const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

async function read(buffer: ArrayBuffer, pageIndex = 0): Promise<PageWorkResult> {
  return (await executeMarkPdf(op({ mode: 'read', pageIndex }), { [id]: buffer.slice(0) }, quiet)).pageWork ?? {};
}
async function make(buffer: ArrayBuffer, more: Partial<MarkPdfOperation>): Promise<ArrayBuffer> {
  const file = (await executeMarkPdf(op(more), { [id]: buffer.slice(0) }, quiet)).artifacts[0];
  if (file === undefined) throw new Error('no file');
  return file.buffer;
}
function annotationsOf(buffer: ArrayBuffer): readonly mupdf.PDFAnnotation[] {
  const page = mupdf.PDFDocument.openDocument(buffer.slice(0), 'application/pdf').loadPage(0) as unknown as mupdf.PDFPage;
  return page.getAnnotations();
}

async function page(turn: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([400, 600]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  sheet.setCropBox(20, 30, 360, 540);
  // Written so that it reads upright after the page is turned.
  const at = { 0: [60, 500], 90: [80, 60], 180: [340, 100], 270: [320, 540] }[turn] ?? [60, 500];
  sheet.drawText('Alpha beta gamma', { x: at[0] ?? 0, y: at[1] ?? 0, size: 14, font, rotate: degrees(turn) });
  sheet.setRotation(degrees(turn));
  return bufferOf(await doc.save());
}

describe('highlights and comments', () => {
  it.each([0, 90, 180, 270])('puts a highlight on the word on a page turned by %i degrees', async (turn) => {
    const source = await page(turn);
    const line = (await read(source)).lines?.[0];
    expect(line?.words.map((w) => w.text)).toEqual(['Alpha', 'beta', 'gamma']);
    const beta = line?.words[1];
    if (line === undefined || beta === undefined) return;
    const picked = selectText([line], [beta.x + beta.w / 2, beta.y + beta.h / 2], [beta.x + beta.w / 2, beta.y + beta.h / 2]);
    const made = await make(source, { marks: [mark({ boxes: picked.boxes, comment: 'Why?' })], author: 'Salim' });

    const [annotation, ...others] = annotationsOf(made);
    expect(others).toHaveLength(0);
    expect(annotation?.getType()).toBe('Highlight');
    expect(annotation?.getContents()).toBe('Why?');
    expect(annotation?.getAuthor()).toBe('Salim');
    // Only "beta" turns yellow: the same places, seen in the finished picture.
    const doc = mupdf.PDFDocument.openDocument(made.slice(0), 'application/pdf');
    const picture = doc.loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
    const [w, h] = [picture.getWidth(), picture.getHeight()];
    const colourAt = (x: number, y: number): number[] => [...picture.getPixels().slice((Math.round(y * h) * picture.getStride()) + Math.round(x * w) * 3, (Math.round(y * h) * picture.getStride()) + Math.round(x * w) * 3 + 3)];
    const above = beta.y + beta.h * 0.12;
    expect(colourAt(beta.x + beta.w / 2, above)[2]).toBeLessThan(180);
    for (const word of [line.words[0], line.words[2]]) expect(colourAt((word?.x ?? 0) + (word?.w ?? 0) / 2, above)).toEqual([255, 255, 255]);
  });

  it('writes Arabic comments, and notes that can be read in other programs', async () => {
    const made = await make(await page(0), { marks: [mark({ kind: 'note', boxes: [{ x: 0.99, y: 0.5, w: 0, h: 0 }], comment: 'راجع هذه الفقرة' }), mark({ id: 'b', kind: 'strikeout', boxes: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }] })] });
    const found = annotationsOf(made);
    expect(found.map((a) => a.getType())).toEqual(['Text', 'StrikeOut']);
    expect(found[0]?.getContents()).toBe('راجع هذه الفقرة');
    // A note at the edge still lies on the page.
    expect(found[0]?.getRect()[2]).toBeLessThanOrEqual(362);
  });

  it('lists the comments of a file and removes one with its answers', async () => {
    const doc = await PDFDocument.load(await make(await page(0), { marks: [mark({ boxes: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }], comment: 'First' }), mark({ id: 'b', kind: 'note', boxes: [{ x: 0.5, y: 0.5, w: 0, h: 0 }], comment: 'Second' })] }));
    const sheet = doc.getPage(0);
    const first = sheet.node.Annots()?.get(0);
    if (first === undefined) throw new Error('no annotation');
    const reply = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 10, 10], IRT: first, Contents: PDFHexString.fromText('An answer') }));
    sheet.node.addAnnot(reply);
    sheet.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 10, 10], IRT: reply, Contents: PDFHexString.fromText('An answer to the answer') })));
    const source = bufferOf(await doc.save());

    const { existing } = await read(source);
    expect(existing?.map((m) => [m.kind, m.text])).toEqual([['highlight', 'First'], ['note', 'Second']]);
    const cleaned = await make(source, { removeRefs: [existing?.[0]?.ref ?? ''] });
    expect(annotationsOf(cleaned).map((a) => a.getContents())).toEqual(['Second']);
    // Gone from the file, not only from the page.
    const left = await PDFDocument.load(cleaned);
    const texts = left.context.enumerateIndirectObjects().map(([, o]) => o.toString()).join('');
    expect(texts).not.toContain(PDFHexString.fromText('An answer').toString().slice(1, -1));
    expect(left.getPage(0).node.Annots()?.size()).toBe(1);
    expect(left.catalog.has(PDFName.of('Pages'))).toBe(true);
  });

  it('keeps Arabic words whole and in reading order', async () => {
    const file = readFileSync('tests/fixtures/forms/leave-request-ar.pdf');
    const { lines } = await read(bufferOf(file));
    expect(lines?.[0]).toMatchObject({ rtl: true });
    expect(lines?.map((l) => l.words.map((w) => w.text).join(' '))).toEqual(expect.arrayContaining(['استمارة طلب إجازة', 'رقم الهاتف', 'ملاحظات']));
  });
});
