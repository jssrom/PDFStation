import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { digitsUsed, isArabicParagraph, tableStart } from '@core/engines/direction/directionRules';
import { linesOf } from '@core/engines/direction/lineLayout';
import type { Letter } from '@core/engines/direction/pageLetters';
import { asDocumentId } from '@core/types';
import type { DirectionOperation, DirectionReport } from '@core/types.direction';
import { readyList } from '@core/utils/directionText';

const id = asDocumentId('d');
const quiet = (): void => { /* no progress shown */ };
const read = (path: string): ArrayBuffer => new Uint8Array(readFileSync(`tests/fixtures/${path}`)).buffer;
const run = (source: ArrayBuffer, more: Partial<DirectionOperation>) =>
  executeDirection({ tool: 'fix-arabic-direction', documentId: id, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: 'out.pdf', ...more }, { [id]: source.slice(0) }, quiet);
async function check(source: ArrayBuffer): Promise<DirectionReport> {
  const { report } = (await run(source, {})).direction;
  if (report === null) throw new Error('No report');
  return report;
}
const sure = (r: DirectionReport): readonly string[] => r.findings.filter((f) => f.level === 'fix').map((f) => f.id);
async function fix(source: ArrayBuffer, more: Partial<DirectionOperation> = {}) {
  const report = await check(source);
  const { artifacts, direction } = await run(source, { mode: 'fix', ids: sure(report), lean: report.lean, ...more });
  const [file] = artifacts;
  if (file === undefined) throw new Error('No file');
  return { report, direction, file: file.buffer };
}

interface Seen { readonly char: string; readonly x: number; readonly y: number; readonly font: string }
function lettersOf(bytes: ArrayBuffer, page = 0): readonly Seen[] {
  const out: Seen[] = [];
  const doc = mupdf.Document.openDocument(bytes.slice(0), 'application/pdf');
  const collect = (text: mupdf.Text, ctm: mupdf.Matrix): void => {
    text.walk({ showGlyph: (font: mupdf.Font, trm: mupdf.Matrix, gid: number, code: number) => {
      if (gid < 0) return;
      const m = mupdf.Matrix.concat(trm, ctm);
      out.push({ char: String.fromCodePoint(Math.max(32, code)), x: m[4], y: m[5], font: font.getName() });
    } });
  };
  const device = new mupdf.Device({ fillText: collect });
  doc.loadPage(page).run(device, mupdf.Matrix.identity);
  device.close();
  return out;
}
const sorted = (letters: readonly Seen[]): readonly string[] => letters.map((l) => `${l.font}|${l.char}|${l.y.toFixed(1)}`).sort();

const cases = JSON.parse(readFileSync('tests/fixtures/direction/cases.json', 'utf8')) as {
  readonly isArabicParagraph: readonly (readonly [string, boolean])[];
  readonly startsWithEndMark: readonly (readonly [string, boolean])[];
  readonly hasReversedBrackets: readonly (readonly [string, boolean])[];
  readonly hasMisplacedNumberSign: readonly (readonly [string, boolean])[];
  readonly digitStyle: readonly (readonly [string, number])[];
  readonly tableStart: readonly (readonly [string, string])[];
};

describe('the rules, with the examples published with them', () => {
  it.each(cases.isArabicParagraph)('Arabic paragraph: "%s" → %s', (text, expected) => { expect(isArabicParagraph(text)).toBe(expected); });
  it.each(cases.digitStyle)('digits in "%s" → %i', (text, expected) => {
    const { western, arabicIndic } = digitsUsed(text);
    expect((western ? 1 : 0) + (arabicIndic ? 2 : 0)).toBe(expected);
  });
  it.each(cases.tableStart)('table "%s" starts "%s"', (text, expected) => {
    expect(tableStart(text.split('\n').map((row) => row.split('|'))) ?? '').toBe(expected);
  });

  it('finds the same problems on a printed page, and no others', async () => {
    const { findings } = await check(read('direction/chrome-rules.pdf'));
    const lists = [[cases.startsWithEndMark, 'order'], [cases.hasReversedBrackets, 'brackets'], [cases.hasMisplacedNumberSign, 'sign']] as const;
    lists.forEach(([list, kind], page) => {
      // Digits and years are offers of their own, with tests of their own.
      const found = findings.filter((f) => f.pageIndex === page && !f.kinds.some((k) => k === 'digits' || k === 'range'));
      expect(found.every((f) => f.kinds.includes(kind) && f.kinds.length === 1), kind).toBe(true);
      // A line that is mostly English is left alone, whatever is in it.
      expect(found.length, kind).toBe(list.filter(([text, wrong]) => wrong && isArabicParagraph(text)).length);
    });
  });
});

describe('fixing a file', () => {
  it.each([
    ['direction/libreoffice-slides-from-the-left.pdf', 4],
    ['direction/libreoffice-minutes-from-the-left.pdf', 1],
    ['direction/chrome-guide-from-the-left.pdf', 3],
    ['direction/libreoffice-everything-at-once.pdf', 2],
    ['direction/libreoffice-design-from-the-left.pdf', 3],
    ['direction/chrome-notes-from-the-left.pdf', 1],
    ['direction/chrome-right-as-it-is.pdf', 2],
  ])('%s: everything is put right, every letter is still there, and a second check finds nothing', async (path, pages) => {
    const source = read(path);
    const { direction, report, file } = await fix(source);
    expect(direction.unchangedPages).toEqual([]);
    expect(direction.fixedCount).toBe(sure(report).length);
    for (let page = 0; page < pages; page += 1) expect(sorted(lettersOf(file, page))).toEqual(sorted(lettersOf(source, page)));
    expect(sure(await check(file))).toEqual([]);
    // Letters of one word and digits of one number are still side by side.
    for (let page = 0; page < pages; page += 1) {
      const [before, after] = [lettersOf(source, page), lettersOf(file, page)];
      const apart = before.filter((l, i) => {
        const next = before[i + 1];
        const same = (rx: RegExp): boolean => next !== undefined && rx.test(l.char) && rx.test(next.char);
        if (next === undefined || !(same(/\p{N}/u) || same(/\p{L}/u)) || Math.abs(l.y - next.y) > 1 || Math.abs(l.x - next.x) > 9) return false;
        return Math.abs((after[i]?.x ?? 0) - l.x - ((after[i + 1]?.x ?? 0) - next.x)) > 0.3;
      });
      expect(apart.map((l) => l.char)).toEqual([]);
    }
  });

  it('puts the full stop at the left end, keeps English names and brackets whole, and shows the words as they will read', async () => {
    const { report } = await fix(read('direction/libreoffice-slides-from-the-left.pdf'));
    expect(report.findings.map((f) => f.text)).toContain('إطلاق الطلب عبر تطبيق (PortApp).');
    const line = (letters: readonly Seen[]): string => letters.filter((l) => Math.abs(l.y - 299) < 1.5).sort((a, b) => a.x - b.x).map((l) => l.char).join('');
    const { file } = await fix(read('direction/libreoffice-slides-from-the-left.pdf'));
    expect(line(lettersOf(file, 1)).startsWith('.(PortApp)')).toBe(true);
  });

  it('turns a table over: the first column ends up on the right, in front of its coloured cells', async () => {
    const { file, report } = await fix(read('direction/libreoffice-slides-from-the-left.pdf'));
    expect(report.findings.find((f) => f.kinds.includes('table'))?.text).toBe('البند · المسؤول · التكلفة');
    const picture = (bytes: ArrayBuffer) => mupdf.Document.openDocument(bytes.slice(0), 'application/pdf').loadPage(3).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
    const lightDots = (bytes: ArrayBuffer): number => {
      const p = picture(bytes);
      const [px, stride] = [p.getPixels(), p.getStride()];
      let n = 0;
      // The heading of the last cell on the right: white letters on green.
      for (let y = 145; y < 165; y += 1) for (let x = 830; x < 890; x += 1) if ((px[y * stride + x * 3] ?? 0) > 180) n += 1;
      return n;
    };
    const price = lettersOf(file, 3).filter((l) => /[٠-٩]/.test(l.char)).sort((a, b) => a.x - b.x).map((l) => l.char).join('');
    expect(price).toBe('٤٥٠٠');
    expect(lightDots(read('direction/libreoffice-slides-from-the-left.pdf'))).toBe(0);
    expect(lightDots(file)).toBeGreaterThan(20);
  });

  it('changes only what is ticked', async () => {
    const source = read('direction/libreoffice-minutes-from-the-left.pdf');
    const report = await check(source);
    const [first] = report.findings;
    const { artifacts } = await run(source, { mode: 'fix', ids: [first?.id ?? ''], lean: report.lean });
    const [before, after] = [lettersOf(source), lettersOf(artifacts[0]?.buffer ?? new ArrayBuffer(0))];
    const moved = before.filter((l, i) => Math.abs(l.x - (after[i]?.x ?? 0)) > 0.1);
    expect(moved.length).toBeGreaterThan(5);
    expect(new Set(moved.map((l) => Math.round(l.y))).size).toBe(1);
  });

  it('takes links along with their words', async () => {
    const { file } = await fix(read('direction/chrome-guide-from-the-left.pdf'));
    const place = async (bytes: ArrayBuffer): Promise<number> => {
      const page = (await PDFDocument.load(bytes.slice(0))).getPage(0);
      const link = page.node.lookup(PDFName.of('Annots'), PDFArray).lookup(0, PDFDict);
      return link.lookup(PDFName.of('Rect'), PDFArray).lookup(0, PDFNumber).asNumber();
    };
    expect(await place(file)).toBeGreaterThan(await place(read('direction/chrome-guide-from-the-left.pdf')) + 80);
  });

  it('says in the file that it is Arabic only when asked', async () => {
    const source = read('direction/libreoffice-minutes-from-the-left.pdf');
    expect((await check(source)).needsMarking).toBe(true);
    const { file } = await fix(source, { markFile: true });
    expect((await check(file)).needsMarking).toBe(false);
    expect((await check((await fix(source)).file)).needsMarking).toBe(true);
  });

  it('draws one page before and after', async () => {
    const source = read('direction/libreoffice-slides-from-the-left.pdf');
    const report = await check(source);
    const { artifacts, direction } = await run(source, { mode: 'preview', pageIndex: 1, ids: sure(report), lean: report.lean });
    expect(artifacts).toEqual([]);
    expect(direction.before?.slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
    expect(direction.after?.length).toBeGreaterThan(1000);
    expect(direction.after).not.toEqual(direction.before);
  });
});

describe('leaving right things alone', () => {
  it.each([
    'arabic/chrome-exam-notice.pdf', 'arabic/chrome-two-columns.pdf', 'arabic/libreoffice-report-3-pages.pdf', 'arabic/apple-pstopdf-cid-truetype.pdf',
    'arabic/presentation-forms-visual-and-logical.pdf', 'office/report-ar.pdf', 'office/report.pdf', 'forms/leave-request-ar.pdf', 'forms/leave-request-en.pdf',
    'direction/libreoffice-english-odd-text.pdf',
  ])('%s has nothing to fix', async (path) => { expect(sure(await check(read(path)))).toEqual([]); });

  it('keeps a date, a signature and lists on a page that is right', async () => {
    const report = await check(read('direction/chrome-guide-from-the-left.pdf'));
    expect(report.findings.filter((f) => f.pageIndex === 2)).toEqual([]);
  });

  it('leaves an English line between Arabic ones, and a title in the middle of its box', async () => {
    const source = read('direction/libreoffice-everything-at-once.pdf');
    const { file } = await fix(source);
    const [before, after] = [lettersOf(source, 1), lettersOf(file, 1)];
    const still = before.filter((l, i) => Math.abs(l.x - (after[i]?.x ?? 0)) < 0.1);
    expect(still.map((l) => l.char).join('')).toContain('team: 2 people');
    // Of the Arabic, only the title is where it was.
    const arabic = still.filter((l) => isArabicParagraph(l.char));
    expect(arabic.length).toBeGreaterThan(5);
    expect(arabic.every((l) => l.y < 120)).toBe(true);
  });

  it('keeps numbered headings, a contents list, English names and percentages as they are', async () => {
    const report = await check(read('direction/chrome-right-as-it-is.pdf'));
    expect(report.findings.filter((f) => f.pageIndex === 0)).toEqual([]);
  });

  it('keeps an English paragraph that begins with an Arabic word', async () => {
    const source = read('direction/chrome-notes-from-the-left.pdf');
    const [before, after] = [lettersOf(source), lettersOf((await fix(source)).file)];
    const english = (list: readonly Seen[]): readonly Seen[] => list.filter((l) => /[a-z]/.test(l.char));
    expect(english(before).length).toBeGreaterThan(100);
    expect(english(after).map((l) => l.x)).toEqual(english(before).map((l) => l.x));
  });

  it('tells a scan from a page without problems', async () => {
    const report = await check(read('arabic/scanned-report-page-1.pdf'));
    expect(report.picturePages).toEqual([1]);
    expect(report.arabicPages).toEqual([]);
  });
});

describe('pages that are put together from parts', () => {
  async function framed(times: number, turned: boolean): Promise<ArrayBuffer> {
    const out = await PDFDocument.create();
    const [part] = await out.embedPdf(read('direction/libreoffice-minutes-from-the-left.pdf'));
    if (part === undefined) throw new Error('No page');
    for (let i = 0; i < times; i += 1) {
      const page = out.addPage(turned ? [part.height, part.width] : [part.width, part.height]);
      // Stored lying down and turned by the viewer, as printers and scanners often do.
      if (turned) { page.setRotation(degrees(90)); page.drawPage(part, { x: part.height, y: 0, rotate: degrees(90) }); } else page.drawPage(part);
    }
    return new Uint8Array(await out.save()).buffer;
  }

  it('fixes text inside a part that is used once, also on a turned page', async () => {
    for (const turned of [false, true]) {
      const { direction, file } = await fix(await framed(1, turned));
      expect(direction.fixedCount).toBe(7);
      expect(direction.unchangedPages).toEqual([]);
      expect(sure(await check(file))).toEqual([]);
    }
  });

  it('gives pages their own copy of a part they share, and keeps one copy where they come out the same', async () => {
    const { direction, file } = await fix(await framed(3, false));
    expect(direction.fixedCount).toBe(21);
    expect(direction.unchangedPages).toEqual([]);
    expect(sure(await check(file))).toEqual([]);
    const out = await PDFDocument.load(file.slice(0));
    const parts = out.getPages().map((p) => p.node.Resources()?.lookup(PDFName.of('XObject'), PDFDict).values().map(String));
    expect(new Set(parts.flat()).size).toBe(1);
  });

  it('changes a shared part on the chosen page only', async () => {
    const source = await framed(2, false);
    const report = await check(source);
    const { artifacts } = await run(source, { mode: 'fix', ids: sure(report).filter((f) => f.startsWith('1-')), lean: report.lean });
    const file = artifacts[0]?.buffer ?? new ArrayBuffer(0);
    expect(lettersOf(file, 0)).toEqual(lettersOf(source, 0));
    expect(lettersOf(file, 1)).not.toEqual(lettersOf(source, 1));
  });

  it('does not touch a part that one page draws twice', async () => {
    const out = await PDFDocument.create();
    const [part] = await out.embedPdf(read('direction/libreoffice-minutes-from-the-left.pdf'));
    if (part === undefined) throw new Error('No page');
    const page = out.addPage([part.width * 2, part.height]);
    page.drawPage(part);
    page.drawPage(part, { x: part.width, y: 0 });
    const { findings } = await check(new Uint8Array(await out.save()).buffer);
    expect(findings.length).toBeGreaterThan(5);
    expect(findings.every((f) => f.level === 'look' && f.reason === 'repeated')).toBe(true);
  });
});

describe('brackets, tables and pages that take more than moving words', () => {
  /** What is written at a height, from left to right, with brackets as they are seen. */
  const seenAt = (bytes: ArrayBuffer, page: number, y: number): string => {
    const doc = mupdf.Document.openDocument(bytes.slice(0), 'application/pdf');
    const out: { x: number; char: string }[] = [];
    const device = new mupdf.Device({ fillText: (text, ctm) => {
      text.walk({ showGlyph: (_font: mupdf.Font, trm: mupdf.Matrix, gid: number, code: number) => {
        const m = mupdf.Matrix.concat(trm, ctm);
        if (gid < 0 || code <= 32 || Math.abs(m[5] - y) > 3) return;
        const char = String.fromCodePoint(code);
        // In a mirror a letter is drawn from its right side.
        out.push({ x: m[0] > 0 ? m[4] : m[4] - 1, char: m[0] > 0 ? char : char === ')' ? '(' : char === '(' ? ')' : char });
      } });
    } });
    doc.loadPage(page).run(device, mupdf.Matrix.identity);
    device.close();
    return out.sort((a, b) => a.x - b.x).map((l) => l.char).join('');
  };

  it('puts the number of a heading on the right, with its bracket facing the title', async () => {
    const source = read('direction/chrome-right-as-it-is.pdf');
    const { file, report } = await fix(source);
    expect(report.findings.filter((f) => f.level === 'fix').map((f) => f.text)).toEqual(['1) ملخص تنفيذي', '2) نطاق العمل والمكونات']);
    const heading = lettersOf(source, 1).find((l) => l.char === ')');
    expect(seenAt(source, 1, heading?.y ?? 0).startsWith('1)')).toBe(true);
    expect(seenAt(file, 1, heading?.y ?? 0).endsWith('(1')).toBe(true);
  });

  it('turns a table with uneven columns, with its lines and colours', async () => {
    const source = read('direction/chrome-notes-from-the-left.pdf');
    const { file, report } = await fix(source);
    expect(report.findings.filter((f) => f.kinds.includes('table')).map((f) => [f.text, f.level])).toEqual([['م · البند · القيمة', 'fix'], ['اليوم: · السبت', 'fix']]);
    const rules = (bytes: ArrayBuffer): readonly number[] => {
      const page = mupdf.Document.openDocument(bytes.slice(0), 'application/pdf').loadPage(0);
      const picture = page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, true);
      const [px, stride] = [picture.getPixels(), picture.getStride()];
      // Dark dots in a white row of the table (its first row of names).
      const y = 340;
      const xs: number[] = [];
      for (let x = 60; x < 1000; x += 1) if ((px[y * stride + x * 3] ?? 255) < 110 && (px[(y + 4) * stride + x * 3] ?? 255) < 110 && (px[(y - 4) * stride + x * 3] ?? 255) < 110) xs.push(Math.round(x / 2));
      return [...new Set(xs)];
    };
    const [before, after] = [rules(source), rules(file)];
    expect(before.length).toBeGreaterThan(3);
    const [left = 0, right = 0] = [before[0], before.at(-1)];
    const mirrored = before.map((x) => left + right - x).sort((a, b) => a - b);
    expect(after.length).toBe(before.length);
    after.forEach((x, i) => { expect(Math.abs(x - (mirrored[i] ?? 0))).toBeLessThanOrEqual(1); });
  });

  it('turns the design of a page around only when asked: the picture goes to the right and arrows point to the left', async () => {
    const source = read('direction/libreoffice-design-from-the-left.pdf');
    const report = await check(source);
    const offers = report.findings.filter((f) => f.kinds.includes('layout'));
    expect(offers.map((f) => [f.pageIndex, f.level])).toEqual([[0, 'choice'], [1, 'choice'], [2, 'choice']]);
    const { artifacts, direction } = await run(source, { mode: 'fix', ids: [...sure(report), ...offers.map((f) => f.id)], lean: report.lean });
    expect(direction.unchangedPages).toEqual([]);
    const file = artifacts[0]?.buffer ?? new ArrayBuffer(0);
    const plain = (await fix(source)).file;
    const pictureOf = (bytes: ArrayBuffer, page: number) => {
      const p = mupdf.Document.openDocument(bytes.slice(0), 'application/pdf').loadPage(page).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
      const [px, stride] = [p.getPixels(), p.getStride()];
      return (x: number, y: number): readonly number[] => [0, 1, 2].map((k) => px[y * stride + x * 3 + k] ?? 0);
    };
    const isBlue = ([r = 0, , b = 0]: readonly number[]): boolean => r < 80 && b > 120;
    expect(isBlue(pictureOf(plain, 0)(60, 350))).toBe(true);
    expect(isBlue(pictureOf(file, 0)(60, 350))).toBe(false);
    expect(isBlue(pictureOf(file, 0)(605, 350))).toBe(true);
    // The arrow between the first two boxes: its thick end is where it comes from.
    const height = (bytes: ArrayBuffer, x: number): number => { const at = pictureOf(bytes, 1); let n = 0; for (let y = 205; y < 270; y += 1) { const [r = 0, , b = 0] = at(x, y); if (r > 200 && b < 120) n += 1; } return n; };
    expect(height(source, 316)).toBeGreaterThan(height(source, 285));
    expect(height(file, 960 - 316)).toBeGreaterThan(height(file, 960 - 285));
    // Words in a frame that cuts them off take the frame along.
    const notes = read('direction/chrome-notes-from-the-left.pdf');
    const found = await check(notes);
    const turned = await run(notes, { mode: 'fix', ids: [...sure(found), '0-l'], lean: found.lean });
    expect(turned.direction.unchangedPages).toEqual([]);
  });
});

describe('vowel marks that are letters of their own', () => {
  const letter = (index: number, char: string, x: number, y: number, width: number): Letter => ({ index, char, text: char, own: null, glyph: 1, x, y, width, size: 20, unit: 20, level: true, font: 'F', painted: index, visible: true, bracket: null, outline: null, frame: [0, 600] });
  it('ride on the letter below them and are no line', () => {
    const word = [letter(0, 'ب', 100, 200, 12), letter(1, 'ا', 112, 200, 6), letter(2, 'ب', 118, 200, 12)];
    const marks = [letter(3, '\u064E', 103, 178, 6), letter(4, '\u0650', 121, 214, 6)];
    const lines = linesOf([...word, ...marks], []);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.clusters.map((c) => c.letters)).toEqual([[0, 3], [1], [2, 4]]);
  });
});

it('lists what to look at before the file is sent, in both languages', async () => {
  const report = await check(read('direction/libreoffice-slides-from-the-left.pdf'));
  for (const isAr of [true, false]) {
    const list = readyList(report, isAr);
    expect(list.find((l) => l.id === 'digits')).toMatchObject({ good: false });
    expect(list.find((l) => l.id === 'missing')).toMatchObject({ good: true });
  }
});
