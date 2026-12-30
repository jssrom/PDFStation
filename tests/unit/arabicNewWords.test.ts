/** Fix Arabic Direction: words that are written anew, with the letters of the file or, for broken lines, of the app. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { ungarbled } from '@core/engines/direction/brokenLines';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { asDocumentId } from '@core/types';
import type { DirectionFinding, DirectionOperation, DirectionReport } from '@core/types.direction';
import { everythingToFix, fileOffers } from '@core/utils/directionText';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const id = asDocumentId('d');
const read = (path: string): ArrayBuffer => new Uint8Array(readFileSync(path)).buffer;
const fixture = (name: string): ArrayBuffer => read(`tests/fixtures/direction/${name}.pdf`);
const run = (source: ArrayBuffer, more: Partial<DirectionOperation>) =>
  executeDirection({ tool: 'fix-arabic-direction', documentId: id, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: 'out.pdf', ...more }, { [id]: source.slice(0) }, () => undefined);
async function check(source: ArrayBuffer): Promise<DirectionReport> {
  const { report } = (await run(source, {})).direction;
  if (report === null) throw new Error('No report');
  return report;
}
async function change(source: ArrayBuffer, report: DirectionReport, pick: (f: DirectionFinding) => boolean) {
  const { artifacts, direction } = await run(source, { mode: 'fix', ids: report.findings.filter((f) => f.level !== 'look' && pick(f)).map((f) => f.id), lean: report.lean, letters: report.letters });
  const [file] = artifacts;
  if (file === undefined) throw new Error('No file');
  return { direction, file: file.buffer, text: (await extractArabicTextFromPdfBuffer(file.buffer.slice(0))).repairedText.replace(/\s+/g, ' ') };
}
const isDigits = (style: string) => (f: DirectionFinding): boolean => f.kinds[0] === 'digits' && f.change?.to === style;
const isKind = (kind: string) => (f: DirectionFinding): boolean => f.kinds[0] === kind;

beforeAll(() => { setBundledArabicFontBytesForTesting(read('public/fonts/DejaVuSans-ArabicLatin.ttf')); });
afterAll(() => { setBundledArabicFontBytesForTesting(null); });

describe('words written with the letters of the file', () => {
  it('finds them, and changes nothing by itself', async () => {
    const report = await check(fixture('chrome-two-fonts'));
    expect(report.letters?.mainFont).toBe('Tajawal');
    expect(report.letters?.otherFonts).toEqual(['Amiri']);
    expect(report.findings.filter((f) => f.level === 'fix')).toEqual([]);
    expect(report.findings.filter(isKind('spelling')).map((f) => f.change?.to).sort()).toEqual(['إرسال', 'إلى', 'إن شاء', 'الأول', 'الإدارة', 'الاجتماع', 'استخدام', 'شيء'].sort());
    expect(fileOffers(report, false).map((o) => o.label)).toEqual(['Use one font: \u2068Amiri\u2069 → \u2068Tajawal\u2069', 'Write all numbers like this: 123', 'Correct spelling mistakes (8)']);
  });

  it('corrects everyday mistakes and English punctuation, and asks about words that can be right', async () => {
    const source = fixture('chrome-spelling');
    const report = await check(source);
    const found = report.findings.filter((f) => isKind('spelling')(f) || isKind('marks')(f));
    expect(found.find((f) => f.change?.from === ',')?.change).toMatchObject({ to: '،', can: 5, all: 5 });
    expect(found.filter((f) => f.change?.doubtful === true).map((f) => f.change?.to)).toEqual(['مدرسة']);
    // The doubtful word is not among those that are corrected together.
    const together = new Set(everythingToFix(report));
    expect(found.filter((f) => together.has(f.id) && f.change?.doubtful === true)).toEqual([]);
    const { direction, text } = await change(source, report, (f) => together.has(f.id));
    expect(direction.unchangedPages).toEqual([]);
    expect(text).toContain('في هذه السنة زار الطلاب المتحف، ثم كتبوا تقريراً عن الرحلة. الطالب الذي حضر أولاً هو ابن المدير، وقال إن الزيارة ضرورة لكل صف. هل كانت الرحلة مفيدة؟ نعم،');
    expect(text).toContain('برنامج Word, Excel');
    expect(text).toContain('1,250');
    expect(text).toContain('كل مدرسة كبيرة لها حافلة؛');
    expect(text).toContain('شكر الطالب مدرسه ووالده');
    // Three marks do not bring a whole font along.
    expect((await change(source, report, isKind('marks'))).file.byteLength).toBeLessThan(source.byteLength + 6000);
  });

  it('puts words of another font into the font of the file', async () => {
    const source = fixture('chrome-two-fonts');
    const { direction, file, text } = await change(source, await check(source), isKind('font'));
    expect(direction).toMatchObject({ newWords: 3, unchangedPages: [] });
    expect(text).toContain('تكلفة المشروع الجديد بميزانية 1,460');
    const after = await check(file);
    expect(after.letters?.otherFonts).toEqual([]);
  });

  it('writes digits in one style and leaves those of names', async () => {
    const source = fixture('chrome-two-fonts');
    const { text } = await change(source, await check(source), isDigits('123'));
    expect(text).toContain('إلى 375 زائراً');
    expect(text).toContain('الساعة 9:30');
    expect(text).toContain('Office 365');
    expect(text).not.toMatch(/[٠-٩]/);
  });

  it('corrects hamza mistakes, and several changes at once', async () => {
    const source = fixture('chrome-two-fonts');
    const report = await check(source);
    const { direction, file, text } = await change(source, report, (f) => f.kinds[0] !== 'digits' || f.change?.to === '123');
    expect(direction.unchangedPages).toEqual([]);
    for (const words of ['استخدام المبنى', 'اليوم الأول', 'الاجتماع مع الإدارة', 'إن شاء الله ينتهي', 'أي شيء يمنع', 'إرسال الملاحظات إلى المدير']) expect(text).toContain(words);
    expect((await check(file)).findings).toEqual([]);
  });

  it('turns years around, and says when the file has no signs for the digits', async () => {
    const source = fixture('libreoffice-years-and-digits');
    const report = await check(source);
    const years = report.findings.find(isKind('range'));
    expect(years).toMatchObject({ level: 'choice', change: { from: '2026-2020', to: '2020-2026' } });
    expect(report.findings.find(isDigits('123'))).toMatchObject({ level: 'look', reason: 'no-letters' });
    const { direction, file } = await change(source, report, isKind('range'));
    expect(direction).toMatchObject({ newWords: 1, unchangedPages: [] });
    expect((await check(file)).findings.some(isKind('range'))).toBe(false);
  });
});

describe('the offers for a whole file', () => {
  it('leave out a kind of digits that would change only some of the numbers', async () => {
    const report = await check(fixture('chrome-two-fonts'));
    const [first] = report.findings.filter(isDigits('123'));
    if (first?.change === undefined) throw new Error('No digits');
    const few = { ...report, findings: [{ ...first, change: { ...first.change, can: 1, all: 8 } }] };
    expect(fileOffers(few, true)).toEqual([]);
  });
});

describe('lines nobody could read', () => {
  const SAYS = ['تقرير المبيعات الشهري', 'اسم العميل: محمد أحمد', 'المبلغ المطلوب 250 ريال.', 'يرجى مراجعة الحساب قبل نهاية الشهر'];

  it('joins letters, turns lines around, and brings Arabic back from Western letters', async () => {
    const source = fixture('reportlab-broken-letters');
    const report = await check(source);
    expect(report.findings.map((f) => [f.pageIndex, f.kinds[0], f.level, f.change?.can])).toEqual([[0, 'broken', 'fix', 4], [1, 'broken', 'fix', 4], [2, 'garbled', 'fix', 4]]);
    for (const f of report.findings) expect(f.text).toBe(SAYS.join(' '));
    const { direction, file, text } = await change(source, report, () => true);
    expect(direction).toMatchObject({ newWords: 12, unchangedPages: [] });
    for (const line of SAYS) expect(text.split(line)).toHaveLength(4);
    expect(text).toContain('Café déjà vu, où êtes-vous? Größe');
    expect((await check(file)).findings).toEqual([]);
  });

  it('knows Arabic in Western letters from Western text', () => {
    expect(ungarbled('ãÍãÏ ÃÍãÏ')).toBe('محمد أحمد');
    expect(ungarbled('Ù…Ø­Ù…Ø¯ Ø£Ø­Ù…Ø¯')).toBe('محمد أحمد');
    for (const text of ['Café déjà vu, où êtes-vous?', 'Größe über Änderung', 'ÉÈÀÙ', 'Invoice 2026', '€ 250 – £ 30']) expect(ungarbled(text)).toBeNull();
  });
});
