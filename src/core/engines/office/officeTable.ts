import { middleIn, middleValue, type Box } from './boxes';
import type { FoundCell, FoundTable } from './tableFinder';
import { boxOfItem } from './textStyles';
import { groupLinesIntoParagraphs, linesWithMetrics, measurePage } from './textLines';

/** A table with its text, ready to be written. Columns are counted from the side people start reading. */
export interface OfficeCell {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly paragraphs: readonly { readonly text: string; readonly rtl: boolean }[];
  readonly bold: boolean;
}
export interface OfficeTable {
  readonly box: Box;
  readonly rows: number;
  /** Widths and heights in points. A column is never narrower than its longest line of text. */
  readonly widths: readonly number[];
  readonly heights: readonly number[];
  readonly rtl: boolean;
  readonly lines: FoundTable['lines'];
  /** Which side of its column the text stands on. */
  readonly sides: readonly ('left' | 'center' | 'right')[];
  readonly cells: readonly OfficeCell[];
}

const spread = (values: readonly number[]): number => {
  const middle = middleValue(values);
  return values.reduce((sum, v) => sum + Math.min(20, Math.abs(v - middle)), 0) / Math.max(1, values.length);
};

function sideOf(cells: readonly FoundCell[], pageHeight: number, rtl: boolean): 'left' | 'center' | 'right' {
  const start = rtl ? 'right' : 'left';
  const boxes = cells.filter((c) => c.colSpan === 1 && c.items.length > 0).map((c) => c.items.map((it) => boxOfItem(it, pageHeight))).map((b) => ({ x0: Math.min(...b.map((o) => o.x0)), x1: Math.max(...b.map((o) => o.x1)) }));
  if (boxes.length < 2) return start;
  const [left, middle, right] = [spread(boxes.map((b) => b.x0)), spread(boxes.map((b) => (b.x0 + b.x1) / 2)), spread(boxes.map((b) => b.x1))];
  const least = Math.min(left, middle, right);
  if ((rtl ? right : left) <= least + 0.6) return start;
  return middle <= least + 0.3 ? 'center' : right <= left ? 'right' : 'left';
}

export function writeTable(t: FoundTable, page: { readonly width: number; readonly height: number }): OfficeTable {
  const count = t.edges.length - 1;
  const needed = new Array<number>(count).fill(0);
  const sides = needed.map((_, col) => sideOf(t.cells.filter((c) => c.col === col), page.height, t.rtl));
  const order = <T>(list: readonly T[]): readonly T[] => (t.rtl ? [...list].reverse() : list);
  const cells = t.cells.map((c): OfficeCell => {
    const lines = linesWithMetrics(c.items);
    // A little more than the text needs, because the font of the new file can be wider.
    if (c.colSpan === 1) needed[c.col] = Math.max(needed[c.col] ?? 0, ...lines.map((l) => (l.x1 - l.x0) * 1.06 + 12));
    const paragraphs = lines.length === 0 ? [] : groupLinesIntoParagraphs(lines, { ...measurePage(lines, page.width), boldStandsOut: false });
    return {
      row: c.row, rowSpan: c.rowSpan, colSpan: c.colSpan, col: t.rtl ? count - c.col - c.colSpan : c.col,
      paragraphs: paragraphs.map(({ text, rtl }) => ({ text, rtl })), bold: lines.length > 0 && lines.every((l) => l.bold),
    };
  });
  const widths = needed.map((least, i) => Math.max(least, (t.edges[i + 1] ?? 0) - (t.edges[i] ?? 0)));
  return { box: t.box, heights: t.heights, rows: t.rows, widths: order(widths), rtl: t.rtl, lines: t.lines, sides: order(sides), cells: cells.sort((a, b) => a.row - b.row || a.col - b.col) };
}

/** Rows of plain text, for a preview and for CSV. */
export function rowsOfTable(t: OfficeTable): readonly (readonly string[])[] {
  const rows = Array.from({ length: t.rows }, () => new Array<string>(t.widths.length).fill(''));
  for (const c of t.cells) {
    const row = rows[c.row];
    if (row !== undefined) row[c.col] = c.paragraphs.map((p) => p.text).join('\n');
  }
  return rows;
}

export const holdsMiddle = (t: { readonly box: Box }, box: Box): boolean => middleIn(box, t.box);
