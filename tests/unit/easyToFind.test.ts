import { describe, expect, it } from 'vitest';
import { TOOL_JOB_GROUPS, TOOL_REGISTRY } from '@core/registry/toolRegistry';
import { readSetup } from '@core/utils/searchSetup';

describe('a search that sets the tool up', () => {
  it.each([
    ['under 2 MB', 'compress-target-size', { kind: 'size', megabytes: 2 }],
    ['make it less than 1.5mb', 'compress-target-size', { kind: 'size', megabytes: 1.5 }],
    ['500 kb', 'compress-target-size', { kind: 'size', megabytes: 0.5 }],
    ['أقل من ٢ ميجا', 'compress-target-size', { kind: 'size', megabytes: 2 }],
    ['تحت 300 كيلوبايت', 'compress-target-size', { kind: 'size', megabytes: 0.3 }],
    ['pages 3-5', 'split', { kind: 'pages', range: '3-5' }],
    ['pages 1, 4 and 7 to 9', 'split', { kind: 'pages', range: '1, 4, 7-9' }],
    ['الصفحات من ٣ إلى ٥', 'split', { kind: 'pages', range: '3-5' }],
    ['صفحة 7', 'split', { kind: 'pages', range: '7' }],
    ['4 on a page', 'nup-handout', { kind: 'per-sheet', count: 4 }],
    ['6 slides per page', 'nup-handout', { kind: 'per-sheet', count: 6 }],
    ['٤ شرائح في الصفحة', 'nup-handout', { kind: 'per-sheet', count: 4 }],
  ])('%s', (query, tool, settings) => { expect(readSetup(query)).toMatchObject({ tool, settings }); });

  it.each(['merge', 'pages', 'a4', 'mp3 player', '2 files', 'دمج', '', 'page numbers', '3 on a page'])('"%s" is an ordinary search', (query) => {
    expect(readSetup(query)).toBeNull();
  });
});

it('everyday jobs come first in the menu, and the print shop last', () => {
  expect(TOOL_JOB_GROUPS[0]?.id).toBe('combine-split');
  expect(TOOL_JOB_GROUPS.at(-1)?.id).toBe('print-studio');
});

it('names in the menu use everyday words, and no two are the same', () => {
  const menu = TOOL_REGISTRY.filter((t) => t.foldedInto === undefined);
  for (const t of menu) {
    expect(t.nameEn).not.toMatch(/preflight|metadata|pipeline|normalize|imposition|OMR|rubric|perspective|embedded|step-and-repeat/i);
    expect(t.nameEn.length).toBeLessThanOrEqual(42);
  }
  for (const key of ['nameEn', 'nameAr'] as const) expect(new Set(menu.map((t) => t[key])).size).toBe(menu.length);
});
