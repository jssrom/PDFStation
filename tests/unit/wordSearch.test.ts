import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRedaction } from '@core/inspection/redactionCheck';
import type { RedactionCheckReport, RedactionLeak } from '@core/types.redaction';
import { buildRedactionReportText } from '@core/utils/redactionReportText';
import { containsWord } from '@core/utils/sameWords';
import { leakSeenInPictures, personalDataInPictures, splitWords, wordFinder } from '@core/utils/wordSearch';

/** Names, phone and account numbers here are made up. */
const load = (name: string): ArrayBuffer => new Uint8Array(fs.readFileSync(path.resolve(__dirname, `../fixtures/redaction/${name}.pdf`))).buffer;
const empty: RedactionCheckReport = {
  leaks: [], visiblePersonal: [], pictureOnlyPages: [], pagesWithPictures: [], pageTexts: [], unreadablePages: [], pageCount: 1, hasSignature: false,
};

describe('containsWord', () => {
  it.each([
    ['Dear Ali, welcome', 'ali', true],
    ['Ali’s report', 'Ali', true],
    ['A l i Hassan', 'Ali', true],
    ['the quality of finality', 'ali', false],
    ['Alice', 'Ali', false],
    ['Salim   Example', 'salim example', true],
    ['call 9123 4567 now', '91234567', true],
    ['call ٩١٢٣٤٥٦٧ now', '91234567', true],
    ['OM81 0330 0000 0012 3456 789', '0330000000123456', true],
    ['إلى سالم المثال', 'سالم', true],
    ['هدية لسالم', 'سالم', true],
    ['والأستاذ علي', 'أستاذ', true],
    ['عَلِيّ هنا', 'علي', true],
    ['في الدراسات العليا', 'علي', false],
    ['anything', '  ', false],
  ])('%s / %s → %s', (text, word, expected) => { expect(containsWord(text)(word)).toBe(expected); });
});

it('splits what a person types on commas and lines, in both languages, once each', () => {
  expect(splitWords(' سالم، 91234567\nSalim Example, ,x; سالم')).toEqual(['سالم', '91234567', 'Salim Example']);
});

describe('looking for words in a checked file', () => {
  it('tells what is hidden, what is in plain sight and what is not there', async () => {
    const report = await checkRedaction(load('leak-black-box'), () => { /* no progress */ });
    const [name, other] = wordFinder(report, [])(['salim example', 'Nobody Here']);
    expect(name?.visible).toEqual([1]); // also written without a cover on page 1
    expect(name?.hidden).toEqual([2]);
    expect(other).toEqual({ word: 'Nobody Here', visible: [], inPictures: [], hidden: [], inFile: false });
  });

  it('finds words in the file details', async () => {
    const report = await checkRedaction(load('leak-file-extras'), () => { /* no progress */ });
    const words = report.leaks.filter((l) => l.pageIndex === null).map((l) => l.text.split(/\s+/)[0] ?? '');
    expect(words.length).toBeGreaterThan(0);
    expect(wordFinder(report, [])([words[0] ?? ''])[0]?.inFile).toBe(true);
  });

  it('finds words that only stand in a picture', () => {
    const report = { ...empty, pageTexts: ['Salim', ''] };
    const pictures = [{ page: 1, text: 'Salim' }, { page: 2, text: 'Name: SALIM' }];
    expect(wordFinder(report, pictures)(['Salim'])[0]).toMatchObject({ visible: [1], inPictures: [2] });
  });

  it('lists pages that have pictures, and none for pages with text only', async () => {
    const noProgress = (): void => { /* no progress */ };
    expect((await checkRedaction(load('leak-box-on-scan'), noProgress)).pagesWithPictures).toEqual([1]);
    expect((await checkRedaction(load('leak-black-box'), noProgress)).pagesWithPictures).toEqual([]);
  });

  it('keeps the text of the pages out of the saved report', async () => {
    const report = await checkRedaction(load('leak-black-box'), () => { /* no progress */ });
    expect(report.pageTexts.join(' ')).toContain('Salim Example');
    expect(buildRedactionReportText('a.pdf', report, false)).not.toContain('Salim');
  });
});

it('reports personal numbers in pictures only when the page does not already write them', () => {
  const report = { ...empty, pageTexts: ['write to a.person@example.com', ''] };
  const found = personalDataInPictures(report, [{ page: 1, text: 'a.person@example.com' }, { page: 2, text: 'mail b.person@example.com' }]);
  expect(found).toEqual([{ kind: 'email', count: 1, pages: [2] }]);
});

it('says when hidden text can also be read in a picture', () => {
  const leak = { text: 'Salim Example', level: 'danger' } as unknown as RedactionLeak;
  expect(leakSeenInPictures(leak, [{ page: 3, text: 'Signed: Salim  Example' }, { page: 4, text: 'nothing' }])).toEqual([3]);
  expect(leakSeenInPictures({ ...leak, level: 'review' }, [{ page: 3, text: 'Salim Example' }])).toEqual([]);
});
