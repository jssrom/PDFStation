import { describe, expect, it } from 'vitest';
import { PdfToolboxDomainError } from '@core/errors';
import { parseRangeExpression, resolveSplitGroups } from '@core/engines/structural/pageRangeParser';

describe('pageRangeParser', () => {
  it('parses mixed ranges, single pages, and "end" keyword into 0-based indices', () => {
    const result = parseRangeExpression('1-3, 7, 10-end', 12);
    expect(result).toEqual([
      [0, 1, 2],
      [6],
      [9, 10, 11],
    ]);
  });

  it('rejects reversed ranges, out-of-bounds pages, and malformed tokens', () => {
    expect(() => parseRangeExpression('5-2', 10)).toThrow(PdfToolboxDomainError);
    expect(() => parseRangeExpression('1-15', 10)).toThrow(PdfToolboxDomainError);
    expect(() => parseRangeExpression('abc', 10)).toThrow(PdfToolboxDomainError);
    expect(() => parseRangeExpression('   ', 10)).toThrow(PdfToolboxDomainError);
  });

  it('resolves every-n and extract-all split modes accurately', () => {
    expect(resolveSplitGroups({ kind: 'every-n', interval: 2 }, 5)).toEqual([
      [0, 1],
      [2, 3],
      [4],
    ]);
    expect(resolveSplitGroups({ kind: 'extract-all' }, 3)).toEqual([[0], [1], [2]]);
  });
});
