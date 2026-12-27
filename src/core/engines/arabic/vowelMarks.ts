import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';

/**
 * pdf.js hands over a vowel mark that stands a little higher or lower than its line as a piece of its
 * own. Read by its place, "أولاً، ثم" then became "أولا، ً ثم", and the pieces of the word next to it came
 * apart. Every mark goes back to the letter it stands on.
 */

const ONLY_MARKS_RX = /^\s*[\u064B-\u065F\u0670]+\s*$/;
const ENDS_IN_LETTER_RX = /[\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u0750-\u077F\u08A0-\u08C9\uFB50-\uFDFF\uFE70-\uFEFC][\u064B-\u065F\u0670]*\s*$/;

const placeOf = (it: PdfJsTextItem): readonly [number, number, number] => [it.transform?.[4] ?? 0, it.transform?.[5] ?? 0, Math.hypot(it.transform?.[2] ?? 0, it.transform?.[3] ?? 12)];

export function marksOnLetters(items: readonly PdfJsTextItem[]): readonly PdfJsTextItem[] {
  const isMark = (it: PdfJsTextItem): boolean => ONLY_MARKS_RX.test(it.str ?? '');
  if (!items.some(isMark)) return items;
  const hosts = items.filter((it) => ENDS_IN_LETTER_RX.test(it.str ?? '') && !isMark(it));
  // Fonts without widths say nothing about where a word ends; their marks stay where they are.
  if (hosts.some((it) => !((it.width ?? 0) > 0))) return items;
  const own = new Map<PdfJsTextItem, string>();
  const placed = new Set<PdfJsTextItem>();
  for (const mark of items) {
    if (!isMark(mark)) continue;
    const [x, y, size] = placeOf(mark);
    let [best, away] = [undefined as PdfJsTextItem | undefined, size * 0.5];
    for (const host of hosts) {
      const [hx, hy] = placeOf(host);
      // It belongs to the last letter of its piece, and that is the one at the left end.
      const distance = Math.abs(hx - x) + Math.abs(hy - y) * 0.05;
      if (Math.abs(hy - y) < size * 0.75 && distance < away) [best, away] = [host, distance];
    }
    if (best === undefined) continue;
    own.set(best, `${own.get(best) ?? ''}${(mark.str ?? '').trim()}`);
    placed.add(mark);
  }
  return items.flatMap((it) => {
    if (placed.has(it)) return [];
    const more = own.get(it);
    return [more === undefined ? it : { ...it, str: `${(it.str ?? '').trimEnd()}${more}` }];
  });
}
