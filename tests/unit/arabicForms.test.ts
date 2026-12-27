/** Arabic typed into the boxes of a form: it was lost without a word until 5.10. */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, TextAlignment } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeSafeFormRenewal } from '@core/engines/everyday/formRenewalAndCopiesEngine';
import { executeFillAcroForm } from '@core/engines/everyday/packetsFormsAndSignaturesEngine';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { asDocumentId } from '@core/types';
import type { AcroFormFieldValue } from '@core/types.everyday';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const ID = asDocumentId('form');
const nothing = (): void => undefined;
const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

beforeAll(() => { setBundledArabicFontBytesForTesting(bufferOf(fs.readFileSync(path.resolve(__dirname, '../../public/fonts/DejaVuSans-ArabicLatin.ttf')))); });
afterAll(() => { setBundledArabicFontBytesForTesting(null); });

async function form(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 420]);
  const boxes = doc.getForm();
  const add = (name: string, y: number, height = 24): ReturnType<typeof boxes.createTextField> => {
    const box = boxes.createTextField(name);
    box.addToPage(page, { x: 40, y, width: 340, height });
    return box;
  };
  add('name', 370).setFontSize(14);
  add('address', 330).setFontSize(14);
  const notes = add('notes', 230, 80);
  notes.enableMultiline();
  notes.setFontSize(12);
  const id = add('id', 190);
  id.setMaxLength(10);
  id.enableCombing();
  const code = add('code', 150);
  code.setMaxLength(6);
  code.enableCombing();
  add('english', 110).setFontSize(14);
  const city = boxes.createDropdown('city');
  city.addOptions(['مسقط', 'صلالة', 'Sur']);
  city.addToPage(page, { x: 40, y: 60, width: 340, height: 24 });
  city.setFontSize(14);
  return bufferOf(await doc.save());
}

const VALUES: readonly AcroFormFieldValue[] = [
  { name: 'name', kind: 'text', value: 'محمد بن أحمد الهنائي' },
  { name: 'address', kind: 'text', value: 'بناية 25، شارع Al Khuwair (مسقط)' },
  { name: 'notes', kind: 'text', value: 'أرجو التواصل معي بعد الساعة 4 مساءً، لأن رقم الهاتف الأول لا يعمل حالياً، وشكراً لكم على سرعة الرد.' },
  { name: 'id', kind: 'text', value: '1234567890' },
  { name: 'code', kind: 'text', value: 'أبجد' },
  { name: 'english', kind: 'text', value: 'Café – “Muscat”' },
  { name: 'city', kind: 'dropdown', value: 'صلالة' },
];
const fill = async (source: ArrayBuffer, exportMode: 'editable' | 'flattened', values = VALUES): Promise<ArrayBuffer> => {
  const [out] = await executeFillAcroForm({ tool: 'fill-acroform', documentId: ID, values, exportMode, outputBaseName: 'form' }, { [ID]: source }, nothing);
  if (out === undefined) throw new Error('no file');
  return out.buffer;
};
const readForm = async (buffer: ArrayBuffer): Promise<PDFDocument> => PDFDocument.load(buffer, { updateMetadata: false });

describe('Arabic in the boxes of a form', () => {
  it('keeps every word that was typed', async () => {
    const boxes = (await readForm(await fill(await form(), 'editable'))).getForm();
    for (const { name, kind, value } of VALUES) expect(kind === 'text' ? boxes.getTextField(name).getText() : boxes.getDropdown(name).getSelected()[0]).toBe(value);
    expect(boxes.getTextField('name').getAlignment()).toBe(TextAlignment.Right);
    expect(boxes.getTextField('english').getAlignment()).toBe(TextAlignment.Left);
  });

  it('shows it joined and in the right order', { timeout: 60_000 }, async () => {
    const flat = await fill(await form(), 'flattened');
    if (process.env['KEEP'] !== undefined) fs.writeFileSync(process.env['KEEP'], new Uint8Array(flat));
    const text = (await extractArabicTextFromPdfBuffer(flat.slice(0))).repairedText;
    expect(text).toContain('محمد بن أحمد الهنائي');
    expect(text).toContain('بناية 25، شارع Al Khuwair (مسقط)');
    expect(text).toContain('صلالة');
  });

  it('leaves Arabic alone that was in the form before', async () => {
    const filled = await fill(await form(), 'editable');
    const again = await fill(filled, 'editable', VALUES.map((v) => (v.name === 'english' ? { ...v, value: 'Changed' } : v)));
    const boxes = (await readForm(again)).getForm();
    expect(boxes.getTextField('name').getText()).toBe('محمد بن أحمد الهنائي');
    expect(boxes.getTextField('english').getText()).toBe('Changed');
  });

  it('copies it into a newer edition of the form', async () => {
    const { artifact, copiedFieldsCount } = await executeSafeFormRenewal(await fill(await form(), 'editable'), await form(), 'renewed.pdf');
    expect(copiedFieldsCount).toBeGreaterThan(4);
    const boxes = (await readForm(artifact.buffer)).getForm();
    expect(boxes.getTextField('name').getText()).toBe('محمد بن أحمد الهنائي');
    expect(boxes.getDropdown('city').getSelected()[0]).toBe('صلالة');
  });
});
