import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';

/**
 * Splits a page into blocks that are read one after the other. A title across the page, then two
 * columns, then a full-width footer gives four blocks: title, first column, second column, footer.
 * Arabic columns are read from the right. Tables and forms (short cells) are left alone, because
 * reading those column by column would take their rows apart.
 */

interface Box {
  readonly item: PdfJsTextItem;
  readonly x0: number;
  readonly x1: number;
  readonly y: number;
  readonly chars: number;
  readonly letters: number;
}

const ARABIC_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const HALF_GUTTER_PT = 5;
/** Printed papers leave 10 points or a little less between their columns; then more lines must agree. */
const NARROW_HALF_GUTTER_PT = 3.5;
const NARROW_MIN_ROWS = 8;
const MIN_ROWS = 4;
const MIN_CHARS_PER_LINE = 16;

function rowsOf(boxes: readonly Box[]): readonly (readonly Box[])[] {
  const rows: Box[][] = [];
  for (const box of [...boxes].sort((a, b) => b.y - a.y)) {
    const last = rows.at(-1);
    if (last?.[0] !== undefined && last[0].y - box.y <= 3) last.push(box);
    else rows.push([box]);
  }
  return rows;
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const left = (boxes: readonly Box[]): number => Math.min(...boxes.map((b) => b.x0));
const right = (boxes: readonly Box[]): number => Math.max(...boxes.map((b) => b.x1));

/** Lines of running text: most of them fill the column and hold more than a word or two. */
function looksLikeTextColumn(boxes: readonly Box[], span: number): boolean {
  const rows = rowsOf(boxes);
  const width = right(boxes) - left(boxes);
  if (rows.length < MIN_ROWS || width < span * 0.25) return false;
  const chars = boxes.reduce((n, b) => n + b.chars, 0) / rows.length;
  // Rows of numbers belong to the names beside them.
  if (boxes.reduce((n, b) => n + b.letters, 0) < chars * rows.length * 0.4) return false;
  return chars >= MIN_CHARS_PER_LINE && median(rows.map((r) => right(r) - left(r))) >= width * 0.55;
}

/**
 * Columns stand beside each other, so most lines of the shorter one are level with a line of the
 * other. Short English lines on the left between Arabic lines on the right each have a row of their
 * own: that is one column, whose lines start from different sides.
 */
function standSideBySide(a: readonly Box[], b: readonly Box[]): boolean {
  const heights = (boxes: readonly Box[]): readonly number[] => rowsOf(boxes).map((row) => row[0]?.y ?? 0);
  const [short, long] = [heights(a), heights(b)].sort((m, n) => m.length - n.length);
  if (short === undefined || long === undefined) return false;
  const pitch = median(long.slice(1).map((y, i) => (long[i] ?? y) - y));
  return short.filter((y) => long.some((o) => Math.abs(o - y) <= pitch * 0.6)).length >= short.length / 2;
}

/** Three or more pieces with clear gaps between them: a table row, not two columns of text. */
function isTableRow(row: readonly Box[]): boolean {
  const byX = [...row].sort((a, b) => a.x0 - b.x0);
  let pieces = 1;
  let end = byX[0]?.x1 ?? 0;
  for (const box of byX.slice(1)) {
    if (box.x0 - end > 14) pieces += 1;
    end = Math.max(end, box.x1);
  }
  return pieces >= 3;
}

interface Gutter { readonly from: number; readonly to: number; readonly l: readonly Box[]; readonly r: readonly Box[]; readonly score: number }

/** The empty strip with the most lines of text at both of its sides. */
function findGutter(rows: readonly (readonly Box[])[], minX: number, span: number, half: number, minRows: number): Gutter | null {
  let best: Gutter | null = null;
  for (let x = minX + span * 0.2; x <= minX + span * 0.8; x += half < 5 ? 1 : 3) {
    for (let from = 0; from < rows.length; ) {
      let to = from;
      while (to < rows.length && (rows[to] ?? []).every((b) => b.x1 <= x - half || b.x0 >= x + half)) to += 1;
      const next = to + 1;
      while (from < to && isTableRow(rows[from] ?? [])) from += 1;
      while (to > from && isTableRow(rows[to - 1] ?? [])) to -= 1;
      const band = rows.slice(from, to).flat();
      const l = band.filter((b) => b.x1 <= x);
      const r = band.filter((b) => b.x0 >= x);
      if (l.length > 0 && r.length > 0) {
        const lRows = rowsOf(l).length;
        const rRows = rowsOf(r).length;
        // Side by side, not one below the other.
        const overlap = Math.min(...[l, r].map((s) => Math.max(...s.map((b) => b.y)))) - Math.max(...[l, r].map((s) => Math.min(...s.map((b) => b.y))));
        const score = Math.min(lRows, rRows) * 1000 + (left(r) - right(l));
        if (overlap > 0 && Math.min(lRows, rRows) >= minRows && (best === null || score > best.score) && looksLikeTextColumn(l, span) && looksLikeTextColumn(r, span) && standSideBySide(l, r)) {
          best = { from, to, l, r, score };
        }
      }
      from = next;
    }
  }
  return best;
}

function split(boxes: readonly Box[], depth: number): readonly (readonly Box[])[] {
  const rows = rowsOf(boxes);
  if (depth > 6 || rows.length < MIN_ROWS) return [boxes];
  const minX = left(boxes);
  const span = right(boxes) - minX;
  if (span < 220) return [boxes];

  const wide = findGutter(rows, minX, span, HALF_GUTTER_PT, MIN_ROWS);
  const narrow = findGutter(rows, minX, span, NARROW_HALF_GUTTER_PT, NARROW_MIN_ROWS);
  // A wide strip that only a few short lines leave open says less than a narrow one down the page.
  const best = wide !== null && (narrow === null || wide.score + 2000 > narrow.score) ? wide : narrow;
  if (best === null) return [boxes];

  const inBand = [...best.l, ...best.r];
  const arabic = inBand.filter((b) => ARABIC_RX.test(b.item.str ?? '')).length >= inBand.length * 0.4;
  const [first, second] = arabic ? [best.r, best.l] : [best.l, best.r];
  const above = rows.slice(0, best.from).flat();
  const below = rows.slice(best.to).flat();
  return [above, first, second, below].filter((b) => b.length > 0).flatMap((b) => split(b, depth + 1));
}

export function splitIntoReadingBlocks(items: readonly PdfJsTextItem[]): readonly (readonly PdfJsTextItem[])[] {
  const boxes: Box[] = [];
  let unmeasured = 0;
  for (const item of items) {
    const text = (item.str ?? '').trim();
    const x0 = item.transform?.[4];
    const y = item.transform?.[5];
    if (text.length === 0 || x0 === undefined || y === undefined) continue;
    const width = typeof item.width === 'number' ? item.width : 0;
    if (width <= 0) unmeasured += 1;
    boxes.push({ item, x0, x1: x0 + Math.max(0, width), y, chars: text.length, letters: text.replace(/[^\p{L}\p{M}\uFFFD]/gu, '').length });
  }
  // Without real widths nothing ever reaches across the page, so every page would look like columns.
  if (boxes.length === 0 || unmeasured > boxes.length * 0.2) return [items];
  const blocks = split(boxes, 0);
  return blocks.length <= 1 ? [items] : blocks.map((b) => b.map((x) => x.item));
}
