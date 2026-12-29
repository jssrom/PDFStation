import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import type { FormDrawing, Rule } from '../everyday/pageLayoutReader';
import { findCells } from '../everyday/formFieldFinder';
import { areaOf, around, middleIn, middleValue, shared, touches, widthOf, type Box } from './boxes';
import { boxOfItem } from './textStyles';

/**
 * Finds the tables of a page: those drawn with lines, those with lines only between the rows, and
 * those that are only words standing under each other. Columns are counted from the left; `rtl`
 * says that people read them from the right.
 */

export interface FoundCell {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  /** Where a cell closed by lines stands. */
  readonly box?: Box;
  readonly items: readonly PdfJsTextItem[];
}
export interface FoundTable {
  readonly box: Box;
  readonly rows: number;
  /** Where the columns begin and end: one more than there are columns. */
  readonly edges: readonly number[];
  /** Height of every row, where lines close the rows. */
  readonly heights: readonly number[];
  /** Lines around every cell, only between the rows, or none at all. */
  readonly lines: 'all' | 'rows' | 'none';
  readonly rtl: boolean;
  readonly cells: readonly FoundCell[];
}

const ARABIC_RX = /[\u0620-\u064A\u066E-\u06D3\uFB50-\uFDFF\uFE70-\uFEFC]/;
const MOST_CELLS = 20_000;
const textOf = (item: PdfJsTextItem): string => (item.str ?? '').trim();

/** Arabic words in the first or the last column decide which side a table is read from. */
function readFromRight(cells: readonly FoundCell[]): boolean {
  const worded = cells.map((c) => c.items.map(textOf).join(' ')).filter((t) => /\p{L}{2}/u.test(t));
  return worded.length > 0 && worded.filter((t) => ARABIC_RX.test(t)).length >= worded.length * 0.5;
}

/** Values that lie close together become one. */
function gather(values: readonly number[], near: number): readonly number[] {
  const out: number[][] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last?.[0] !== undefined && v - last[0] <= near) last.push(v);
    else out.push([v]);
  }
  return out.map((group) => group.reduce((a, b) => a + b, 0) / group.length);
}

const nearest = (edges: readonly number[], v: number): number => {
  let best = 0;
  edges.forEach((e, i) => { if (Math.abs(e - v) < Math.abs((edges[best] ?? Infinity) - v)) best = i; });
  return best;
};

/** A stretch of text that runs over a column line is cut at the space nearest to it. */
export function cutAtColumns(item: PdfJsTextItem, inner: readonly number[], pageHeight: number): readonly PdfJsTextItem[] {
  const box = boxOfItem(item, pageHeight);
  const crossing = inner.filter((x) => x > box.x0 + 3 && x < box.x1 - 3);
  const text = item.str ?? '';
  if (crossing.length === 0 || !/\S\s+\S/.test(text)) return [item];
  const rtl = ARABIC_RX.test(text);
  const each = widthOf(box) / Math.max(1, text.length);
  const pieces: { text: string; from: number; to: number; column: number }[] = [];
  for (const word of text.matchAll(/\S+/g)) {
    const [from, to] = [word.index, word.index + word[0].length];
    const middle = ((from + to) / 2) * each;
    const x = rtl ? box.x1 - middle : box.x0 + middle;
    const column = crossing.filter((edge) => edge < x).length;
    const last = pieces.at(-1);
    if (last?.column === column) { last.text = text.slice(last.from, to); last.to = to; }
    else pieces.push({ text: word[0], from, to, column });
  }
  if (pieces.length < 2) return [item];
  return pieces.map((p) => {
    const tr = [...(item.transform ?? [1, 0, 0, 1, 0, 0])];
    tr[4] = rtl ? box.x1 - p.to * each : box.x0 + p.from * each;
    return { ...item, str: p.text, width: (p.to - p.from) * each, transform: tr };
  });
}

/** Tables without lines at their sides get them, so that their outer cells are closed. */
function closeSides(d: FormDrawing): readonly Rule[] {
  const groups: { from: number; to: number; rules: Rule[] }[] = [];
  for (const rule of d.across) {
    if (rule.to - rule.from < 60) continue;
    const group = groups.find((g) => Math.abs(g.from - rule.from) < 3 && Math.abs(g.to - rule.to) < 3);
    if (group === undefined) groups.push({ from: rule.from, to: rule.to, rules: [rule] });
    else group.rules.push(rule);
  }
  const added: Rule[] = [];
  for (const g of groups) {
    const heights = g.rules.map((r) => r.at).sort((a, b) => a - b);
    for (let i = 1; i < heights.length; i += 1) {
      const [top, bottom] = [heights[i - 1] ?? 0, heights[i] ?? 0];
      const inside = d.down.some((v) => v.at > g.from + 6 && v.at < g.to - 6 && v.from <= top + 3 && v.to >= bottom - 3);
      if (!inside) continue;
      for (const at of [g.from, g.to]) if (!d.down.some((v) => Math.abs(v.at - at) < 4 && v.from <= top + 3 && v.to >= bottom - 3)) added.push({ at, from: top, to: bottom });
    }
  }
  return added;
}

/** Tables whose cells are closed by lines. */
export function findRuledTables(d: FormDrawing, items: readonly PdfJsTextItem[]): readonly FoundTable[] {
  const drawing: FormDrawing = { ...d, down: [...d.down, ...closeSides(d)] };
  const all = findCells(drawing);
  if (all.length > MOST_CELLS) return [];
  // A frame around a table, or around the page, is not a cell of it.
  const cells = all.filter((c) => !all.some((o) => o !== c && areaOf(o) < areaOf(c) * 0.95 && middleIn(o, c)));
  const groups: Box[][] = [];
  for (const cell of cells) {
    const joined = groups.filter((g) => g.some((o) => touches(o, cell, 3) && (shared(o.x0, o.x1, cell.x0, cell.x1) > 3 || shared(o.y0, o.y1, cell.y0, cell.y1) > 3)));
    const group = [cell, ...joined.flat()];
    for (const g of joined) groups.splice(groups.indexOf(g), 1);
    groups.push(group);
  }
  const tables: FoundTable[] = [];
  for (const group of groups) {
    const xs = gather(group.flatMap((c) => [c.x0, c.x1]), 3);
    const ys = gather(group.flatMap((c) => [c.y0, c.y1]), 3);
    const [cols, rows] = [xs.length - 1, ys.length - 1];
    if (group.length < 2 || cols * rows > MOST_CELLS) continue;
    const box = around(group);
    const own = items.filter((it) => middleIn(boxOfItem(it, d.height), box)).flatMap((it) => cutAtColumns(it, xs.slice(1, -1), d.height));
    interface Placed extends FoundCell { readonly box: Box; readonly items: PdfJsTextItem[] }
    const placed: Placed[] = [];
    const at = new Map<number, Placed>();
    // Small cells first: with double lines the same cell is closed two or three times.
    for (const c of [...group].sort((a, b) => areaOf(a) - areaOf(b))) {
      const [col, row] = [nearest(xs, c.x0), nearest(ys, c.y0)];
      const cell: Placed = { row, col, box: c, colSpan: Math.max(1, nearest(xs, c.x1) - col), rowSpan: Math.max(1, nearest(ys, c.y1) - row), items: [] };
      const spots: number[] = [];
      for (let r = row; r < Math.min(rows, row + cell.rowSpan); r += 1) for (let k = col; k < Math.min(cols, col + cell.colSpan); k += 1) spots.push(r * cols + k);
      if (spots.length === 0 || spots.some((s) => at.has(s))) continue;
      placed.push(cell);
      for (const s of spots) at.set(s, cell);
    }
    // Where a line is missing no cell is closed, but the place in the table is there.
    for (let r = 0; r < rows; r += 1) for (let k = 0; k < cols; k += 1) {
      if (at.has(r * cols + k)) continue;
      const cell: Placed = { row: r, col: k, rowSpan: 1, colSpan: 1, box: { x0: xs[k] ?? 0, x1: xs[k + 1] ?? 0, y0: ys[r] ?? 0, y1: ys[r + 1] ?? 0 }, items: [] };
      placed.push(cell);
      at.set(r * cols + k, cell);
    }
    for (const it of own) {
      const b = boxOfItem(it, d.height);
      const [x, y] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      const [col, row] = [xs.slice(1, -1).filter((e) => e < x).length, ys.slice(1, -1).filter((e) => e < y).length];
      at.get(row * cols + col)?.items.push(it);
    }
    const found: readonly FoundCell[] = placed;
    const filled = found.filter((c) => c.items.length > 0).length;
    // Boxes for single letters, a sheet of squares and a decorated frame have next to no text.
    if (filled < 2 || filled < found.length * 0.12) continue;
    const table: FoundTable = { box, rows, edges: xs, heights: ys.slice(1).map((y, i) => y - (ys[i] ?? 0)), lines: 'all', rtl: readFromRight(found), cells: found };
    tables.push(splitCrowdedCells(table, ys, d.height));
  }
  return tables;
}

/** A value of a table: a number, a percentage, a dash for nothing. Such things never wrap to the next line. */
const VALUE_RX = /^(?=.*[\d\u0660-\u0669\u2013\u2014-])[\d\u0660-\u0669\s.,:%()+*<>$€£±/\u066A-\u066C\u2212\u2013\u2014-]{1,24}$/;
const isValue = (items: readonly PdfJsTextItem[]): boolean => VALUE_RX.test(items.map(textOf).join(' ').trim());

/**
 * Many tables have lines only around their heading and their total, and one line down the middle.
 * A cell closed by those lines then holds a whole block of numbers. Numbers under each other and
 * numbers beside each other are cells of their own.
 */
function splitCrowdedCells(t: FoundTable, ys: readonly number[], pageHeight: number): FoundTable {
  const cols = t.edges.length - 1;
  const cellRows = t.cells.map((c) => ({ cell: c, rows: piecesInRows(c.items, pageHeight) }));
  // New columns: empty strips inside a column, with numbers at one side of them in two rows or more.
  const edges: number[] = [t.edges[0] ?? 0];
  for (let k = 0; k < cols; k += 1) {
    const rows = cellRows.filter(({ cell }) => cell.col === k && cell.colSpan === 1).flatMap((c) => c.rows);
    const crowded = rows.filter((r) => r.pieces.length > 1 && r.pieces.some((p) => isValue(p.items)));
    if (crowded.length >= 2 && crowded.length >= rows.length * 0.3) edges.push(...columnEdges(rows).slice(1, -1));
    edges.push(t.edges[k + 1] ?? 0);
  }
  const inner = edges.slice(1, -1);
  const columnAt = (p: Box): number => inner.filter((e) => e < (p.x0 + p.x1) / 2).length;
  // New rows: where a column has one number under another.
  const bands: { readonly top: number; readonly starts: readonly number[] }[] = [];
  for (let r = 0; r < t.rows; r += 1) {
    const lines = cellRows.filter(({ cell }) => cell.row === r && cell.rowSpan === 1).flatMap((c) => c.rows);
    const byColumn = new Map<number, Piece[]>();
    for (const p of lines.flatMap((l) => l.pieces)) byColumn.set(columnAt(p), [...(byColumn.get(columnAt(p)) ?? []), p]);
    const stacked = [...byColumn.values()].filter((own) => own.length >= 2 && own.filter((p) => isValue(p.items)).length >= Math.max(2, own.length * 0.7));
    const top = ys[r] ?? 0;
    if (stacked.length === 0) { bands.push({ top, starts: [] }); continue; }
    const size = middleValue(lines.map((l) => l.size));
    const heights = gather(stacked.flat().map((p) => p.y1), size * 0.4);
    const pitch = middleValue(heights.slice(1).map((y, i) => y - (heights[i] ?? 0)));
    const starts = [...heights];
    // A line of words between the numbers names the rows under it, unless it is a wrapped name.
    for (const line of [...lines].sort((a, b) => a.y1 - b.y1)) {
      const before = Math.max(-Infinity, ...starts.filter((y) => y < line.y1 - size * 0.4));
      if (starts.some((y) => Math.abs(y - line.y1) <= size * 0.4)) continue;
      if (line.y1 - before > pitch * 0.85) starts.push(line.y1);
    }
    bands.push({ top, starts: starts.sort((a, b) => a - b).map((y) => y - size * 0.75) });
  }
  // Rows without lines between their columns: the heading shows where the columns are.
  const open = cellRows.filter(({ cell, rows }) => cell.colSpan > 1 && rows.some((r) => new Set(r.pieces.map(columnAt)).size > 1)).length;
  if (edges.length === t.edges.length && bands.every((b) => b.starts.length < 2) && open === 0) return t;

  const firstRow: number[] = [];
  let rows = 0;
  for (const band of bands) { firstRow.push(rows); rows += Math.max(1, band.starts.length); }
  firstRow.push(rows);
  const cells: FoundCell[] = [];
  for (const { cell, rows: lines } of cellRows) {
    const [from, to] = [nearest(edges, t.edges[cell.col] ?? 0), nearest(edges, t.edges[cell.col + cell.colSpan] ?? 0)];
    const row = firstRow[cell.row] ?? 0;
    const starts = cell.rowSpan === 1 ? (bands[cell.row]?.starts ?? []) : [];
    const split = starts.length > 1;
    const pieces = lines.flatMap((l) => l.pieces);
    const apart = to - from > 1 && lines.some((l) => new Set(l.pieces.map(columnAt)).size > 1);
    if (!split && !apart) {
      cells.push({ row, col: from, rowSpan: (firstRow[cell.row + cell.rowSpan] ?? rows) - row, colSpan: to - from, items: cell.items });
      continue;
    }
    const own = new Map<string, PdfJsTextItem[]>();
    for (const p of pieces) {
      const down = split ? Math.max(0, starts.filter((y) => y < p.y1).length - 1) : 0;
      const key = `${String(row + down)}|${String(columnAt(p))}`;
      own.set(key, [...(own.get(key) ?? []), ...p.items]);
    }
    for (let r = row; r < (split ? row + starts.length : row + 1); r += 1) for (let k = from; k < to; k += 1) {
      cells.push({ row: r, col: k, rowSpan: split ? 1 : (firstRow[cell.row + cell.rowSpan] ?? rows) - row, colSpan: 1, items: own.get(`${String(r)}|${String(k)}`) ?? [] });
    }
  }
  return { ...t, rows, edges, heights: [], cells };
}

interface Piece extends Box { readonly items: readonly PdfJsTextItem[]; readonly size: number }
interface Row { readonly pieces: readonly Piece[]; readonly y0: number; readonly y1: number; readonly size: number }

/**
 * "0.95 ........ 272 288 304" is one piece of text to pdf.js. The dots only lead the eye, and numbers
 * with a space between them are values of their own ("12 345" with a space for the thousands is not).
 */
function cutValues(item: PdfJsTextItem, pageHeight: number): readonly PdfJsTextItem[] {
  const text = item.str ?? '';
  const leader = /[.\u2026_]{4,}|(?:[.\u2026] ){4,}/.test(text);
  const values = /\d\S*\s+\S*\d/.test(text) && VALUE_RX.test(text.slice(0, 24)) && text.trim().split(/\s+/).every((w) => VALUE_RX.test(w)) && !/^\+|^\d{1,3}(?: \d{3})+$/.test(text.trim());
  if (!leader && !values) return [item];
  const box = boxOfItem(item, pageHeight);
  const each = widthOf(box) / Math.max(1, text.length);
  const rtl = ARABIC_RX.test(text);
  const parts = leader ? text.matchAll(/(?:(?![.\u2026_]{4,}|(?:[.\u2026] ){4,}).)+/g) : text.matchAll(/\S+/g);
  return [...parts].flatMap((m): readonly PdfJsTextItem[] => {
    const str = m[0].trim().replace(/^[.\u2026_\s]+(?=\D|$)|[.\u2026_\s]+$/g, '');
    if (str.length === 0) return [];
    const from = m.index + m[0].indexOf(str);
    const tr = [...(item.transform ?? [1, 0, 0, 1, 0, 0])];
    tr[4] = rtl ? box.x1 - (from + str.length) * each : box.x0 + from * each;
    return [{ ...item, str, width: str.length * each, transform: tr }];
  });
}

/** Lines of text, each cut into pieces where there is a clear gap. */
export function piecesInRows(items: readonly PdfJsTextItem[], pageHeight: number): readonly Row[] {
  const boxes = items.flatMap((it) => cutValues(it, pageHeight)).filter((it) => textOf(it).length > 0).map((it) => {
    const tr = it.transform ?? [];
    return { ...boxOfItem(it, pageHeight), items: [it], size: Math.hypot(tr[2] ?? 0, tr[3] ?? 0) || 12 };
  }).sort((a, b) => a.y1 - b.y1);
  const lines: Piece[][] = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    const first = last?.[0];
    if (last !== undefined && first !== undefined && Math.abs(first.y1 - box.y1) <= Math.max(2, Math.min(first.size, box.size) * 0.35)) last.push(box);
    else lines.push([box]);
  }
  return lines.map((line) => {
    const pieces: Piece[] = [];
    for (const p of [...line].sort((a, b) => a.x0 - b.x0)) {
      const last = pieces.at(-1);
      const values = last !== undefined && isValue(p.items) && isValue(last.items);
      if (last !== undefined && p.x0 - last.x1 < (values ? Math.min(p.size, last.size) * 0.4 : Math.max(5, Math.min(p.size, last.size) * 0.75))) {
        pieces[pieces.length - 1] = { ...around([last, p]), items: [...last.items, ...p.items], size: Math.max(last.size, p.size) };
      } else pieces.push(p);
    }
    return { pieces, y0: Math.min(...pieces.map((p) => p.y0)), y1: Math.max(...pieces.map((p) => p.y1)), size: Math.max(...pieces.map((p) => p.size)) };
  });
}

/** The empty strips that run down between the columns. A few long cells (a title) may lie across them. */
function columnEdges(rows: readonly Row[]): readonly number[] {
  const pieces = rows.flatMap((r) => r.pieces);
  const x0 = Math.min(...pieces.map((p) => p.x0));
  const x1 = Math.max(...pieces.map((p) => p.x1));
  const most = Math.floor(rows.length * 0.12);
  const steps = Math.ceil(x1 - x0);
  const covered = new Array<number>(steps + 1).fill(0);
  for (const p of pieces) for (let x = Math.max(0, Math.floor(p.x0 - x0)); x < Math.min(steps, Math.ceil(p.x1 - x0)); x += 1) covered[x] = (covered[x] ?? 0) + 1;
  const edges: number[] = [x0];
  let from = -1;
  for (let x = 0; x <= steps; x += 1) {
    const free = x < steps && (covered[x] ?? 0) <= most;
    if (free && from < 0) from = x;
    if (!free && from >= 0) {
      if (from > 0 && x - from >= 4) edges.push(x0 + (from + x) / 2);
      from = -1;
    }
  }
  return [...edges, x1];
}

/** Text over or under a table, further away than its rows are from each other, is not a row of it. */
function trimRows(rows: readonly Row[], lines: readonly number[]): readonly Row[] {
  const gapAfter = (list: readonly Row[], i: number): number => (list[i + 1]?.y1 ?? 0) - (list[i]?.y1 ?? 0);
  const most = Math.max(...rows.map((r) => r.pieces.length));
  let out = rows;
  while (out.length > 2) {
    const usual = middleValue(out.slice(1).map((_, i) => gapAfter(out, i)));
    const [first, second, last, before] = [out[0], out[1], out.at(-1), out.at(-2)];
    if (first === undefined || second === undefined || last === undefined || before === undefined) break;
    const [topLine, bottomLine] = [Math.min(...lines), Math.max(...lines)];
    const lineUnderFirst = lines.length > 0 && topLine > first.y1 - 3 && topLine < second.y0 + 3;
    const farTop = gapAfter(out, 0) > usual * 1.3 && gapAfter(out, 0) > first.size * 1.7 && !lineUnderFirst;
    const farBottom = gapAfter(out, out.length - 2) > usual * 1.3 && gapAfter(out, out.length - 2) > last.size * 1.7 && !(lines.length > 0 && bottomLine > last.y1 - 3);
    if (farTop && first.pieces.length < most) out = out.slice(1);
    else if (farBottom && last.pieces.length < most) out = out.slice(0, -1);
    else break;
  }
  return out;
}

/** Rows between two lines across the page belong together, and so does a line that only goes on. */
function joinRows(rows: readonly Row[], edges: readonly number[], lines: readonly number[], rtl: boolean): readonly (readonly Row[])[] {
  const top = rows[0]?.y0 ?? 0;
  const bottom = rows.at(-1)?.y1 ?? 0;
  const inner = lines.filter((y) => y > top + 2 && y < bottom - 2);
  if (inner.length >= 3 && inner.length >= rows.length * 0.3) {
    const bands = new Map<number, Row[]>();
    let extra = 0;
    rows.forEach((r, i) => {
      const before = rows[i - 1];
      const same = before !== undefined && inner.filter((y) => y < (before.y0 + before.y1) / 2).length === inner.filter((y) => y < (r.y0 + r.y1) / 2).length;
      // Two rows that happen to have no line between them.
      if (same && r.y1 - before.y1 > r.size * 1.7) extra += 1;
      const band = inner.filter((y) => y < (r.y0 + r.y1) / 2).length + extra;
      bands.set(band, [...(bands.get(band) ?? []), r]);
    });
    return [...bands.entries()].sort((a, b) => a[0] - b[0]).map(([, group]) => group);
  }
  const gaps = rows.slice(1).map((r, i) => r.y1 - (rows[i]?.y1 ?? 0));
  const usual = middleValue(gaps);
  const columnOf = (p: Piece): number => edges.slice(1, -1).filter((e) => e < (p.x0 + p.x1) / 2).length;
  const key = rtl ? edges.length - 2 : 0;
  const out: Row[][] = [];
  rows.forEach((r, i) => {
    const last = out.at(-1);
    const goesOn = last !== undefined && !r.pieces.some((p) => columnOf(p) === key) && r.pieces.length < edges.length - 1
      && (gaps[i - 1] ?? Infinity) < usual * 0.95 && (gaps[i - 1] ?? Infinity) <= r.size * 1.4;
    if (goesOn) last.push(r);
    else out.push([r]);
  });
  return out;
}

/** Columns of whole sentences are text, not a table. */
function readsLikeText(cells: readonly FoundCell[], edges: readonly number[]): boolean {
  const columns = edges.length - 1;
  const long = Array.from({ length: columns }, (_, col) => {
    const texts = cells.filter((c) => c.col === col && c.items.length > 0).map((c) => c.items.map(textOf).join(' ').length);
    return texts.length > 0 && middleValue(texts) > 60;
  });
  return long.filter(Boolean).length > columns / 2 || (columns === 2 && long.some(Boolean));
}

/** Tables made only of words that stand under each other, with or without lines between the rows. */
export function findAlignedTables(items: readonly PdfJsTextItem[], across: readonly Rule[], pageHeight: number): readonly FoundTable[] {
  const rows = piecesInRows(items, pageHeight);
  const tables: FoundTable[] = [];
  let start = 0;
  while (start < rows.length) {
    if ((rows[start]?.pieces.length ?? 0) < 2) { start += 1; continue; }
    // As many rows as fit together: a row of one piece may go on with a cell, but never two in a row.
    let end = start + 1;
    let single = 0;
    while (end < rows.length) {
      const [row, before] = [rows[end], rows[end - 1]];
      if (row === undefined || before === undefined || row.y1 - before.y1 > Math.max(40, row.size * 3.4)) break;
      single = row.pieces.length < 2 ? single + 1 : 0;
      if (single > 1) break;
      end += 1;
    }
    while (end > start + 1 && (rows[end - 1]?.pieces.length ?? 0) < 2) end -= 1;
    const table = tableOf(rows.slice(start, end), across, pageHeight);
    if (table !== null) tables.push(table);
    start = end;
  }
  return tables;
}

/** Bullets or numbers in one column and their points in the other: a list, not a table. */
function isList(cells: readonly FoundCell[]): boolean {
  const textOf = (c: FoundCell): string => c.items.map((it) => it.str ?? '').join('').replace(/\s/g, '');
  return [0, 1].some((col) => { const own = cells.filter((c) => c.col === col); return own.length > 0 && own.every((c) => /^(?:[•●○◦▪■□▫◆►▶➢➤✓✔❖\uF0B7\uF0A7\uF0D8–-]|\(?(?:\d{1,2}|[\u0660-\u0669]{1,2}|\p{L})[.)-]|[.)-](?:\d{1,2}|[\u0660-\u0669]{1,2}|\p{L}))$/u.test(textOf(c))); });
}

function tableOf(run: readonly Row[], across: readonly Rule[], pageHeight: number): FoundTable | null {
  const reach = around(run.flatMap((r) => r.pieces));
  const between = across.filter((r) => shared(r.from, r.to, reach.x0, reach.x1) > widthOf(reach) * 0.7 && r.at > reach.y0 - 8 && r.at < reach.y1 + 8).map((r) => r.at);
  let rows = trimRows(run, between);
  // Rows at the top or the bottom that do not fit the columns are a heading or the next paragraph.
  for (let tries = 0; tries < 6 && rows.length >= 2; tries += 1) {
    const edges = columnEdges(rows);
    const columns = edges.length - 1;
    const box = around(rows.flatMap((r) => r.pieces));
    const lines = across.filter((r) => shared(r.from, r.to, box.x0, box.x1) > widthOf(box) * 0.7 && r.at > box.y0 - 8 && r.at < box.y1 + 8).map((r) => r.at);
    if (columns >= 2) {
      const pieces = rows.flatMap((r) => r.pieces);
      const rtlGuess = pieces.filter((p) => p.items.some((it) => ARABIC_RX.test(it.str ?? ''))).length >= pieces.filter((p) => p.items.some((it) => /\p{L}{2}/u.test(it.str ?? ''))).length * 0.5
        && pieces.some((p) => p.items.some((it) => ARABIC_RX.test(it.str ?? '')));
      const groups = joinRows(rows, edges, lines, rtlGuess);
      const inner = edges.slice(1, -1);
      const cells: FoundCell[] = groups.flatMap((group, row) => {
        const byColumn = new Map<number, PdfJsTextItem[]>();
        for (const it of group.flatMap((r) => r.pieces).flatMap((p) => p.items)) {
          const b = boxOfItem(it, pageHeight);
          const col = inner.filter((e) => e < (b.x0 + b.x1) / 2).length;
          byColumn.set(col, [...(byColumn.get(col) ?? []), it]);
        }
        return [...byColumn.entries()].map(([col, own]) => ({ row, col, rowSpan: 1, colSpan: 1, items: own }));
      });
      const full = cells.length / (groups.length * columns);
      const everyColumn = Array.from({ length: columns }, (_, col) => cells.filter((c) => c.col === col).length).every((n) => n >= Math.max(2, groups.length * 0.2));
      const withLines = lines.length >= 2;
      const enough = withLines ? groups.length >= 2 : groups.length >= 3 && (columns >= 3 || hasShortColumn(cells, groups.length));
      if (enough && everyColumn && full >= 0.5 && !readsLikeText(cells, edges) && !(columns === 2 && !withLines && isList(cells))) {
        return { box, rows: groups.length, edges, heights: [], lines: withLines ? 'rows' : 'none', rtl: rtlGuess, cells };
      }
    }
    // Leave out the row with the fewest pieces at either end and try again.
    const [first, last] = [rows[0]?.pieces.length ?? 0, rows.at(-1)?.pieces.length ?? 0];
    rows = first <= last ? rows.slice(1) : rows.slice(0, -1);
  }
  return null;
}

/**
 * Places with three or more lines of one length under each other. The words between them are a table
 * even where two of its columns together would look like a column of text.
 */
export function findLinedTables(items: readonly PdfJsTextItem[], across: readonly Rule[], pageHeight: number): readonly FoundTable[] {
  const groups: Rule[][] = [];
  for (const rule of [...across].sort((a, b) => a.at - b.at)) {
    if (rule.to - rule.from < 80) continue;
    const group = groups.findLast((g) => { const last = g.at(-1); return last !== undefined && Math.abs(last.from - rule.from) < 3 && Math.abs(last.to - rule.to) < 3; });
    if (group !== undefined && rule.at - (group.at(-1)?.at ?? 0) < 150) group.push(rule);
    else groups.push([rule]);
  }
  return groups.filter((g) => g.length >= 3).flatMap((g) => {
    const [first, last] = [g[0], g.at(-1)];
    if (first === undefined || last === undefined) return [];
    // The names of the columns can stand over the first line, and the last row under the last one.
    const place: Box = { x0: first.from - 6, x1: first.to + 6, y0: first.at - 34, y1: last.at + 26 };
    const found = findAlignedTables(items.filter((it) => middleIn(boxOfItem(it, pageHeight), place)), across, pageHeight);
    return found.filter((t) => t.lines === 'rows');
  });
}

/** Two columns count as a table only when one of them holds short things: numbers, dates, names. */
function hasShortColumn(cells: readonly FoundCell[], rows: number): boolean {
  return [0, 1].some((col) => {
    const own = cells.filter((c) => c.col === col).map((c) => c.items.map(textOf).join(' '));
    return own.length >= rows * 0.7 && own.filter((t) => t.length <= 24 && !/^[•●○▪■\-–*]$/.test(t)).length >= own.length * 0.8;
  });
}
