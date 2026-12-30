/** Persian and Urdu share the letters of Arabic, but not its spelling, its digits or its full stop. */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TOOL_REGISTRY } from '@core/registry/toolRegistry';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { asDocumentId } from '@core/types';
import { createAnyTextWriter } from '@core/utils/anyTextWriter';
import { languageOfText, onePersianNumber, persianDigits } from '@core/utils/arabicLanguages';
import { chooseArabicFontFor, setBundledArabicFontBytesForTesting, setUrduFontBytesForTesting } from '@core/utils/localArabicFontLoader';
import { searchTools } from '@core/utils/toolSearch';

const ID = asDocumentId('d');
const read = (file: string): ArrayBuffer => new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../..', file))).buffer;
beforeAll(() => { setBundledArabicFontBytesForTesting(read('public/fonts/DejaVuSans-ArabicLatin.ttf')); setUrduFontBytesForTesting(read('public/fonts/Cairo-Urdu.ttf')); });
afterAll(() => { setBundledArabicFontBytesForTesting(null); setUrduFontBytesForTesting(null); chooseArabicFontFor(''); });

const PERSIAN = 'این گزارش به بررسی عملکرد شرکت در سال ۱۴۰۵ پرداخت و او با همه بخش ها چاپ کرد';
const URDU = 'یہ رپورٹ ادارے کی کارکردگی کا جائزہ پیش کرتی ہے اور اس میں تمام شعبے شامل ہیں۔';

it('tells the three languages apart', () => {
  expect(languageOfText('هذا تقرير عن أداء الشركة في عام 2026، ويشمل كل الأقسام')).toBe('ar');
  expect(languageOfText(PERSIAN)).toBe('fa');
  expect(languageOfText(URDU)).toBe('ur');
  expect(languageOfText('في الشركة قسم اسمه پارس وآخر اسمه چاد وثالث اسمه گالف، وكلها في مسقط')).toBe('ar');
  expect(languageOfText('')).toBe('ar');
});

it('a number is never half Arabic and half Persian', () => {
  expect(onePersianNumber('سال ١۴۰۵ و ۰۶/٣١')).toBe('سال ۱۴۰۵ و ۰۶/۳۱');
  expect(onePersianNumber('عام ١٤٠٥')).toBe('عام ١٤٠٥');
  expect(persianDigits(`${PERSIAN} نسخه ١٣`)).toContain('نسخه ۱۳');
  expect(persianDigits('في عام ١٤٤٧ هـ')).toBe('في عام ١٤٤٧ هـ');
});

const pdfOf = async (lines: readonly string[]): Promise<ArrayBuffer> => {
  const doc = await PDFDocument.create();
  chooseArabicFontFor(lines.join(' '));
  const writer = await createAnyTextWriter(doc, lines);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  lines.forEach((line, i) => { writer.write(page, line, { x: 40, y: 760 - i * 40, size: 11, font, right: 545 }); });
  return (await doc.save()).slice().buffer;
};

describe('files in Persian and Urdu', () => {
  it.each([['Persian', PERSIAN, 'fa'], ['Urdu', URDU, 'ur']] as const)('%s: every letter is written, copied and turned into Word', async (_, text, language) => {
    const source = await pdfOf([text]);
    expect((await extractArabicTextFromPdfBuffer(source)).repairedText.replace(/\s+/g, ' ')).toContain(text);
    const { extractedText } = await executePdfToWord({ tool: 'pdf-to-word', documentId: ID, outputFileName: 'o.docx' }, { [ID]: source }, () => undefined);
    expect(extractedText).toContain(text);
    const run = (more: object) => executeDirection({ tool: 'fix-arabic-direction', documentId: ID, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: 'o.pdf', ...more }, { [ID]: source }, () => undefined);
    const report = (await run({})).direction.report;
    // "او" is "he" in Persian. In Arabic it would be a spelling mistake.
    expect(report?.findings.filter((f) => f.kinds.some((k) => k === 'spelling' || k === 'digits'))).toEqual([]);
    expect(report?.language).toBe(language);
    const marked = (await run({ mode: 'fix', markFile: true, language })).artifacts[0];
    const saved = await PDFDocument.load(marked?.buffer ?? source);
    expect(saved.catalog.toString()).toContain(`/Lang (${language})`);
  });
});

it('people find the tools in their own words', () => {
  const items = TOOL_REGISTRY.map((t) => ({ id: `tool-${t.id}`, label: `${t.nameAr} ${t.nameEn}`, category: '', keywords: t.keywords }));
  for (const [query, tool] of [['ادغام', 'merge'], ['کاهش حجم', 'compress'], ['دستخط', 'sign-handwritten'], ['فارسی', 'fix-arabic-direction'], ['اردو', 'fix-arabic-direction'], ['پاس ورڈ', 'encrypt']] as const) {
    expect(searchTools(items, query).slice(0, 3).map((t) => t.id), query).toContain(`tool-${tool}`);
  }
});
