/** After a repair of Arabic: what stayed and why, the score, and the warning before big files. */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { asDocumentId } from '@core/types';
import type { DirectionFinding, DirectionReport } from '@core/types.direction';
import { arabicScore, scoreLineText } from '@core/utils/arabicScore';
import { leftAfter, leftLine, leftOver } from '@core/utils/directionLeft';
import { batchReportCsv, firstLook, stateText, waiting, zipBatch } from '@core/utils/directionBatch';
import { heavyFile, partsInArabic } from '@core/utils/heavyFile';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

beforeAll(() => { setBundledArabicFontBytesForTesting(fs.readFileSync(path.resolve(__dirname, '../../public/fonts/DejaVuSans-ArabicLatin.ttf')).buffer); });
afterAll(() => { setBundledArabicFontBytesForTesting(null); });

const empty: DirectionReport = {
  pageCount: 4, arabicPages: [1, 2, 3, 4], findings: [], letters: null, otherDigits: null, extraFonts: [], mainFont: 'Amiri', missingFonts: [], smallTextPages: [], englishPages: [], commentPages: [],
  picturePages: [], lostPages: [], closedPages: [], needsMarking: false, language: 'ar', hasSignature: false,
  lean: { left: 0, right: 9, wrongEnds: 0, rightEnds: 9, percentLeft: 0, percentRight: 0, tablesLeft: 0, tablesRight: 0 },
};
const finding = (id: string, more: Partial<DirectionFinding>): DirectionFinding => ({ id, pageIndex: parseInt(id, 10), kinds: ['order'], text: 'نص', box: { x: 0, y: 0, w: 1, h: 1 }, level: 'fix', reason: null, ...more });

describe('what stayed and why', () => {
  const report = { ...empty, picturePages: [4], lostPages: [2], findings: [
    finding('0-1', {}), finding('0-2', { kinds: ['table'], level: 'look', reason: 'uneven-columns' }), finding('1-3', { kinds: ['order'], level: 'look' }),
    finding('2-4', { level: 'choice', reason: 'your-choice' }), finding('2-5', { kinds: ['layout'], level: 'choice', reason: 'your-choice' }),
    finding('2-f6', { kinds: ['font'], level: 'choice', change: { from: 'A', to: 'Amiri', can: 3, all: 5 } }),
  ] };

  it('names everything that was not touched, with a reason in both languages', () => {
    const left = leftOver(report, ['0-1', '2-f6']);
    expect(left.map((l) => `${l.what}|${l.why}`).sort()).toEqual(['font|no-letters', 'lost|lost', 'order|closed', 'order|your-choice', 'picture|picture', 'table|uneven-columns']);
    expect(left.find((l) => l.what === 'font')?.count).toBe(2);
    for (const l of left) for (const isAr of [true, false]) {
      const line = leftLine(l, isAr);
      expect(line.what.length).toBeGreaterThan(3);
      expect(line.why.length).toBeGreaterThan(10);
      expect(/[\u0600-\u06ff]/.test(line.why)).toBe(isAr);
    }
    expect(leftOver(report, []).some((l) => l.why === 'not-ticked')).toBe(true);
    expect(leftAfter(left, [3])[0]).toMatchObject({ why: 'not-certain', pages: [3] });
    expect(leftOver(empty, [])).toEqual([]);
  });

  it('gives full marks to a clean file, fewer the more is wrong, and none without Arabic', () => {
    expect(arabicScore(empty)).toEqual({ score: 100, lines: [] });
    expect(arabicScore({ ...empty, arabicPages: [] })).toBeNull();
    const few = arabicScore({ ...empty, findings: [finding('0-1', {})] });
    const many = arabicScore({ ...empty, findings: Array.from({ length: 60 }, (_, i) => finding(`${String(i % 4)}-${String(i)}`, {})) });
    const worst = arabicScore({ ...empty, lostPages: [1, 2, 3, 4], needsMarking: true, missingFonts: ['X'], findings: [0, 1, 2, 3].flatMap((p) => [finding(`${String(p)}-x1`, { kinds: ['broken'] }), ...Array.from({ length: 20 }, (_, i) => finding(`${String(p)}-${String(i)}`, {}))]) });
    expect(few?.score).toBeGreaterThan(90);
    expect(few?.score).toBeLessThan(100);
    expect(many?.score).toBeLessThan(60);
    expect(worst?.score).toBe(5);
    expect(scoreLineText(few?.lines[0] ?? { id: 'direction', points: 1, pages: [] }, true)).toContain('(ص 1)');
  });

  it('the sample file scores much better after the repair', async () => {
    const bytes = fs.readFileSync(path.resolve(__dirname, '../../public/samples/arabic-sample.pdf'));
    const id = asDocumentId('d');
    const run = async (buffer: ArrayBuffer, more: object) => executeDirection({ tool: 'fix-arabic-direction', documentId: id, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: 'o.pdf', ...more }, { [id]: buffer }, () => undefined);
    const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
    const report = (await run(source, {})).direction.report;
    if (report === null) throw new Error('no report');
    const ids = report.findings.filter((f) => f.level === 'fix').map((f) => f.id);
    const before = arabicScore(report)?.score ?? 0;
    const fixed = await run(source, { mode: 'fix', ids, lean: report.lean, letters: report.letters, markFile: true, left: leftOver(report, ids), scoreBefore: before });
    expect(fixed.direction).toMatchObject({ scoreBefore: before, left: leftOver(report, ids) });
    const again = (await run(fixed.artifacts[0]?.buffer ?? source, {})).direction.report;
    const after = again === null ? null : arabicScore(again);
    expect(after?.score ?? 0).toBeGreaterThan(before + 20);
  });
});

it('warns about a big file before the work starts, sooner on a phone', () => {
  expect(heavyFile(40, 20_000_000, true, undefined)).toBeNull();
  expect(heavyFile(40, 90_000_000, true, undefined)).toEqual({ phone: true, parts: 4 });
  expect(heavyFile(40, 90_000_000, false, 16)).toBeNull();
  expect(heavyFile(400, 9_000_000, false, 4)?.parts).toBeGreaterThan(1);
  expect(heavyFile(1, 900_000_000, true, 2)).toBeNull();
  expect([2, 5, 12].map(partsInArabic)).toEqual(['جزأين', '5 أجزاء', '12 جزءاً']);
});

describe('many files at once', () => {
  it('leaves clean files and files without Arabic alone', () => {
    expect(firstLook(empty, [])).toBe('clean');
    expect(firstLook({ ...empty, arabicPages: [] }, [])).toBe('no-arabic');
    expect(firstLook(empty, ['0-1'])).toBe('work');
  });

  it('writes a report that Excel can open, and keeps two files with one name', () => {
    const rows = [
      { ...waiting('=cmd.pdf'), state: 'fixed' as const, before: 40, after: 97, fixed: 6, left: [{ what: 'table' as const, why: 'uneven-columns' as const, count: 1, pages: [2] }] },
      { ...waiting('b.pdf'), state: 'failed' as const, message: 'x "y"' },
    ];
    const csv = batchReportCsv(rows, true);
    expect(csv.startsWith('\uFEFF"الملف"')).toBe(true);
    expect(csv).toContain(`"'=cmd.pdf"`);
    expect(csv).toContain('x ""y""');
    expect(csv).toContain('(ص 2)');
    expect(stateText(rows[0] ?? waiting(''), false)).toBe('Repaired (6)');
    const one = new Uint8Array([1]).buffer;
    const names = Object.keys(unzipSync(zipBatch([{ name: 'a.pdf', buffer: one }, { name: 'a.pdf', buffer: one }], csv, 'r.csv')));
    expect(names).toEqual(['a.pdf', 'a-2.pdf', 'r.csv']);
  });
});
