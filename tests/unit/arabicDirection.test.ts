import { readFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { digitsUsed, isArabicParagraph, tableStart } from '@core/engines/direction/directionRules';
import { asDocumentId } from '@core/types';
import type { DirectionOperation, DirectionReport } from '@core/types.direction';
import { readyList } from '@core/utils/directionText';

const id = asDocumentId('d');
const quiet = (): void => { /* no progress shown */ };
const read = (path: string): ArrayBuffer => new Uint8Array(readFileSync(`tests/fixtures/${path}`)).buffer;
const run = (source: ArrayBuffer, more: Partial<DirectionOperation>) =>
  executeDirection({ tool: 'fix-arabic-direction', documentId: id, mode: 'check', ids: [], lean: null, markFile: false, pageIndex: 0, outputFileName: 'out.pdf', ...more }, { [id]: source.slice(0) }, quiet);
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
      const found = findings.filter((f) => f.pageIndex === page);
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
  ])('%s: everything is put right, every letter is still there, and a second check finds nothing', async (path, pages) => {
    const source = read(path);
    const { direction, report, file } = await fix(source);
    expect(direction.unchangedPages).toEqual([]);
    expect(direction.fixedCount).toBe(sure(report).length);
    for (let page = 0; page < pages; page += 1) expect(sorted(lettersOf(file, page))).toEqual(sorted(lettersOf(source, page)));
    expect(sure(await check(file))).toEqual([]);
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

  it('says that a table with uneven columns needs a person', async () => {
    const { findings } = await check(read('direction/chrome-guide-from-the-left.pdf'));
    expect(findings.find((f) => f.kinds.includes('table') && f.level === 'look')?.reason).toBe('uneven-columns');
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

  it('does not touch a part that several pages share', async () => {
    const { findings } = await check(await framed(2, false));
    expect(findings.length).toBeGreaterThan(5);
    expect(findings.every((f) => f.level === 'look' && f.reason === 'repeated')).toBe(true);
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
