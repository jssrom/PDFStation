import { describe, expect, it } from 'vitest';
import type { PageTextLine } from '@core/types.pageWork';
import { lineAt, selectText } from '@core/utils/pageSelection';

/** Words side by side, each 0.1 wide, from the reading side. */
function line(y: number, rtl: boolean, words: readonly string[]): PageTextLine {
  return {
    rtl, x: rtl ? 0.9 - words.length * 0.1 : 0.1, y, w: words.length * 0.1, h: 0.02,
    words: words.map((text, i) => ({ text, x: rtl ? 0.8 - i * 0.1 : 0.1 + i * 0.1, y, w: 0.095, h: 0.02 })),
  };
}
const ENGLISH = [line(0.1, false, ['One', 'two', 'three', 'four']), line(0.15, false, ['five', 'six', 'seven']), line(0.2, false, ['eight', 'nine', 'ten'])];
const ARABIC = [line(0.1, true, ['واحد', 'اثنان', 'ثلاثة', 'أربعة']), line(0.15, true, ['خمسة', 'ستة', 'سبعة'])];

describe('choosing words on a page', () => {
  it('takes whole words between two points of one line, in either direction', () => {
    expect(selectText(ENGLISH, [0.22, 0.11], [0.35, 0.11]).text).toBe('two three');
    expect(selectText(ENGLISH, [0.35, 0.11], [0.22, 0.11]).text).toBe('two three');
  });

  it('takes the word under a tap', () => {
    expect(selectText(ENGLISH, [0.25, 0.155], [0.25, 0.155]).text).toBe('six');
  });

  it('goes on to the end of the first line and from the start of the last one', () => {
    const picked = selectText(ENGLISH, [0.32, 0.11], [0.15, 0.21]);
    expect(picked.text).toBe('three four five six seven eight');
    expect(picked.boxes).toHaveLength(3);
    // Drawn upwards, the same words are meant.
    expect(selectText(ENGLISH, [0.15, 0.21], [0.32, 0.11]).text).toBe(picked.text);
  });

  it('reads Arabic lines from the right', () => {
    expect(selectText(ARABIC, [0.65, 0.11], [0.75, 0.16]).text).toBe('ثلاثة أربعة خمسة ستة');
  });

  it('says when there is no text at the point', () => {
    expect(lineAt(ENGLISH, [0.5, 0.6])).toBe(-1);
    expect(selectText(ENGLISH, [0.5, 0.6], [0.6, 0.7]).boxes).toEqual([]);
  });
});
