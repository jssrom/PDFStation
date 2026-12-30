import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { splitIntoReadingBlocks } from '../campus/columnLayout';
import { heightOf, widthOf, type Box } from './boxes';
import { groupLinesIntoParagraphs, isRtlText, joinText, linesWithMetrics, measurePage, type OfficeParagraph } from './textLines';

/** The things of a page one after the other, as people read them: paragraphs, tables and pictures. */

export type FlowPart<T> =
  | { readonly kind: 'text'; readonly paragraph: OfficeParagraph }
  | { readonly kind: 'thing'; readonly thing: T };

export function flowOfPage<T>(
  items: readonly PdfJsTextItem[],
  things: readonly { readonly box: Box; readonly thing: T }[],
  page: { readonly width: number; readonly height: number; /** Every word, those in tables too. */ readonly items: readonly PdfJsTextItem[] },
): readonly FlowPart<T>[] {
  // A table or a picture stands in the reading order as lines of its own width would.
  const letter = isRtlText(items.map((it) => it.str ?? '').join('').slice(0, 2000)) ? 'ا' : 'a';
  const stands = new Map<PdfJsTextItem, number>();
  things.forEach(({ box }, i) => {
    const rows = Math.max(1, Math.min(60, Math.floor(heightOf(box) / 14)));
    for (let row = 0; row < rows; row += 1) {
      stands.set({ str: letter.repeat(40), width: Math.max(1, widthOf(box)), transform: [10, 0, 0, 10, box.x0, page.height - box.y0 - row * 14] }, i);
    }
  });
  const blocks = splitIntoReadingBlocks([...items, ...stands.keys()]);
  const measures = measurePage(linesWithMetrics(page.items), page.width);
  const placed = new Set<number>();
  const out: FlowPart<T>[] = [];
  for (const block of blocks) {
    const parts: { readonly y: number; readonly part: FlowPart<T> }[] = [];
    for (const item of block) {
      const i = stands.get(item);
      const found = i === undefined ? undefined : things[i];
      if (i === undefined || found === undefined || placed.has(i)) continue;
      placed.add(i);
      parts.push({ y: page.height - found.box.y0, part: { kind: 'thing', thing: found.thing } });
    }
    const lines = linesWithMetrics(block.filter((it) => !stands.has(it)));
    // Lines above and below a table or picture are never one paragraph.
    const cuts = parts.map((p) => p.y).sort((a, b) => b - a);
    for (let n = 0; n <= cuts.length; n += 1) {
      const between = lines.filter((l) => cuts.filter((y) => l.y < y).length === n);
      for (const paragraph of groupLinesIntoParagraphs(between, measures)) parts.push({ y: paragraph.y ?? 0, part: { kind: 'text', paragraph } });
    }
    const [next, ...rest] = parts.sort((a, b) => b.y - a.y).map((p) => p.part);
    if (next === undefined) continue;
    const last = out.at(-1);
    // A sentence that runs on into the next column.
    if (last?.kind === 'text' && next.kind === 'text' && last.paragraph.heading === 0 && next.paragraph.heading === 0
      && last.paragraph.rtl === next.paragraph.rtl && /\p{L}/u.test(next.paragraph.text) && !/[.!?؟:؛)\]»"”\u06D4]$/.test(last.paragraph.text)) {
      out[out.length - 1] = { kind: 'text', paragraph: { ...last.paragraph, text: joinText(last.paragraph.text, next.paragraph.text) } };
    } else out.push(next);
    out.push(...rest);
  }
  return out;
}
