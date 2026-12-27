import type { Rect } from '../../inspection/pageCoverScan';
import type { FoundTable } from '../office/tableFinder';
import { isArabicParagraph, tableStart } from './directionRules';
import type { Shape } from './pageLetters';
import { isArabicLine, meets, near, wordsAfter, type PageLook, type SeenLine } from './pageLook';

/** Tables: on which side they start, and how one is turned around. */

export function startOf(look: PageLook, table: FoundTable, lines: readonly SeenLine[]): 'left' | 'right' | 'maybe' | 'unknown' | null {
  if (table.lines !== 'all' || table.edges.length < 3 || table.rows < 2) return null;
  const rows = Array.from({ length: table.rows }, (_, row) => {
    const cells = table.cells.filter((c) => c.row === row).sort((a, b) => a.col - b.col);
    return cells.map((c) => {
      const box = c.box;
      if (box === undefined) return '';
      const inCell = lines.filter((s) => (s.line.x0 + s.line.x1) / 2 > box.x0 && (s.line.x0 + s.line.x1) / 2 < box.x1 && s.line.y > box.y0 && s.line.y < box.y1 + 1).sort((a, b) => a.line.y - b.line.y);
      return inCell.map((s) => wordsAfter(look, s, new Map())).join(' ').trim();
    });
  });
  const text = rows.flat().join(' ');
  if (!isArabicParagraph(text)) return null;
  const start = tableStart(rows);
  if (start !== null) return start;
  // Nothing in it tells. If its text stands on the left, it was probably made in a left-to-right document.
  const arabic = lines.filter(isArabicLine);
  const onLeft = arabic.filter((s) => s.line.x0 - s.room.left < (s.room.right - s.line.x1) * 0.6).length;
  return onLeft * 2 > arabic.length ? 'maybe' : 'unknown';
}

export const cellAt = (table: FoundTable, x: number, y: number): FoundTable['box'] | undefined => table.cells.find(({ box }) => box !== undefined && x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1)?.box;

/** What has to change besides the words when a table is turned around. Nothing if it looks the same in a mirror. */
export interface TableTurn { readonly mirrored: ReadonlyMap<number, number>; readonly drawings: ReadonlyMap<number, number>; readonly pictures: ReadonlyMap<number, number> }

/** How to turn a table around, or null if something in it cannot go along. */
export function turnOf(look: PageLook, table: FoundTable, lines: readonly SeenLine[]): TableTurn | null {
  const { box } = table;
  const axis = box.x0 + box.x1;
  const turn = { mirrored: new Map<number, number>(), drawings: new Map<number, number>(), pictures: new Map<number, number>() };
  // Text that runs over several cells cannot change places with one of them.
  if (lines.some((s) => { const cell = cellAt(table, (s.line.x0 + s.line.x1) / 2, s.line.y - s.line.size * 0.3); return cell === undefined || s.line.x0 < cell.x0 - 3 || s.line.x1 > cell.x1 + 3; })) return null;
  const inTable = ([x0, y0, x1, y1]: Rect, slack: number): boolean => x0 > box.x0 - slack && x1 < box.x1 + slack && y0 > box.y0 - slack && y1 < box.y1 + slack;
  const asTable: Rect = [box.x0 + 2, box.y0 + 2, box.x1 - 2, box.y1 - 2];
  const cellShift = ([x0, y0, x1, y1]: Rect): number | null => {
    const cell = cellAt(table, (x0 + x1) / 2, (y0 + y1) / 2);
    return cell === undefined || x0 < cell.x0 - 1 || x1 > cell.x1 + 1 || y0 < cell.y0 - 1 || y1 > cell.y1 + 1 ? null : axis - cell.x0 - cell.x1;
  };
  /** Behind the whole table, or from side to side in it: that looks the same afterwards. */
  const spans = (r: Rect): boolean => r[0] < box.x0 + 3 && r[2] > box.x1 - 3;
  if (look.page.fills.some((f) => meets(f, asTable) && !spans(f))) return null;
  for (const [i, { rect }] of look.page.pictures.entries()) {
    if (!meets(rect, asTable) || spans(rect)) continue;
    const by = cellShift(rect);
    if (by === null) return null;
    turn.pictures.set(i, by);
  }
  const strips = new Set(look.lines.flatMap((s) => s.strips));
  const steps = new Map<number, Shape[]>();
  for (const s of look.shapes) if (!strips.has(s)) steps.set(s.step, [...(steps.get(s.step) ?? []), s]);
  for (const [step, shapes] of steps) {
    const uneven = shapes.filter(({ rect }) => meets([rect[0], rect[1] - 0.1, rect[2], rect[3] + 0.1], asTable) && !spans(rect) && !near(rect[0] + rect[2], axis, 1.5));
    if (uneven.length === 0) continue;
    if (!shapes.every(({ rect }) => inTable(rect, 4))) return null;
    const whole: Rect = [Math.min(...shapes.map((o) => o.rect[0])), Math.min(...shapes.map((o) => o.rect[1])), Math.max(...shapes.map((o) => o.rect[2])), Math.max(...shapes.map((o) => o.rect[3]))];
    const cell = cellAt(table, (whole[0] + whole[2]) / 2, (whole[1] + whole[3]) / 2);
    const by = cellShift(whole);
    // A sign in a cell goes with the words beside it. Cells and their lines are seen in a mirror.
    if (by !== null && cell !== undefined && whole[2] - whole[0] < (cell.x1 - cell.x0) * 0.8 && whole[3] - whole[1] < (cell.y1 - cell.y0) * 0.8) turn.drawings.set(step, by);
    // A plain box looks the same in the mirror, so it only has to move.
    else if (shapes.length === 1 && shapes[0]?.plain === true) turn.drawings.set(step, axis - whole[0] - whole[2]);
    else turn.mirrored.set(step, axis);
  }
  return turn;
}
