/** Edit Text: a paragraph is changed and set again in its place, with the letters of the file. */
import { readFileSync } from 'node:fs';
import { PDFArray, PDFDict, PDFDocument, PDFName, rgb, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeEditText, matchPieces } from '@core/engines/paragraph/editTextEngine';
import { piecesOf, placeInLine } from '@core/engines/paragraph/readingOrder';
import { asDocumentId } from '@core/types';
import type { EditTextOperation, PageParagraph } from '@core/types.paragraph';
import { outcomeNotes, problemText } from '@core/utils/editTextWords';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const id = asDocumentId('d');
const read = (path: string): ArrayBuffer => new Uint8Array(readFileSync(path)).buffer;
const fixture = (name: string): ArrayBuffer => read(`tests/fixtures/direction/${name}.pdf`);
const run = (source: ArrayBuffer, more: Partial<EditTextOperation>) => executeEditText({ tool: 'edit-text', documentId: id, mode: 'read', pageIndex: 0, edits: [], outputFileName: 'out.pdf', ...more }, { [id]: source.slice(0) }, () => undefined);
const paragraphs = async (source: ArrayBuffer, pageIndex = 0): Promise<readonly PageParagraph[]> => (await run(source, { pageIndex })).editText.paragraphs;
const flat = (text: string): string => text.replace(/\s+/g, ' ');

async function edit(source: ArrayBuffer, changes: readonly (readonly [string, (text: string) => string])[], pageIndex = 0) {
  const before = await paragraphs(source, pageIndex);
  const edits = changes.map(([word, change]) => {
    const p = before.find((o) => o.text.includes(word));
    if (p === undefined) throw new Error(`No paragraph with ${word}`);
    return { pageIndex, id: p.id, text: change(p.text) };
  });
  const { artifacts, editText } = await run(source, { mode: 'write', edits });
  const [file] = artifacts;
  if (file === undefined) throw new Error('No file');
  return { before, edits, file: file.buffer, outcomes: editText.outcomes, after: await paragraphs(file.buffer, pageIndex) };
}

beforeAll(() => { setBundledArabicFontBytesForTesting(read('public/fonts/DejaVuSans-ArabicLatin.ttf')); });
afterAll(() => { setBundledArabicFontBytesForTesting(null); });

describe('the order of words on a line', () => {
  const shown = (text: string, rtl: boolean): string => { const pieces = piecesOf(text); return placeInLine(pieces, rtl).map(({ index }) => pieces[index]?.text).join(''); };
  it('puts Arabic from the right, and English names and numbers in it from the left', () => {
    expect(shown('افتح Microsoft Word 365 الآن', true)).toBe('الآن Microsoft Word 365 افتح');
    expect(shown('من 10 إلى 20', true)).toBe('20 إلى 10 من');
    expect(shown('اضغط (Save) ثم انتظر.', true)).toBe('.انتظر ثم )Save( اضغط');
    expect(shown('The word كلمة عربية is Arabic', false)).toBe('The word عربية كلمة is Arabic');
  });
  it('keeps numbers, dates and addresses in one piece', () => {
    expect(piecesOf('في 2026/12/30 بلغ 1,250.5 و50% من info@example.org').filter((p) => p.kind !== 'space').map((p) => p.text)).toEqual(['في', '2026/12/30', 'بلغ', '1,250.5', 'و', '50%', 'من', 'info@example.org']);
  });
  it('finds what stayed the same', () => {
    expect(matchPieces(piecesOf('a b c d'), piecesOf('a b x c d'))).toEqual([0, 1, 2, 3, -1, -1, 4, 5, 6]);
  });
});

describe('changing a paragraph', () => {
  it('reads every paragraph as a person does', async () => {
    const list = await paragraphs(fixture('chrome-spelling'));
    expect(list).toHaveLength(5);
    expect(list.every((p) => p.locked === null && p.rtl)).toBe(true);
    expect(list[2]?.text).toBe('دفعت الاداره 1,250 ريالاً, واستخدم الطلاب برنامج Word, Excel في كتابة التقرير. كل مدرسه كبيرة لها حافلة; والباقي يستأجر.');
    expect(list[2]?.lines).toBe(2);
  });

  it('sets the lines again in the font of the file, and pushes the text below down', async () => {
    const { before, after, edits, outcomes } = await edit(fixture('chrome-spelling'), [['زار الطلاب', (t) => t.replace('المتحف,', 'المتحف الكبير في العاصمة، وحضر المدير وكل الطلاب,')]]);
    expect(outcomes).toMatchObject([{ problem: null, otherFont: [], scale: 1 }]);
    expect(after.map((p) => p.text)).toContain(edits[0]?.text);
    expect(after.find((p) => p.text === edits[0]?.text)?.lines).toBeGreaterThan(3);
    // Everything else says what it said, lower on the page, and in the same order.
    expect(after.filter((p) => p.text !== edits[0]?.text).map((p) => p.text)).toEqual(before.filter((p) => !p.text.includes('زار الطلاب')).map((p) => p.text));
    expect(after[2]?.box.y).toBeGreaterThan((before[2]?.box.y ?? 0) + 0.005);
    expect(after[0]?.box).toEqual(before[0]?.box);
  });

  it('leaves the rest of the page exactly where it is when nothing gets longer', async () => {
    const { before, after } = await edit(fixture('chrome-spelling'), [['دفعت', (t) => t.replace('1,250', '2,500')]]);
    const others = (list: readonly PageParagraph[]): readonly unknown[] => list.filter((_, i) => i !== 2).map((p) => p.box);
    expect(others(after)).toEqual(others(before));
    expect(after[2]?.box.y).toBe(before[2]?.box.y);
    expect(after[2]?.text).toContain('الاداره 2,500 ريالاً');
  });

  it('writes a word whose letters the file does not have in the nearest font, and says which', async () => {
    const { after, edits, outcomes } = await edit(fixture('chrome-spelling'), [['شكر الطالب', () => 'شكر الطالب معلمه (أحمد) على الظروف الطيبة.']]);
    expect(outcomes[0]?.problem).toBeNull();
    expect(outcomes[0]?.otherFont.length).toBeGreaterThan(0);
    expect(after.map((p) => p.text)).toContain(edits[0]?.text);
    expect(outcomeNotes(outcomes[0] ?? { pageIndex: 0, id: '', problem: null, otherFont: [], scale: 1 }, true)[0]).toContain('أقرب خط');
  });

  it('deletes a paragraph from the file itself', async () => {
    const { after, file } = await edit(fixture('chrome-spelling'), [['شكر الطالب', () => '']]);
    expect(after).toHaveLength(4);
    expect(after.some((p) => p.text.includes('شكر'))).toBe(false);
    expect((await PDFDocument.load(file)).getPageCount()).toBe(1);
  });

  it('changes several paragraphs of a page at once', async () => {
    const { after, edits } = await edit(fixture('chrome-spelling'), [['تقرير المدرسه', () => 'تقرير الطلاب'], ['زار الطلاب', (t) => `${t} انتهى التقرير.`], ['هذه الكلمات', (t) => t.replace('صحيحة', 'كبيرة')]]);
    for (const e of edits) expect(after.map((p) => p.text)).toContain(e.text);
  });

  it('takes underlines and links along with their words', async () => {
    const source = fixture('chrome-guide-from-the-left');
    const linksOf = async (bytes: ArrayBuffer): Promise<readonly string[]> => ((await PDFDocument.load(bytes)).getPage(0).node.Annots()?.asArray() ?? []).map((a) => String(a));
    const { after, outcomes, file } = await edit(source, [['رابط مهم للتسجيل', (t) => t.replace('رابط مهم للتسجيل', 'رابط مهم للتسجيل في النظام')]]);
    expect(outcomes[0]).toMatchObject({ problem: null, scale: 1 });
    // It was laid out from the left by mistake. Written anew, it runs from the right as it should.
    expect(after.find((p) => p.text.includes('في النظام،'))?.text).toBe('يحتوي هذا الدليل على رابط مهم للتسجيل في النظام، ثم على نص تحته خط ونص مظلل في السطر نفسه.');
    expect(await linksOf(file)).toHaveLength((await linksOf(source)).length);
  });

  it('works in an English file as well, and keeps line breaks that were typed', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([400, 300]);
    ['The meeting is on Monday at nine in the', 'main hall. Please bring your papers and', 'a pen with you.'].forEach((line, i) => { page.drawText(line, { x: 50, y: 220 - i * 18, size: 13, font, color: rgb(0.7, 0, 0) }); });
    ['Hall 4 is on your right', 'Second floor, near the stairs'].forEach((line, i) => { page.drawText(line, { x: 50, y: 100 - i * 18, size: 13, font }); });
    const source = new Uint8Array(await pdf.save()).buffer;
    const { before, after, edits, outcomes } = await edit(source, [['The meeting', (t) => t.replace('Monday at nine', 'Friday 27 January, at nine')], ['Hall 4', (t) => t.replace('on your right', 'here.\nAsk for Zoe')]]);
    expect(before.map((p) => p.text)).toEqual(['The meeting is on Monday at nine in the main hall. Please bring your papers and a pen with you.', 'Hall 4 is on your right', 'Second floor, near the stairs']);
    // Such a file only names its font, and every viewer has all letters of it: F and J too.
    expect(outcomes).toMatchObject([{ problem: null, otherFont: [], scale: 1 }, { problem: null, otherFont: [], scale: 1 }]);
    expect(after.map((p) => flat(p.text))).toContain(flat(edits[0]?.text ?? ''));
    expect(after.slice(-3).map((p) => p.text)).toEqual(['Hall 4 is here.', 'Ask for Zoe', 'Second floor, near the stairs']);
  });

  it('says so when there is no room, and leaves the page as it was', async () => {
    const { after, before, outcomes } = await edit(fixture('chrome-spelling'), [['شكر الطالب', (t) => `${t} `.repeat(40)]]);
    expect(outcomes[0]?.problem).toBe('too-long');
    expect(after).toEqual(before);
    expect(problemText('too-long', true)).toContain('اختصره');
  });

  it('shows the page before it is saved, with the new places of its paragraphs', async () => {
    const source = fixture('chrome-spelling');
    const [, second] = await paragraphs(source);
    const { artifacts, editText } = await run(source, { mode: 'preview', edits: [{ pageIndex: 0, id: second?.id ?? '', text: `${second?.text ?? ''} ${second?.text ?? ''}` }] });
    expect(artifacts).toEqual([]);
    expect(editText.picture?.slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
    expect(editText.places['2']?.y).toBeGreaterThan(second?.box.y ?? 1);
  });
});

describe('tables without drawn lines', () => {
  const source = (): ArrayBuffer => read('tests/fixtures/office/pricelist.pdf');
  /** The rows of the table as they are on the page. */
  const rows = (list: readonly PageParagraph[]): readonly string[] => {
    const byHeight = new Map<number, PageParagraph[]>();
    for (const p of list) { const y = Math.round((p.box.y + p.box.h) * 400); byHeight.set(y, [...(byHeight.get(y) ?? []), p]); }
    return [...byHeight].sort((a, b) => a[0] - b[0]).map(([, row]) => row.sort((a, b) => a.box.x - b.box.x).map((p) => p.text).join(' | '));
  };

  it('keeps every price in its row when one of them changes, lined up as before', async () => {
    const { after, before, outcomes } = await edit(source(), [['1.250', () => '1.2']]);
    expect(outcomes[0]?.problem).toBeNull();
    expect(rows(before)).toContain('0013 | Notebook, A4 | 2.100 | 140');
    expect(rows(after)).toEqual(rows(before).map((r) => r.replace('1.250', '1.2')));
    const right = (list: readonly PageParagraph[], text: string): number => { const p = list.find((o) => o.text === text); return p === undefined ? 0 : p.box.x + p.box.w; };
    expect(right(after, '1.2')).toBeCloseTo(right(before, '1.250'), 2);
  });

  it('moves a whole row down when a cell above it gets another line', async () => {
    const { after, before } = await edit(source(), [['Code', () => 'Code of every article']]);
    for (const row of ['0012 | Notebook, A5 | 1.250 | 320', '0101 | =SUM(A1:A9) | 1,000.000 | 1']) { expect(rows(before)).toContain(row); expect(rows(after)).toContain(row); }
  });

  it('still pushes only its own column down in running text', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([500, 400]);
    const columns = [
      ['The wind on the coast changes in the', 'course of the day, as the land gets', 'warm sooner than the sea.', '', 'Every station was read each hour for', 'two years, and what was missing was', 'taken from its neighbours.'],
      ['The results show a clear peak in the', 'afternoon, and it is strongest when', 'the summer comes.', '', 'Farmers and harbours can plan with', 'these numbers, since the hours with', 'strong wind are well known.'],
    ];
    columns.forEach((lines, c) => { lines.forEach((line, i) => { if (line !== '') page.drawText(line, { x: 40 + c * 225, y: 340 - i * 16, size: 11, font }); }); });
    const { before, after } = await edit(new Uint8Array(await pdf.save()).buffer, [['The wind', (t) => `${t} At night it turns around and blows from the land out to the sea.`]]);
    expect(before.map((p) => p.lines)).toEqual([3, 3, 3, 3]);
    const top = (list: readonly PageParagraph[], word: string): number => list.find((p) => p.text.includes(word))?.box.y ?? 0;
    for (const word of ['The results', 'Farmers']) expect(top(after, word)).toBeCloseTo(top(before, word), 4);
    expect(top(after, 'Every station')).toBeGreaterThan(top(before, 'Every station') + 0.03);
  });
});

describe('links and highlights over changed words', () => {
  const lines = ['Please see our site page for more help', 'or write to the office before noon.'];
  async function marked(kind: 'Link' | 'Highlight', marks: readonly (readonly [number, string])[]): Promise<{ readonly source: ArrayBuffer; readonly width: (text: string) => number }> {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage([330, 300]);
    lines.forEach((line, i) => { page.drawText(line, { x: 50, y: 220 - i * 18, size: 13, font }); });
    const width = (text: string): number => font.widthOfTextAtSize(text, 13);
    const boxes = marks.map(([i, text]) => { const x = 50 + width((lines[i] ?? '').slice(0, lines[i]?.indexOf(text))); const y = 216 - i * 18; return [x, y, x + width(text), y + 15] as const; });
    const rect = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    const quads = boxes.flatMap(([x0, y0, x1, y1]) => [x0, y1, x1, y1, x0, y0, x1, y0]);
    page.node.set(PDFName.of('Annots'), pdf.context.obj([pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: kind, Rect: rect, ...(kind === 'Highlight' ? { QuadPoints: quads, C: [1, 1, 0] } : { Border: [0, 0, 0] }) }))]));
    return { source: new Uint8Array(await pdf.save()).buffer, width };
  }
  async function placesOf(file: ArrayBuffer, key: 'Rect' | 'QuadPoints'): Promise<readonly (readonly number[])[]> {
    const list = (await PDFDocument.load(file)).getPage(0).node.Annots();
    return Array.from({ length: list?.size() ?? 0 }, (_, i) => { const own = list?.lookup(i, PDFDict).lookup(PDFName.of(key), PDFArray); return own?.asArray().map((v) => Number(String(v))) ?? []; });
  }

  it('keeps the link of a word that is only spelled better', async () => {
    const { source, width } = await marked('Link', [[0, 'site']]);
    const { file } = await edit(source, [['Please', (t) => t.replace('site', 'web')]]);
    const [rect] = await placesOf(file, 'Rect');
    expect(rect?.[0]).toBeCloseTo(50 + width('Please see our ') - 1, 0);
    expect(rect?.[2]).toBeCloseTo(50 + width('Please see our web') + 1, 0);
  });

  it('keeps a link as wide as its words when one in the middle changes', async () => {
    const { source, width } = await marked('Link', [[0, 'see our site page']]);
    const { file } = await edit(source, [['Please', (t) => t.replace('our', 'the')]]);
    const [rect] = await placesOf(file, 'Rect');
    expect(rect?.[0]).toBeCloseTo(50 + width('Please ') - 1, 0);
    expect(rect?.[2]).toBeCloseTo(50 + width('Please see the site page') + 1, 0);
  });

  it('gives a link that is on two lines now a place on both', async () => {
    const { source } = await marked('Link', [[0, 'see our site page']]);
    const { file } = await edit(source, [['Please', (t) => t.replace('Please', 'If you have any question, please')]]);
    const rects = await placesOf(file, 'Rect');
    expect(rects).toHaveLength(2);
    expect(new Set(rects.map((r) => Math.round(r[1] ?? 0))).size).toBe(2);
  });

  it('takes a link away only when all its words are gone', async () => {
    const { source } = await marked('Link', [[0, 'site page']]);
    expect(await placesOf((await edit(source, [['Please', (t) => t.replace(' site page', '')]])).file, 'Rect')).toHaveLength(0);
  });

  it('keeps a highlight on both of its lines', async () => {
    const { source, width } = await marked('Highlight', [[0, 'for more help'], [1, 'or write']]);
    const { file } = await edit(source, [['Please', (t) => t.replace('Please', 'Kindly')]]);
    const [quads] = await placesOf(file, 'QuadPoints');
    expect(quads).toHaveLength(16);
    // The first box went along with its words, and the second is where it was.
    expect(quads?.[0]).toBeCloseTo(50 + width('Kindly see our site page '), 0);
    expect(quads?.[8]).toBeCloseTo(50, 0);
  });
});
