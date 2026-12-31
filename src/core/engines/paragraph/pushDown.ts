import type { PageLook, SeenLine } from '../direction/pageLook';
import { rowsOfTables } from './tableCells';

/**
 * A paragraph that got longer pushes what is under it down, as a text program does. Only text moves: where a
 * line, a box or a picture is in the way, nothing does, and the paragraph has to make do with its own room.
 * A row of a table goes down with all its cells.
 */

export type Shifts = ReadonlyMap<SeenLine, number>;

/** How far every line below goes down so that the paragraph gets `need` points more, or null when that is not possible. */
export function pushDown(look: PageLook, own: readonly SeenLine[], range: readonly [number, number], need: number, before: Shifts, canMove: (s: SeenLine) => boolean): Shifts | null {
  const last = own.at(-1);
  const [first] = own;
  if (last === undefined || first === undefined) return null;
  const shiftOf = (s: SeenLine): number => before.get(s) ?? 0;
  const below = look.lines.filter((s) => !own.includes(s) && s.line.y > last.line.y + last.line.size * 0.4).sort((a, b) => a.line.y - b.line.y);
  const solid = [...look.shapes.map((s) => s.rect), ...look.page.pictures.map((p) => p.rect), ...look.page.fills];
  const rows = rowsOfTables(look);
  let [left, right] = range;
  let left0 = need;
  let above = { y: last.line.y + shiftOf(last), size: last.line.size };
  let deepest = last.line.y + shiftOf(last) + need;
  const out = new Map<SeenLine, number>();
  for (let i = 0; i < below.length;) {
    const lead = below[i];
    if (lead === undefined) break;
    const row: SeenLine[] = [];
    while (below[i] !== undefined && Math.abs((below[i]?.line.y ?? 0) - lead.line.y) < lead.line.size * 0.5) { const s = below[i]; if (s !== undefined) row.push(s); i += 1; }
    const touched = row.filter((s) => s.line.x1 > left && s.line.x0 < right);
    const [head] = touched;
    if (head === undefined) continue;
    const hit = [...new Set([...touched, ...touched.flatMap((s) => rows.get(s) ?? [])])].filter((s) => !own.includes(s));
    const y = head.line.y + shiftOf(head);
    const gap = y - above.y;
    left0 = Math.max(0, left0 - Math.max(0, gap - Math.max(above.size, head.line.size) * 3));
    if (left0 < 0.05) break;
    if (hit.some((s) => !canMove(s) || s.dotLeft !== null || s.dotRight !== null || s.bar !== null)) return null;
    for (const s of hit) { out.set(s, shiftOf(s) + left0); left = Math.min(left, s.line.x0); right = Math.max(right, s.line.x1); }
    above = { y, size: head.line.size };
    deepest = y + left0;
  }
  const floor = Math.min(look.page.height * 0.965, ...solid.filter((r) => r[1] <= first.line.y && r[3] > last.line.y && r[2] > left && r[0] < right).map((r) => r[3] - last.line.size * 0.4));
  if (deepest > floor) return null;
  const carried = new Set([...own, ...out.keys()].flatMap((s) => s.strips.map((o) => o.rect)));
  const blocked = solid.some((r) => !carried.has(r) && r[2] > left && r[0] < right && r[1] > last.line.y + last.line.size * 0.1 && r[1] < deepest + last.line.size * 0.3);
  return blocked ? null : out;
}
