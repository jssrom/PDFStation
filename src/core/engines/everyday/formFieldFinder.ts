import type { FormFieldKind, FormFieldPlan, PageBox } from '../../types.pageWork';
import type { FormDrawing, LineOfChars, Rule } from './pageLayoutReader';

/**
 * Finds the places of a form that wait for an answer: rows of underscores or dots, lines to write on,
 * empty table cells and small squares. Only places with a name next to them count, so a drawn line
 * between two paragraphs or a sheet of graph paper stays as it is.
 */

interface Spot { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
interface Found { readonly kind: FormFieldKind; readonly spot: Spot; readonly label: string; readonly rtl: boolean }
interface Text extends Spot { readonly text: string; readonly rtl: boolean }

const BLANK_RX = /[_.\u2026\u0640\u2024\u00B7]/;
const TICK_BOX_RX = /[\u2610\u25A1\u25A2\u274F\u2751\u2B1C\u25FB]/;
const DATE_RX = /\bdate\b|\bdob\b|\bday\b|تاريخ|التاريخ/i;
const SIGN_RX = /signature|\bsigned\b|\bstamp\b|توقيع|التوقيع|الختم/i;
const ARABIC_RX = /[\u0620-\u064A]/;

const cleanLabel = (text: string): string => text.replace(/[_.\u2026\u0640]{2,}/g, ' ').replace(/^[\s:：*\-–•()\]]+|[\s:：*\-–•([]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const isLabel = (text: string): boolean => /\p{L}/u.test(text);
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function toPoints(box: PageBox, d: FormDrawing): Spot {
  return { x0: box.x * d.width, y0: box.y * d.height, x1: (box.x + box.w) * d.width, y1: (box.y + box.h) * d.height };
}

/** The words of a line that stand in a stretch of it, in reading order. */
function wordsBetween(line: LineOfChars, d: FormDrawing, x0: number, x1: number): string {
  return line.words
    .filter((w) => { const m = (w.x + w.w / 2) * d.width; return m >= x0 && m <= x1; })
    .map((w) => w.text)
    .join(' ');
}

/** Rows of "_____" or "........" inside the text. */
function findBlanksInText(lines: readonly LineOfChars[], d: FormDrawing): readonly Found[] {
  const found: Found[] = [];
  for (const line of lines) {
    const chars = [...line.chars].sort((a, b) => a.x - b.x);
    const runs: { x0: number; x1: number; y0: number; y1: number; signs: number }[] = [];
    let run: (typeof runs)[number] | null = null;
    for (const c of chars) {
      const box = toPoints(c, d);
      if (!BLANK_RX.test(c.c)) { run = null; continue; }
      const signs = c.c === '\u2026' ? 3 : 1;
      if (run !== null && box.x0 - run.x1 < 6) {
        run.x1 = Math.max(run.x1, box.x1);
        run.signs += signs;
      } else {
        run = { x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y1, signs };
        runs.push(run);
      }
    }
    const blanks = runs.filter((r) => r.signs >= 4 && r.x1 - r.x0 >= 18);
    if (blanks.length === 0) continue;
    // "Chapter 1 ........ 12" is a table of contents.
    const [left, right] = [line.x * d.width, (line.x + line.w) * d.width];
    const lineBox = toPoints(line, d);
    blanks.forEach((r, i) => {
      const before = line.rtl ? wordsBetween(line, d, r.x1, blanks[i + 1]?.x0 ?? right + 1) : wordsBetween(line, d, blanks[i - 1]?.x1 ?? left - 1, r.x0);
      const after = line.rtl ? wordsBetween(line, d, left - 1, r.x0) : wordsBetween(line, d, r.x1, right + 1);
      if (blanks.length === 1 && isLabel(before) && /^\s*[\d\u0660-\u0669ivxlc]+\s*$/i.test(after)) return;
      found.push({ kind: 'text', spot: { x0: r.x0, x1: r.x1, y0: lineBox.y0, y1: Math.max(lineBox.y1, r.y1) }, label: cleanLabel(before), rtl: line.rtl });
    });
  }
  return found;
}

/** The closed boxes that the lines of a table make. */
export function findCells(d: FormDrawing): readonly Spot[] {
  const near = 2.5;
  const covers = (rules: readonly Rule[], at: number, from: number, to: number): boolean => rules.some((r) => Math.abs(r.at - at) <= near && r.from <= from + near && r.to >= to - near);
  const crossing = (rules: readonly Rule[], at: number): readonly Rule[] => rules.filter((r) => r.from <= at + near && r.to >= at - near);
  const cells: Spot[] = [];
  if (d.across.length * d.down.length > 250_000) return cells;
  for (const top of d.across) {
    const corners = crossing(d.down, top.at).filter((v) => v.at >= top.from - near && v.at <= top.to + near && v.to > top.at + 6).sort((a, b) => a.at - b.at);
    for (let i = 0; i < corners.length; i += 1) {
      const left = corners[i];
      const right = corners.slice(i + 1).find((v) => left !== undefined && v.at - left.at > 6);
      if (left === undefined || right === undefined) continue;
      const bottom = d.across
        .filter((h) => h.at > top.at + 6 && h.from <= left.at + near && h.to >= right.at - near)
        .sort((a, b) => a.at - b.at)
        .find((h) => covers(d.down, left.at, top.at, h.at) && covers(d.down, right.at, top.at, h.at));
      if (bottom !== undefined) cells.push({ x0: left.at, y0: top.at, x1: right.at, y1: bottom.at });
    }
  }
  return cells;
}

const holds = (cell: Spot, t: Spot): boolean => {
  const [x, y] = [(t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2];
  return x > cell.x0 && x < cell.x1 && y > cell.y0 && y < cell.y1;
};

/** Empty cells, named after the first cell of their row and the top cell of their column. */
function findEmptyCells(cells: readonly Spot[], texts: readonly Text[], lines: readonly Text[], rtlPage: boolean): readonly Found[] {
  const textOf = new Map(cells.map((c) => [c, texts.filter((t) => holds(c, t)).map((t) => t.text).join(' ')]));
  const found: Found[] = [];
  for (const cell of cells) {
    const [w, h] = [cell.x1 - cell.x0, cell.y1 - cell.y0];
    if ((textOf.get(cell) ?? '') !== '' || w < 14 || h < 9) continue;
    const named = (c: Spot): boolean => isLabel(textOf.get(c) ?? '');
    const row = cells.filter((c) => c !== cell && overlap(c.y0, c.y1, cell.y0, cell.y1) > h * 0.6 && named(c));
    const beside = row.filter((c) => (rtlPage ? c.x0 >= cell.x1 - 3 : c.x1 <= cell.x0 + 3)).sort((a, b) => (rtlPage ? a.x0 - b.x0 : b.x1 - a.x1))[0];
    const above = cells.filter((c) => c.y1 <= cell.y0 + 3 && overlap(c.x0, c.x1, cell.x0, cell.x1) > w * 0.6 && named(c)).sort((a, b) => a.y0 - b.y0)[0];
    // A box that stands alone is named by the words over it.
    const alone = !cells.some((c) => c !== cell && c.x0 <= cell.x1 + 3 && c.x1 >= cell.x0 - 3 && c.y0 <= cell.y1 + 3 && c.y1 >= cell.y0 - 3);
    const over = alone ? lines.filter((t) => t.y1 <= cell.y0 + 2 && cell.y0 - t.y1 < 24 && overlap(t.x0, t.x1, cell.x0, cell.x1) > 3).sort((a, b) => b.y1 - a.y1)[0] : undefined;
    const label = over !== undefined ? cleanLabel(over.text) : [beside, above].map((c) => (c === undefined ? '' : cleanLabel(textOf.get(c) ?? ''))).filter((t, i, all) => t !== '' && all.indexOf(t) === i).join(' – ');
    if (label === '') continue;
    const inset = 1.5;
    found.push({ kind: h > 44 ? 'long-text' : 'text', spot: { x0: cell.x0 + inset, y0: cell.y0 + inset, x1: cell.x1 - inset, y1: cell.y1 - inset }, label, rtl: ARABIC_RX.test(label) || rtlPage });
  }
  return found;
}

/** Lines to write on, with their name beside or under them. */
function findWritingLines(d: FormDrawing, cells: readonly Spot[], texts: readonly Text[], rtlPage: boolean): readonly Found[] {
  const found: Found[] = [];
  for (const rule of d.across) {
    const length = rule.to - rule.from;
    if (length < 35 || cells.some((c) => (Math.abs(c.y0 - rule.at) < 3 || Math.abs(c.y1 - rule.at) < 3) && overlap(c.x0, c.x1, rule.from, rule.to) > 3)) continue;
    // Something is written on it already: an underlined heading, or the line under a page header.
    if (texts.some((t) => t.y1 > rule.at - 12 && t.y0 < rule.at - 2 && overlap(t.x0, t.x1, rule.from, rule.to) > 3)) continue;
    const sameHeight = texts.filter((t) => t.y0 < rule.at + 3 && t.y1 > rule.at - 12);
    const beforeLtr = sameHeight.filter((t) => t.x1 <= rule.from + 4 && rule.from - t.x1 < 60).sort((a, b) => b.x1 - a.x1)[0];
    const beforeRtl = sameHeight.filter((t) => t.x0 >= rule.to - 4 && t.x0 - rule.to < 60).sort((a, b) => a.x0 - b.x0)[0];
    const beside = rtlPage ? (beforeRtl ?? beforeLtr) : (beforeLtr ?? beforeRtl);
    const under = texts.filter((t) => t.y0 >= rule.at - 1 && t.y0 - rule.at < 10 && overlap(t.x0, t.x1, rule.from, rule.to) > (t.x1 - t.x0) * 0.7 && t.x1 - t.x0 <= length * 1.05).sort((a, b) => a.y0 - b.y0)[0];
    // A line right across the page with text under it divides the page.
    const label = beside ?? (length < d.width * 0.6 ? under : undefined);
    if (label === undefined || !isLabel(label.text)) continue;
    const roof = Math.max(rule.at - 18, ...texts.filter((t) => t.y1 <= rule.at - 9 && overlap(t.x0, t.x1, rule.from, rule.to) > 3).map((t) => t.y1 + 1));
    if (rule.at - roof < 8) continue;
    found.push({ kind: 'text', spot: { x0: rule.from, y0: roof, x1: rule.to, y1: rule.at - 0.5 }, label: cleanLabel(label.text), rtl: ARABIC_RX.test(label.text) });
  }
  return found;
}

/** Small squares, drawn or typed, with the answer they stand for. */
function findTickBoxes(d: FormDrawing, cells: readonly Spot[], lines: readonly LineOfChars[], texts: readonly Text[]): readonly Found[] {
  const spots: Spot[] = d.squares.map((s) => ({ x0: s.x, y0: s.y, x1: s.x + s.size, y1: s.y + s.size }));
  // Squares side by side are graph paper, or boxes for single letters.
  const small = cells.filter((c) => c.x1 - c.x0 <= 20 && Math.abs(c.x1 - c.x0 - (c.y1 - c.y0)) < 3);
  for (const c of small) if (!small.some((o) => o !== c && o.x0 <= c.x1 + 2 && o.x1 >= c.x0 - 2 && o.y0 <= c.y1 + 2 && o.y1 >= c.y0 - 2)) spots.push(c);
  for (const line of lines) for (const c of line.chars) if (TICK_BOX_RX.test(c.c)) spots.push(toPoints(c, d));
  const different: Spot[] = [];
  for (const s of spots) {
    const [x, y] = [(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2];
    if (different.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1)) continue;
    // A square with a letter or a tick in it is not empty.
    if (texts.some((t) => holds(s, t) && !TICK_BOX_RX.test(t.text))) continue;
    different.push(s);
  }
  return different.flatMap((s): readonly Found[] => {
    const middle = (s.y0 + s.y1) / 2;
    const beside = texts.filter((t) => t.y0 < middle && t.y1 > middle && !TICK_BOX_RX.test(t.text));
    const after = beside.filter((t) => t.x0 >= s.x1 - 2).sort((a, b) => a.x0 - b.x0);
    const before = beside.filter((t) => t.x1 <= s.x0 + 2).sort((a, b) => b.x1 - a.x1);
    const rtl = [after[0], before[0]].some((t) => t !== undefined && ARABIC_RX.test(t.text));
    // "☐ Yes" is usual, but "Yes ☐" is found in tables.
    const usual = rtl ? before : after;
    const side = usual.length > 0 ? usual : rtl ? after : before;
    if (side.length === 0) return [];
    // Up to the next square of the same row.
    const leftwards = side === before;
    const next = different.filter((o) => o !== s && Math.abs((o.y0 + o.y1) / 2 - middle) < 5 && (leftwards ? o.x1 < s.x0 : o.x0 > s.x1)).sort((a, b) => (leftwards ? b.x1 - a.x1 : a.x0 - b.x0))[0];
    const words = side.filter((t) => next === undefined || (leftwards ? t.x0 > next.x1 - 2 : t.x1 < next.x0 + 2)).slice(0, 8);
    if (side !== usual) words.reverse();
    const label = cleanLabel(words.map((t) => t.text).join(' '));
    return isLabel(label) || /\d/.test(label) ? [{ kind: 'checkbox', spot: s, label, rtl }] : [];
  });
}

export function findFormFields(lines: readonly LineOfChars[], drawing: FormDrawing, pageIndex: number): readonly FormFieldPlan[] {
  const words: Text[] = lines.flatMap((l) => l.words.map((w) => ({ ...toPoints(w, drawing), text: w.text, rtl: l.rtl })));
  const written = words.filter((w) => !/^[_.\u2026\u0640\s]+$/.test(w.text));
  const whole: Text[] = lines.map((l) => ({ ...toPoints(l, drawing), text: l.words.map((w) => w.text).join(' '), rtl: l.rtl }));
  const rtlPage = lines.filter((l) => l.rtl).length * 2 > lines.length;
  const cells = findCells(drawing);

  const ticks = findTickBoxes(drawing, cells, lines, written);
  const inText = findBlanksInText(lines, drawing);
  const others = [...findEmptyCells(cells, written, whole, rtlPage), ...findWritingLines(drawing, cells, whole, rtlPage)];
  const all = [...ticks, ...inText];
  for (const f of others) {
    const taken = all.some((o) => overlap(o.spot.x0, o.spot.x1, f.spot.x0, f.spot.x1) > 2 && overlap(o.spot.y0, o.spot.y1, f.spot.y0, f.spot.y1) > 2);
    if (!taken) all.push(f);
  }

  return all
    // People sign with a pen or with their own signature, not by typing.
    .filter((f) => !SIGN_RX.test(f.label) || f.kind === 'checkbox')
    .sort((a, b) => {
      const sameRow = overlap(a.spot.y0, a.spot.y1, b.spot.y0, b.spot.y1) > 0.5 * Math.min(a.spot.y1 - a.spot.y0, b.spot.y1 - b.spot.y0);
      if (!sameRow) return a.spot.y0 - b.spot.y0;
      return rtlPage ? b.spot.x0 - a.spot.x0 : a.spot.x0 - b.spot.x0;
    })
    .map((f, i): FormFieldPlan => ({
      id: `p${String(pageIndex + 1)}-${String(i + 1)}`,
      pageIndex,
      kind: f.kind === 'text' && DATE_RX.test(f.label) ? 'date' : f.kind,
      box: { x: f.spot.x0 / drawing.width, y: f.spot.y0 / drawing.height, w: (f.spot.x1 - f.spot.x0) / drawing.width, h: (f.spot.y1 - f.spot.y0) / drawing.height },
      label: f.label,
      options: [],
      required: false,
      rtl: f.rtl,
      framed: false,
    }));
}
