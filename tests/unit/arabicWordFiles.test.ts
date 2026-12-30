/** Arabic PDF → Word: the letters, the lists, the bold words and the edges as the writer had them. */
import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { groupLinesIntoParagraphs, pairBrackets, runsFromTheRight, type LineInfo } from '@core/engines/office/textLines';
import { findLists } from '@core/engines/office/wordLists';
import { runArabicRepairPipeline } from '@core/engines/arabic/arabicRepairPipeline';
import { asDocumentId } from '@core/types';

async function word(name: string): Promise<{ readonly xml: string; readonly numbering: string; readonly texts: readonly string[] }> {
  const bytes = fs.readFileSync(path.resolve(__dirname, `../fixtures/arabic/${name}.pdf`));
  const id = asDocumentId('d');
  const { artifacts } = await executePdfToWord({ tool: 'pdf-to-word', documentId: id, outputFileName: 'o.docx' }, { [id]: new Uint8Array(bytes).buffer }, () => undefined);
  const parts = unzipSync(new Uint8Array(artifacts[0]?.buffer ?? new ArrayBuffer(0)));
  const read = (part: string): string => (parts[part] === undefined ? '' : strFromU8(parts[part]));
  const xml = read('word/document.xml');
  const texts = [...xml.matchAll(/<w:p>.*?<\/w:p>/gs)].map((p) => [...p[0].matchAll(/<w:t [^>]*>([^<]*)/g)].map((t) => t[1] ?? '').join('')).filter((t) => t.length > 0);
  return { xml, numbering: read('word/numbering.xml'), texts };
}

describe('Word files from Arabic PDFs', () => {
  it('justified lines come without the strokes that fill them', async () => {
    const { texts } = await word('libreoffice-justified');
    expect(texts).toContain('يستخدم الموظف برنامج Microsoft Word 365 لإعداد التقرير، ثم يرسله بصيغة PDF إلى المدير المباشر (أو من ينوب عنه) للموافقة.');
    expect(texts).toContain('أولاً: المقدمة');
    expect(texts.join(' ')).toContain('hr@example.com قبل 15/03/2027.');
  });

  it('lists are real lists, and bold words stay bold', async () => {
    const { xml, numbering, texts } = await word('libreoffice-lists');
    for (const point of ['افتح النظام الإلكتروني وسجّل الدخول.', 'موافقة المدير المباشر']) expect(texts).toContain(point);
    expect(xml.match(/<w:numPr>/g)).toHaveLength(7);
    expect(numbering).toContain('w:val="decimal"');
    expect(numbering).toContain('w:val="bullet"');
    expect(xml).toMatch(/<w:b\/><w:bCs\/><w:rtl\/><\/w:rPr><w:t xml:space="preserve">خمس سنوات</);
    expect(xml).not.toContain('<w:tbl>');
  });

  it('letters are read by their shape when the file names their dots wrongly', async () => {
    const { texts } = await word('chrome-noto-naskh');
    expect(texts).toContain('أولاً: المقدمة');
    expect(texts).toContain('افتح النظام الإلكتروني وسجّل الدخول.');
    expect(texts).toContain('هذه كلمة مهمة جداً في وسط الجملة.');
  });
});

it('one number alone is no list, and Arabic digits count too', () => {
  const p = (text: string) => ({ text, heading: 0 as const, rtl: true });
  expect(findLists([p('1. يناير')])[0]?.list).toBeUndefined();
  const two = findLists([p('١. الأول'), p('شرح'), p('٢. الثاني'), p('5. آخر')]);
  expect(two.map((x) => x.list?.kind)).toEqual(['١٢٣', undefined, '١٢٣', undefined]);
  expect(two.map((x) => x.text)).toEqual(['الأول', 'شرح', 'الثاني', '5. آخر']);
});

it('brackets face each other, and a word that ends in "لا" is not turned round', () => {
  expect(pairBrackets('الحسابات )الطابق الثاني(')).toBe('الحسابات (الطابق الثاني)');
  expect(pairBrackets('وصل في (2026/12/12(')).toBe('وصل في (2026/12/12)');
  expect(pairBrackets('1) الأول (مهم)')).toBe('1) الأول (مهم)');
  expect(runArabicRepairPipeline('كاملاً').repairedText).toBe('كاملاً');
  expect(runArabicRepairPipeline('قليلا').repairedText).toBe('قليلا');
  expect(runsFromTheRight('The word سلام means peace')).toBe(false);
  expect(runsFromTheRight('برنامج Microsoft Word 365 for Windows')).toBe(true);
});

it('knows even edges, and ends a paragraph where the next word would have fitted', () => {
  const line = (n: number, text: string, x0: number, x1 = 500): LineInfo => ({ text, y: 700 - n * 18, size: 12, bold: false, x0, x1 });
  const lines = [line(0, 'سطر كامل من النص يمتد من حافة إلى حافة وينتهي هنا في', 80), line(1, 'سطر كامل آخر من النص يمتد من حافة إلى حافة وينتهي في', 80.4), line(2, 'آخر سطر قصير من الفقرة الأولى دون علامة', 260), line(3, 'فقرة ثانية تمتد من حافة إلى حافة وتستمر في السطر الذي', 80), line(4, 'يليها.', 440)];
  const paragraphs = groupLinesIntoParagraphs(lines, { bodySize: 12, boldStandsOut: true, x0: 80, x1: 500, middle: 290 });
  expect(paragraphs.map((p) => [p.text.split(' ')[0], p.justified])).toEqual([['سطر', true], ['فقرة', true]]);
});
