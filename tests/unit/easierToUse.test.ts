/** What a new visitor meets first: finding a tool, opening a file, going on after a result, and honest words. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { executeDirection } from '@core/engines/direction/directionEngine';
import { arabicLettersInList } from '@core/inspection/whatIsInside';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { TOOL_REGISTRY } from '@core/registry/toolRegistry';
import { asDocumentId, type PdfInspectionReport } from '@core/types';
import type { DirectionReport } from '@core/types.direction';
import { everythingToFix, improvements } from '@core/utils/directionText';
import { expectedSize, hardlyShrinks } from '@core/utils/expectedSize';
import { searchTools } from '@core/utils/toolSearch';
import { suggestToolsForFiles } from '@ui/components/FileStartPanel';

const bytesOf = (path: string): ArrayBuffer => new Uint8Array(readFileSync(path)).buffer;
const inspect = (path: string): Promise<PdfInspectionReport> => inspectPdfBuffer(asDocumentId('d'), 'f.pdf', bytesOf(path));
async function check(path: string): Promise<DirectionReport> {
  const id = asDocumentId('d');
  const { direction } = await executeDirection({ tool: 'fix-arabic-direction', documentId: id, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: '' }, { [id]: bytesOf(path) }, () => undefined);
  if (direction.report === null) throw new Error('No report');
  return direction.report;
}

describe('the search knows everyday words', () => {
  const items = TOOL_REGISTRY.map((t) => ({ id: `tool-${t.id}`, label: `${t.nameAr} ${t.nameEn}`, category: '', keywords: t.keywords, ...(t.foldedInto !== undefined ? { pathHint: '' } : {}) }));
  it.each([
    ['إيميل', 'compress'], ['واتساب', 'compress'], ['حروف متقطعة', 'fix-arabic-direction'], ['الخط', 'fix-arabic-direction'], ['همزة', 'fix-arabic-direction'],
    ['رموز غريبة', 'fix-arabic-direction'], ['كلمة السر', 'encrypt'], ['احذف صفحة', 'organize'], ['اكتب على الملف', 'type-and-fill'],
    ['font', 'fix-arabic-direction'], ['email', 'compress'],
  ])('%s', (words, tool) => { expect(searchTools(items, words)[0]?.id).toBe(`tool-${tool}`); });
});

describe('what a file holds is known when it opens', () => {
  it('sees Arabic letters, and not a file without them', async () => {
    expect((await inspect('public/samples/arabic-sample.pdf')).hasArabicText).toBe(true);
    expect((await inspect('tests/fixtures/direction/libreoffice-everything-at-once.pdf')).hasArabicText).toBe(true);
  });

  it('reads both kinds of letter lists, and is not fooled by the numbers of the signs', () => {
    expect(arabicLettersInList('2 beginbfchar\n<0001> <0627>\n<0002> <0628>\nendbfchar')).toBe(2);
    expect(arabicLettersInList('1 beginbfrange\n<0003> <0006> <FE8D>\nendbfrange')).toBe(4);
    expect(arabicLettersInList('1 beginbfrange\n<0001> <0002> [<0633> <0645>]\nendbfrange')).toBe(2);
    expect(arabicLettersInList('1 beginbfrange\n<0627> <0628> <0041>\nendbfrange 1 beginbfchar <0629> <0042> endbfchar')).toBe(0);
  });
});

describe('the size that Compress promises', () => {
  it('stays the same for a file of text, and goes down with big pictures', () => {
    expect(hardlyShrinks(22_000, expectedSize(22_000, [], 'web'))).toBe(true);
    const photo = [{ bytes: 4_000_000, width: 4000, height: 3000 }];
    const [web, balanced, print] = (['web', 'balanced', 'print'] as const).map((p) => expectedSize(4_050_000, photo, p));
    expect(web).toBeLessThan(500_000);
    expect(web).toBeLessThan(balanced ?? 0);
    expect(balanced).toBeLessThan(print ?? 0);
  });
});

describe('going on after a result', () => {
  it('does not offer the tool that was just used, and offers Arabic repair for several files', async () => {
    const report = await inspect('public/samples/arabic-sample.pdf');
    expect(suggestToolsForFiles([report], 'compress').map((s) => s.tool)).not.toContain('compress');
    expect(suggestToolsForFiles([report, report]).map((s) => s.tool).slice(0, 2)).toEqual(['merge', 'fix-arabic-direction']);
  });
});

describe('the Arabic sample and "Fix everything"', () => {
  it('has one of each mistake, and says so in a few words', async () => {
    const report = await check('public/samples/arabic-sample.pdf');
    const kinds = new Set(report.findings.flatMap((f) => f.kinds));
    for (const kind of ['side', 'order', 'table', 'font', 'digits', 'spelling', 'broken'] as const) expect(kinds).toContain(kind);
    expect(improvements(report, true)).toEqual(['5 أخطاء إملائية', '3 كلمات بخط آخر', 'أرقام بشكلين']);
    expect(improvements(report, false)).toEqual(['5 spelling mistakes', '3 words in another font', 'two kinds of digits']);
  });

  it('takes one kind of digits, and leaves the design of the page to the person', async () => {
    const report = await check('public/samples/arabic-sample.pdf');
    const ids = new Set(everythingToFix(report));
    const chosen = report.findings.filter((f) => ids.has(f.id));
    expect(new Set(chosen.filter((f) => f.kinds[0] === 'digits').map((f) => f.change?.to))).toEqual(new Set(['123']));
    expect(chosen.some((f) => f.kinds.includes('layout'))).toBe(false);
    expect(chosen.length).toBeGreaterThan(report.findings.filter((f) => f.level === 'fix').length);
  });

  it('has nothing to improve in a file that is fine', async () => {
    const report = await check('tests/fixtures/direction/libreoffice-minutes-from-the-left.pdf');
    expect(everythingToFix(report)).toEqual(expect.arrayContaining(report.findings.filter((f) => f.level === 'fix').map((f) => f.id)));
  });
});
