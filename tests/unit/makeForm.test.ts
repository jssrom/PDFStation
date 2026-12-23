import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { PDFDocument, PDFDropdown, PDFTextField, StandardFonts, TextAlignment, degrees, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeMakeForm } from '@core/engines/everyday/makeFormEngine';
import { asDocumentId } from '@core/types';
import type { FormFieldPlan } from '@core/types.pageWork';

const id = asDocumentId('d');
const quiet = (): void => { /* no progress shown */ };
const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

async function find(buffer: ArrayBuffer): Promise<readonly FormFieldPlan[]> {
  const res = await executeMakeForm({ tool: 'make-form', documentId: id, mode: 'read', fields: [], outputFileName: '' }, { [id]: buffer.slice(0) }, quiet);
  return res.pageWork?.fields ?? [];
}
async function make(buffer: ArrayBuffer, fields: readonly FormFieldPlan[]): Promise<ArrayBuffer> {
  const res = await executeMakeForm({ tool: 'make-form', documentId: id, mode: 'make', fields, outputFileName: 'x.pdf' }, { [id]: buffer.slice(0) }, quiet);
  const file = res.artifacts[0];
  if (file === undefined) throw new Error('no file');
  return file.buffer;
}
const names = (fields: readonly FormFieldPlan[]): readonly (readonly [string, string])[] => fields.map((f) => [f.kind, f.label] as const);

describe('finding the empty places of a form', () => {
  it('finds lines, dots, boxes, squares and table cells in English, and leaves the rest alone', async () => {
    const fields = await find(bufferOf(readFileSync('tests/fixtures/forms/leave-request-en.pdf')));
    expect(names(fields)).toEqual([
      ['text', 'Employee name'], ['date', 'Date'], ['text', 'Department'], ['long-text', 'Reason for leave'],
      ['checkbox', 'Annual'], ['checkbox', 'Sick leave'], ['checkbox', 'Unpaid'],
      ['text', 'Maths – Mark'], ['text', 'Maths – Notes'], ['text', 'Physics – Notes'], ['text', 'Phone'],
      // Not here: the signature line, the contents line with its page number, the underlined words, the line under the title.
    ]);
  });

  it('does the same in Arabic, from right to left', async () => {
    const fields = await find(bufferOf(readFileSync('tests/fixtures/forms/leave-request-ar.pdf')));
    expect(names(fields)).toEqual([
      ['text', 'اسم الموظف'], ['date', 'التاريخ'], ['text', 'القسم'], ['checkbox', 'سنوية'], ['checkbox', 'مرضية'],
      ['text', 'الاسم الكامل'], ['text', 'رقم الهاتف'], ['long-text', 'ملاحظات'], ['text', 'العنوان'],
    ]);
    expect(fields.every((f) => f.rtl)).toBe(true);
  });

  it('does not mistake graph paper, a plain letter or a table that is full for a form', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const paper = doc.addPage([400, 400]);
    for (let i = 20; i <= 380; i += 20) {
      paper.drawLine({ start: { x: 20, y: i }, end: { x: 380, y: i }, thickness: 0.5 });
      paper.drawLine({ start: { x: i, y: 20 }, end: { x: i, y: 380 }, thickness: 0.5 });
    }
    const letter = doc.addPage([400, 400]);
    letter.drawText('Dear Sir... I hope you are well.', { x: 40, y: 340, size: 12, font });
    letter.drawLine({ start: { x: 40, y: 300 }, end: { x: 360, y: 300 }, thickness: 1 });
    letter.drawText('The next part.', { x: 40, y: 280, size: 12, font });
    const table = doc.addPage([400, 400]);
    for (const y of [300, 330, 360]) table.drawLine({ start: { x: 40, y }, end: { x: 360, y }, thickness: 1 });
    for (const x of [40, 200, 360]) table.drawLine({ start: { x, y: 300 }, end: { x, y: 360 }, thickness: 1 });
    [['City', 340, 50], ['Country', 340, 210], ['Muscat', 310, 50], ['Oman', 310, 210]].forEach(([t, y, x]) => { table.drawText(String(t), { x: Number(x), y: Number(y), size: 12, font }); });
    expect(await find(bufferOf(await doc.save()))).toEqual([]);
  });
});

describe('making the form', () => {
  it('gives every field its name and kind, and the page looks as before', async () => {
    const source = bufferOf(readFileSync('tests/fixtures/forms/leave-request-ar.pdf'));
    const fields = await find(source);
    const made = await make(source, fields.map((f) => (f.label === 'القسم' ? { ...f, kind: 'choice' as const, options: ['المبيعات', 'الحسابات', ' '], required: true } : f)));
    const form = (await PDFDocument.load(made)).getForm();
    expect(form.getFields().map((f) => f.getName())).toEqual(fields.map((f) => f.label));
    const [name, department] = [form.getField('اسم الموظف'), form.getField('القسم')];
    expect(name instanceof PDFTextField && name.getAlignment() === TextAlignment.Right).toBe(true);
    expect(department instanceof PDFDropdown && department.getOptions()).toEqual(['المبيعات', 'الحسابات']);
    expect(department.isRequired()).toBe(true);

    // pdf-lib paints new fields white unless told otherwise, which would hide the lines people write on.
    const picture = (b: ArrayBuffer): Uint8ClampedArray => mupdf.Document.openDocument(b.slice(0), 'application/pdf').loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, false, true).getPixels().slice();
    const [before, after] = [picture(source), picture(made)];
    const lighter = before.reduce((n, v, i) => n + ((after[i] ?? 0) > v + 40 ? 1 : 0), 0);
    expect(lighter).toBeLessThan(40);
  });

  it.each([0, 90, 180, 270])('puts a field where it was drawn on a page turned by %i degrees', async (turn) => {
    const doc = await PDFDocument.create();
    const sheet = doc.addPage([400, 600]);
    sheet.drawRectangle({ x: 5, y: 5, width: 5, height: 5, color: rgb(0, 0, 0) });
    sheet.setRotation(degrees(turn));
    const box = { x: 0.2, y: 0.1, w: 0.4, h: 0.05 };
    const plan: FormFieldPlan = { id: 'a', pageIndex: 0, kind: 'text', box, label: 'Name', options: [], required: false, rtl: false, framed: true };
    const made = await make(bufferOf(await doc.save()), [plan, { ...plan, id: 'b', box: { ...box, y: 0.3 } }]);
    const page = mupdf.PDFDocument.openDocument(made.slice(0), 'application/pdf').loadPage(0) as unknown as mupdf.PDFPage;
    const [, , w, h] = page.getBounds();
    const widgets = page.getWidgets();
    expect(widgets.map((x) => x.getName())).toEqual(['Name', 'Name 2']);
    const rect = widgets[0]?.getBounds() ?? [0, 0, 0, 0];
    [box.x * w, box.y * h, (box.x + box.w) * w, (box.y + box.h) * h].forEach((edge, i) => { expect(Math.abs((rect[i] ?? 0) - edge)).toBeLessThan(2); });
  });
});
