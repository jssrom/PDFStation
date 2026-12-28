/** Words that stuck together or changed their order when the text of a page was read. */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { asDocumentId } from '@core/types';

const load = (name: string): ArrayBuffer => new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/arabic', name))).buffer;
const linesOf = async (name: string): Promise<readonly string[]> => (await extractArabicTextFromPdfBuffer(load(name))).repairedText.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);

describe('Words read from a page', () => {
  it('keeps words apart next to vowel marks, English and table cells', { timeout: 60_000 }, async () => {
    expect(await linesOf('chrome-table-with-marks.pdf')).toEqual([
      'يفتح البرنامج في Office على Windows، وقد يختلف قليلاً على Mac والهاتف.',
      'تظهر «محمد» هكذا عندما لا يصل البرنامج الحروف ببعضها. الحرف العربي يغيّر شكله.',
      'نص PDF يُنسخ معكوساً الملف يخزّن أشكال الحروف ملفات PDF',
      'صيغة لا تجد اسماً موجوداً الاسم مكتوب بهمزة مختلفة جداول Excel',
      'القائمة أُنشئت أولاً، ثم طُبّقت من جديد.',
    ]);
  });

  it('reads a page of loose letters in the right order', { timeout: 60_000 }, async () => {
    expect(await linesOf('chrome-loose-letters.pdf')).toEqual([
      'تنظيم البيانات والملفات',
      'الملفات التقليدية بتكرار البيانات في كل ملف، وهذا يسبب التعارض وعدم الاتساق.',
      'قاعدة البيانات تخزّن البيانات مرة واحدة وتشاركها بين التطبيقات (أو البرامج).',
      'الجداول والعلاقات بدل التكرار، والمفتاح الأساسي يحدّد كل سجل.',
    ]);
  });

  it('keeps both letters of لاً in a Word file', { timeout: 60_000 }, async () => {
    const id = asDocumentId('w');
    const out = await executePdfToWord({ tool: 'pdf-to-word', documentId: id, outputFileName: 'out.docx' }, { [id]: load('chrome-table-with-marks.pdf') }, () => undefined);
    const xml = new TextDecoder().decode(unzipSync(new Uint8Array(out.artifacts[0]?.buffer ?? new ArrayBuffer(0)))['word/document.xml']);
    expect(xml).toContain('قليلاً');
    expect(xml).toContain('أولاً');
  });
});
