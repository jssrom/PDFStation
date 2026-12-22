/** Reading order of one line, from where its pieces stand on the page (left to right below). */
import { describe, expect, it } from 'vitest';
import { judgePageText, pageNotice } from '@core/engines/arabic/pageTextVerdict';
import { isFragmentedPdfJsTextLayer } from '@core/engines/arabic/robustPageText';
import { isMostlyArabic, readPlacedLine, type PlacedPiece } from '@core/engines/arabic/visualLineOrder';

/**
 * Lays pieces out from left to right, 5 pt a letter at 10 pt. "~" is no gap, "|" a word space
 * and "||" for the wide gap between two table cells.
 */
function place(line: string): PlacedPiece[] {
  let x = 0;
  const pieces: PlacedPiece[] = [];
  for (const part of line.split(/(\|\||\||~)/)) {
    if (part === '||') x += 40;
    else if (part === '|') x += 3;
    else if (part !== '~' && part !== '') {
      const width = Array.from(part).length * 5;
      pieces.push({ x, width, fontSize: 10, str: part });
      x += width;
    }
  }
  return pieces;
}
const read = (line: string, arabicPage = true): string => readPlacedLine(place(line), arabicPage);

describe('reading order of a placed line', () => {
  it.each([
    ['a plain Arabic line', '.~والطلاب|المدرسة', 'المدرسة والطلاب.'],
    ['a percentage in brackets', '.~(~%~5~)|الضريبة', 'الضريبة (5%).'],
    ['a sign in front of its number', 'درجة|12~+|إلى|5~-|من', 'من -5 إلى +12 درجة'],
    ['a phone number', '12|تحويلة|0000|0000|968~+|:~الهاتف', 'الهاتف: +968 0000 0000 تحويلة 12'],
    ['a phone number drawn left to right', '+968|0000|0000|الهاتف', 'الهاتف +968 0000 0000'],
    ['a unit after its number', 'تقريبا|kg|5|الوزن', 'الوزن 5 kg تقريبا'],
    ['a range laid out from right to left', '.~20-10|بين', 'بين 10-20.'],
    ['a year-first date left alone', '2026-12-23|التاريخ', 'التاريخ 2026-12-23'],
    ['an English phrase inside Arabic', '.~الملف|لفتح|Microsoft|Word|2021|برنامج', 'برنامج Microsoft Word 2021 لفتح الملف.'],
    ['a list number', 'الأول|البند|.~1', '1. البند الأول'],
    ['a list letter with one bracket', 'الأول|الخيار|(~أ', 'أ) الخيار الأول'],
    ['guillemets stored as drawn', '،~«~غدا|سنبدأ~»', '«سنبدأ غدا»،'],
    ['table cells', '77||COMP4501||مريم||120231237', '120231237 مريم COMP4501 77'],
  ])('%s', (_name, line, expected) => {
    expect(read(line)).toBe(expected);
  });

  it('reads an English sentence with an Arabic word from left to right, even on an Arabic page', () => {
    expect(read('The|word|سلام|means|peace~.')).toBe('The word سلام means peace.');
    expect(read('Chapter|3~:|اللغة|في|مقدمة|(~Introduction~)')).toBe('Chapter 3: مقدمة في اللغة (Introduction)');
    expect(read('A|line|with|العربية|embedded', false)).toBe('A line with العربية embedded');
  });

  it('starts an Arabic sentence with its English word when the full stop is on the left', () => {
    expect(read('.~مفيد|برنامج|Moodle')).toBe('Moodle برنامج مفيد.');
  });

  it('gives nothing for a line of blanks', () => {
    expect(readPlacedLine([{ x: 0, width: 3, fontSize: 10, str: ' ' }], true)).toBe('');
  });

  it('knows which language a page is mostly in', () => {
    expect(isMostlyArabic([{ str: 'مرحبا بكم' }, { str: 'PDF' }])).toBe(true);
    expect(isMostlyArabic([{ str: 'hello world' }, { str: 'عام' }])).toBe(false);
  });
});

describe('when a page is read again, and what is said about it', () => {
  it('spots a text layer that comes one Arabic letter at a time', () => {
    expect(isFragmentedPdfJsTextLayer(Array.from('اجتماعاللجنة').map((str) => ({ str })))).toBe(true);
    expect(isFragmentedPdfJsTextLayer([{ str: 'اجتماع اللجنة' }, { str: 'و' }])).toBe(false);
    expect(isFragmentedPdfJsTextLayer(Array.from('Hello world').map((str) => ({ str })))).toBe(false);
  });

  it('trusts whole text, warns about a few lost letters and asks for OCR when many are lost', () => {
    expect(judgePageText(1, 'نص عربي سليم')).toEqual({ page: 1, state: 'ok' });
    expect(judgePageText(2, 'نص عربي سليم', { letters: 100, lostLetters: 2 }).state).toBe('partial');
    expect(judgePageText(3, 'ا\uFFFDع\uFFFDا', { letters: 5, lostLetters: 2 })).toEqual({ page: 3, state: 'needs-ocr', reason: 'unnamed-letters' });
    expect(judgePageText(4, ' \n ')).toEqual({ page: 4, state: 'needs-ocr', reason: 'no-text' });
  });

  it('writes the notice in Arabic and English, and only for pages that need OCR', () => {
    expect(pageNotice({ page: 7, state: 'needs-ocr', reason: 'no-text' })).toMatch(/الصفحة 7[\s\S]*Page 7/);
    expect(pageNotice({ page: 7, state: 'partial', reason: 'unnamed-letters' })).toBeNull();
    expect(pageNotice({ page: 7, state: 'ok' })).toBeNull();
  });
});
