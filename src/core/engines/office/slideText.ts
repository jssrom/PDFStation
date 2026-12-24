import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { splitIntoReadingBlocks } from '../campus/columnLayout';
import { around, middleIn, shared, widthOf, type Box } from './boxes';
import type { OfficePage } from './officeReader';
import type { FoundTable } from './tableFinder';
import { isRtlText, joinText, LIST_START_RX, textOfItems } from './textLines';
import { boxOfItem, familyOf, type TextLook } from './textStyles';

/**
 * Puts the words of a page into text boxes for a slide: lines under each other that look alike are
 * one box, a line that wraps is one paragraph again, and every table cell keeps its own box.
 */

export interface TextRun { readonly text: string; readonly look: TextLook }
export interface SlideParagraph { readonly runs: readonly TextRun[]; readonly rtl: boolean; /** Room above it, in points. */ readonly before: number }
export interface SlideTextBox {
  readonly box: Box;
  /** Clockwise, in degrees. */
  readonly turn: number;
  readonly side: 'left' | 'center' | 'right';
  readonly paragraphs: readonly SlideParagraph[];
  /** From one line to the next, as a part of the usual distance. */
  readonly spacing: number;
  /** Whether a paragraph has more than one line, so that the text may flow inside the box. */
  readonly wraps: boolean;
  readonly size: number;
}

interface Line { readonly box: Box; readonly baseline: number; readonly size: number; readonly rtl: boolean; readonly runs: readonly TextRun[]; readonly text: string }

const PLAIN: TextLook = { size: 12, font: 'Arial', bold: false, italic: false, color: '000000' };
const sizeOf = (it: PdfJsTextItem): number => Math.hypot(it.transform?.[2] ?? 0, it.transform?.[3] ?? 0) || 12;
const sameLook = (a: TextLook, b: TextLook): boolean => a.bold === b.bold && a.italic === b.italic && a.color === b.color && familyOf(a.font) === familyOf(b.font) && Math.abs(a.size - b.size) < 0.6;

/** The look that most letters of some items share. */
function mainLook(items: readonly PdfJsTextItem[], looks: ReadonlyMap<PdfJsTextItem, TextLook>): TextLook {
  const counts: { look: TextLook; letters: number }[] = [];
  for (const it of items) {
    const look = looks.get(it) ?? { ...PLAIN, size: sizeOf(it) };
    const same = counts.find((c) => sameLook(c.look, look));
    if (same === undefined) counts.push({ look, letters: (it.str ?? '').length });
    else same.letters += (it.str ?? '').length;
  }
  return counts.sort((a, b) => b.letters - a.letters)[0]?.look ?? PLAIN;
}

function lineOf(items: readonly PdfJsTextItem[], looks: ReadonlyMap<PdfJsTextItem, TextLook>, height: number): Line | null {
  const text = textOfItems(items);
  if (text.length === 0) return null;
  const words = items.filter((it) => (it.str ?? '').trim().length > 0);
  const rtl = isRtlText(text);
  const box = around(words.map((it) => boxOfItem(it, height)));
  const look = mainLook(words, looks);
  const line = { box, baseline: box.y1 - look.size * 0.2, size: look.size, rtl, text };
  // Parts that look different become runs of their own, as long as the line reads in one direction.
  const oneWay = rtl ? !words.some((it) => /\p{Script=Latin}/u.test(it.str ?? '')) : true;
  const ordered = [...words].sort((a, b) => (rtl ? (b.transform?.[4] ?? 0) - (a.transform?.[4] ?? 0) : (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0)));
  const groups: { look: TextLook; items: PdfJsTextItem[] }[] = [];
  for (const it of ordered) {
    const own = looks.get(it) ?? look;
    const last = groups.at(-1);
    if (last !== undefined && sameLook(last.look, own)) last.items.push(it);
    else groups.push({ look: own, items: [it] });
  }
  if (!oneWay || groups.length < 2 || groups.length > 12) return { ...line, runs: [{ text, look }] };
  const runs = groups.map((g, i): TextRun => {
    const before = groups[i - 1];
    const own = around(g.items.map((it) => boxOfItem(it, height)));
    const other = before === undefined ? null : around(before.items.map((it) => boxOfItem(it, height)));
    const gap = other === null ? 0 : rtl ? other.x0 - own.x1 : own.x0 - other.x1;
    const spaced = other !== null && (gap > look.size * 0.12 || /\s$/.test(before?.items.at(-1)?.str ?? '') || /^\s/.test(g.items[0]?.str ?? ''));
    return { text: `${spaced ? ' ' : ''}${textOfItems(g.items)}`, look: g.look };
  });
  return { ...line, runs };
}

/** Pieces of text that stand on one line without a wide gap between them. */
function linesOf(items: readonly PdfJsTextItem[], looks: ReadonlyMap<PdfJsTextItem, TextLook>, height: number, widest = 1): readonly Line[] {
  const rows: PdfJsTextItem[][] = [];
  const y = (it: PdfJsTextItem): number => it.transform?.[5] ?? 0;
  for (const it of [...items].filter((i) => (i.str ?? '').trim().length > 0).sort((a, b) => y(b) - y(a))) {
    const row = rows.findLast((r) => r[0] !== undefined && Math.abs(y(r[0]) - y(it)) <= Math.max(1.5, Math.min(sizeOf(r[0]), sizeOf(it)) * 0.3));
    if (row === undefined) rows.push([it]);
    else row.push(it);
  }
  return rows.flatMap((row) => {
    const parts: PdfJsTextItem[][] = [];
    let end = -Infinity;
    for (const it of row.sort((a, b) => (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0))) {
      const box = boxOfItem(it, height);
      // A bullet stands a little further from its text than one word from the next.
      const last = parts.at(-1);
      const bullet = last?.length === 1 && /^[^\p{L}\p{N}]$/u.test((last[0]?.str ?? '').trim());
      const beforeBullet = /^[^\p{L}\p{N}\s(«"“[]$/u.test((it.str ?? '').trim());
      if (last !== undefined && box.x0 - end < sizeOf(it) * (bullet || beforeBullet ? 3 : widest)) last.push(it);
      else parts.push([it]);
      end = Math.max(end, box.x1);
    }
    return parts.flatMap((p) => lineOf(p, looks, height) ?? []);
  });
}

/** Adds a wrapped line to the paragraph it goes on with. */
function addRuns(runs: readonly TextRun[], more: readonly TextRun[]): readonly TextRun[] {
  const [last, first] = [runs.at(-1), more[0]];
  if (last === undefined || first === undefined) return [...runs, ...more];
  const joined = joinText(last.text, first.text);
  if (sameLook(last.look, first.look)) return [...runs.slice(0, -1), { ...last, text: joined }, ...more.slice(1)];
  return [...runs, { ...first, text: ` ${first.text}` }, ...more.slice(1)];
}

function boxesOf(lines: readonly Line[], side: SlideTextBox['side'] | null, page: { readonly middle: number }): readonly SlideTextBox[] {
  const groups: Line[][] = [];
  for (const line of [...lines].sort((a, b) => a.baseline - b.baseline || a.box.x0 - b.box.x0)) {
    const group = groups.findLast((g) => {
      const last = g.at(-1);
      if (last === undefined || last.rtl !== line.rtl) return false;
      const gap = line.baseline - last.baseline;
      const alike = Math.abs(last.size - line.size) <= Math.max(1, line.size * 0.12);
      if (!alike || gap < line.size * 0.6 || gap > line.size * 2.4) return false;
      const column = around(g.map((l) => l.box));
      const [start, own] = line.rtl ? [column.x1, line.box.x1] : [column.x0, line.box.x0];
      const starts = Math.abs(start - own) < line.size * 2.2;
      const centered = Math.abs((column.x0 + column.x1) / 2 - (line.box.x0 + line.box.x1) / 2) < line.size * 0.5;
      const over = shared(column.x0, column.x1, line.box.x0, line.box.x1) > Math.min(widthOf(column), widthOf(line.box)) * 0.5;
      // A line of another box on the same height, or something between them, keeps them apart.
      const between = lines.some((o) => o !== line && !g.includes(o) && o.baseline > last.baseline + 1 && o.baseline < line.baseline - 1 && shared(o.box.x0, o.box.x1, column.x0, column.x1) > 3);
      const usual = g.length > 1 ? (last.baseline - (g[0]?.baseline ?? 0)) / (g.length - 1) : gap;
      return over && (starts || centered) && !between && gap < usual * 1.9 + 1;
    });
    if (group === undefined) groups.push([line]);
    else group.push(line);
  }
  return groups.flatMap((g): readonly SlideTextBox[] => {
    const [first] = g;
    if (first === undefined) return [];
    const box = around(g.map((l) => l.box));
    const gaps = g.slice(1).map((l, i) => l.baseline - (g[i]?.baseline ?? 0));
    const pitch = gaps.length > 0 ? Math.min(...gaps) : first.size * 1.2;
    const spreadOf = (at: (l: Line) => number): number => Math.max(...g.map(at)) - Math.min(...g.map(at));
    const inMiddle = g.length > 1
      ? spreadOf((l) => (l.box.x0 + l.box.x1) / 2) < first.size * 0.6 && spreadOf((l) => (first.rtl ? l.box.x1 : l.box.x0)) > first.size * 0.8
      : Math.abs((box.x0 + box.x1) / 2 - page.middle) < page.middle * 0.015;
    const paragraphs: { runs: readonly TextRun[]; rtl: boolean; before: number }[] = [];
    let wraps = false;
    g.forEach((line, i) => {
      const last = g[i - 1];
      const open = paragraphs.at(-1);
      const gap = gaps[i - 1] ?? 0;
      const fits = last !== undefined && widthOf(last.box) + widthOf(line.box) * Math.min(1, (line.text.split(' ')[0]?.length ?? 0) / Math.max(1, line.text.length)) + line.size * 0.3 < widthOf(box) * 0.99;
      const goesOn = open !== undefined && last !== undefined && !LIST_START_RX.test(line.text) && gap < pitch * 1.2 && !fits
        && last.runs.some((a) => line.runs.some((b) => a.look.color === b.look.color));
      if (goesOn) { open.runs = addRuns(open.runs, line.runs); wraps = true; }
      else paragraphs.push({ runs: line.runs, rtl: line.rtl, before: i === 0 ? 0 : Math.max(0, gap - pitch) });
    });
    return [{
      box, turn: 0, side: side ?? (inMiddle ? 'center' : first.rtl ? 'right' : 'left'), paragraphs, wraps, size: first.size,
      spacing: gaps.length > 0 ? Math.min(2, Math.max(0.7, pitch / (first.size * 1.2))) : 1,
    }];
  });
}

/** Text that runs up, down or at a slant is turned level, put into boxes, and turned back. */
function turnedBoxes(items: readonly PdfJsTextItem[], degrees: number, looks: ReadonlyMap<PdfJsTextItem, TextLook>, height: number): readonly SlideTextBox[] {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const level = new Map<PdfJsTextItem, TextLook>();
  const turned = items.map((it) => {
    const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = it.transform ?? [];
    const back = (p: number, q: number): readonly [number, number] => [p * cos + q * sin, q * cos - p * sin];
    const next = { ...it, transform: [...back(a, b), ...back(c, d), ...back(x, y)] };
    level.set(next, looks.get(it) ?? { ...PLAIN, size: sizeOf(it) });
    return next;
  });
  return boxesOf(linesOf(turned, level, 0), null, { middle: Infinity }).map((t) => {
    const [x, y] = [(t.box.x0 + t.box.x1) / 2, -(t.box.y0 + t.box.y1) / 2];
    const [px, py] = [x * cos - y * sin, height - (x * sin + y * cos)];
    const [w, h] = [widthOf(t.box) / 2, (t.box.y1 - t.box.y0) / 2];
    return { ...t, turn: (360 - degrees) % 360, box: { x0: px - w, x1: px + w, y0: py - h, y1: py + h } };
  });
}

export function textBoxesOf(page: OfficePage, items: readonly PdfJsTextItem[], tables: readonly { readonly table: FoundTable; readonly sides: readonly SlideTextBox['side'][] }[]): readonly SlideTextBox[] {
  const angleOf = (it: PdfJsTextItem): number => Math.atan2(it.transform?.[1] ?? 0, it.transform?.[0] ?? 1);
  const looks = new Map<PdfJsTextItem, TextLook>();
  const learn = (it: PdfJsTextItem, box: Box): void => { looks.set(it, page.lookOf(box) ?? { ...PLAIN, size: sizeOf(it) }); };
  const level: PdfJsTextItem[] = [];
  const turned = new Map<number, PdfJsTextItem[]>();
  for (const it of items) {
    const angle = angleOf(it);
    if (Math.abs(angle) < 0.03) { level.push(it); learn(it, boxOfItem(it, page.height)); continue; }
    const [x, y, size] = [it.transform?.[4] ?? 0, page.height - (it.transform?.[5] ?? 0), sizeOf(it)];
    learn(it, { x0: x - size * 0.6, x1: x + size * 0.6, y0: y - size * 0.6, y1: y + size * 0.2 });
    const key = Math.round((angle * 180) / Math.PI);
    turned.set(key, [...(turned.get(key) ?? []), it]);
  }
  const out: SlideTextBox[] = [];
  const inTables = new Set<PdfJsTextItem>();
  for (const { table, sides } of tables) {
    for (const cell of table.cells) {
      for (const it of cell.items) if (!looks.has(it)) learn(it, boxOfItem(it, page.height));
      out.push(...boxesOf(linesOf(cell.items, looks, page.height), cell.colSpan > 1 ? null : (sides[cell.col] ?? null), { middle: Infinity }));
    }
    for (const it of level) if (middleIn(boxOfItem(it, page.height), table.box)) inTables.add(it);
  }
  // Columns that stand close together would otherwise run into one line.
  const blocks = splitIntoReadingBlocks(level.filter((it) => !inTables.has(it)));
  // In a printed column the words are spread out to fill the line.
  for (const block of blocks) out.push(...boxesOf(linesOf(block, looks, page.height, blocks.length > 1 ? 2.2 : 1), null, { middle: page.width / 2 }));
  for (const [degrees, own] of turned) out.push(...turnedBoxes(own, degrees, looks, page.height));
  return out;
}
