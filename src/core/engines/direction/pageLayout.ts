import type { Rect } from '../../inspection/pageCoverScan';
import type { Shape } from './pageLetters';
import { boxOf, meets, near, paragraphsOf, type PageLook, type SeenLine } from './pageLook';

/**
 * Lays a page out from the right: what stands on the left goes to the right, as in a mirror. Words and
 * pictures only change places. Boxes, lines and arrows are seen in the mirror, because an arrow points
 * somewhere. A drawing with many points may be a logo, so it is never turned around.
 */

export interface LayoutShift {
  readonly lines: ReadonlyMap<SeenLine, number>;
  readonly tables: ReadonlyMap<number, number>;
  readonly drawings: ReadonlyMap<number, number>;
  readonly mirrored: ReadonlyMap<number, number>;
  readonly pictures: ReadonlyMap<number, number>;
  /** Pictures that are the shadow of a shape: they are seen in the mirror with it. */
  readonly shadows: ReadonlyMap<number, number>;
}

const MOST_POINTS = 60;
const around = (list: readonly Rect[]): Rect => [Math.min(...list.map((r) => r[0])), Math.min(...list.map((r) => r[1])), Math.max(...list.map((r) => r[2])), Math.max(...list.map((r) => r[3]))];
const within = (r: Rect, o: Rect, slack = 1): boolean => r[0] >= o[0] - slack && r[2] <= o[2] + slack && r[1] >= o[1] - slack && r[3] <= o[3] + slack;
const besideEachOther = (a: Rect, b: Rect): boolean => Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 2 && (a[2] <= b[0] + 2 || b[2] <= a[0] + 2);

/** Puts things that belong together into groups. */
function grouped<T>(list: readonly T[], together: (a: T, b: T) => boolean): readonly (readonly T[])[] {
  const groups: T[][] = [];
  for (const item of list) {
    const own = groups.filter((g) => g.some((o) => together(o, item)));
    const joined = [item, ...own.flat()];
    for (const g of own) groups.splice(groups.indexOf(g), 1);
    groups.push(joined);
  }
  return groups;
}

/** Where everything goes, or null if something on the page cannot go along. `extent` says from where to where a line reaches after the other corrections. */
export function mirrorLayout(look: PageLook, extent: (s: SeenLine) => readonly [number, number]): LayoutShift | null {
  const { width, height, letters, pictures, fills } = look.page;
  if (letters.some((l) => l.visible && !l.level && l.char.trim().length > 0)) return null;
  const isWide = (r: Rect): boolean => r[2] - r[0] > width * 0.92;
  const across = (r: Rect): number => width - r[0] - r[2];
  if (fills.some((f) => !isWide(f) && Math.abs(across(f)) > 1.5)) return null;

  const lines = new Map<SeenLine, number>();
  const tables = new Map(look.tables.map((t, i) => [i, near(t.box.x0 + t.box.x1, width, 1.5) ? 0 : width - t.box.x0 - t.box.x1] as const));
  const tableRects = look.tables.map((t): Rect => [t.box.x0, t.box.y0, t.box.x1, t.box.y1]);
  const companions = new Set(look.lines.flatMap((s) => [...s.strips, ...[s.dotLeft, s.dotRight, s.bar].filter((o) => o !== null)]).map((o) => o.step));
  const steps = new Map<number, Shape[]>();
  for (const o of look.shapes) if (!companions.has(o.step)) steps.set(o.step, [...(steps.get(o.step) ?? []), o]);
  const loose = [...steps].filter(([, own]) => !tableRects.some((t) => own.every((o) => within(o.rect, t, 4))));

  // --- words: with their table, with the box they stand in, or with their column
  const boxes = [...loose.flatMap(([, own]) => own.map((o) => o.rect)), ...pictures.map((p) => p.rect)].filter((r) => !isWide(r));
  const things = [...boxes.filter((r) => r[3] - r[1] > 4), ...tableRects.filter((r) => !isWide(r))];
  const open: SeenLine[] = [];
  for (const s of look.lines) {
    if (s.table !== null) { lines.set(s, tables.get(s.table) ?? 0); continue; }
    const own = boxOf(s.line);
    const box = boxes.filter((r) => within(own, r, s.line.size * 0.3) && r[3] - r[1] > s.line.size).sort((a, b) => (a[2] - a[0]) * (a[3] - a[1]) - (b[2] - b[0]) * (b[3] - b[1])).at(0);
    // Beside a picture in the same box it is a column of its own.
    const shared = box !== undefined && [...things.filter((r) => within(r, box, 2)), ...look.lines.filter((o) => o !== s).map((o) => boxOf(o.line)).filter((r) => within(r, box, 2))].some((r) => besideEachOther(own, r));
    if (box === undefined || shared) open.push(s); else lines.set(s, across(box));
  }
  const paragraphs = paragraphsOf(open).map((own) => {
    const before = around(own.map((s) => boxOf(s.line)));
    const after = own.map(extent);
    return { own, before, reach: around([before, [Math.min(...after.map((x) => x[0])), before[1], Math.max(...after.map((x) => x[1])), before[3]]]), size: own[0]?.line.size ?? 0 };
  });
  /** The room beside a paragraph, up to the next thing on both sides. */
  const rooms = new Map(paragraphs.map((p) => {
    const beside = [...things, ...paragraphs.filter((o) => o !== p).map((o) => o.before)].filter((r) => besideEachOther(p.before, r));
    return [p, { alone: beside.length === 0, left: Math.max(0, ...beside.filter((r) => r[2] <= p.before[0] + 2).map((r) => r[2])), right: Math.min(width, ...beside.filter((r) => r[0] >= p.before[2] - 2).map((r) => r[0])) }] as const;
  }));
  type Paragraph = (typeof paragraphs)[number];
  const fits = (p: Paragraph, o: Paragraph): boolean => p.reach[0] >= (rooms.get(o)?.left ?? 0) - 2 && p.reach[2] <= (rooms.get(o)?.right ?? width) + 2;
  // A column may go on below the picture beside it.
  const follows = (a: Paragraph, b: Paragraph): boolean => (near(a.before[0], b.before[0], 2) || near(a.before[2], b.before[2], 2)) &&
    Math.max(a.before[1], b.before[1]) - Math.min(a.before[3], b.before[3]) < Math.max(a.size, b.size) * 3 && fits(a, b) && fits(b, a);
  const inColumn = new Set(paragraphs.filter((p) => rooms.get(p)?.alone === false));
  for (let round = 0; round < 4; round += 1) for (const p of paragraphs) if (!inColumn.has(p) && [...inColumn].some((o) => follows(o, p))) inColumn.add(p);
  for (const column of grouped([...inColumn], follows)) {
    const by = across(around(column.map((p) => p.reach)));
    for (const p of column) for (const s of p.own) lines.set(s, by);
  }

  // --- drawings
  const drawings = new Map<number, number>();
  const mirrored = new Map<number, number>();
  for (const [step, own] of steps) {
    const table = tableRects.findIndex((t) => own.every((o) => within(o.rect, t, 4)));
    if (table >= 0 && (tables.get(table) ?? 0) !== 0) drawings.set(step, tables.get(table) ?? 0);
  }
  const signs = loose.map(([step, own]) => ({ step, rect: around(own.map((o) => o.rect)), points: own.reduce((n, o) => n + o.points, 0), plain: own.every((o) => o.plain) }));
  const small = signs.filter((o) => !o.plain && o.rect[2] - o.rect[0] < width * 0.2 && o.rect[3] - o.rect[1] < height * 0.3);
  const kept = new Set<number>();
  for (const sign of grouped(small, (a, b) => meets(a.rect, b.rect, -1))) {
    if (sign.length < 3 && sign.every((o) => o.points <= MOST_POINTS)) continue;
    const by = across(around(sign.map((o) => o.rect)));
    for (const o of sign) { kept.add(o.step); drawings.set(o.step, by); }
  }
  for (const o of signs) {
    if (kept.has(o.step)) continue;
    if (!o.plain && o.points > MOST_POINTS && !isWide(o.rect)) drawings.set(o.step, across(o.rect));
    else if (!o.plain || (steps.get(o.step)?.length ?? 0) > 1) mirrored.set(o.step, width);
    // A plain box looks the same in the mirror, so it only has to move.
    else if (Math.abs(across(o.rect)) > 0.01) drawings.set(o.step, across(o.rect));
  }

  // --- pictures: one that is stored in pieces stays together
  const area = (r: Rect): number => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  const shadows = new Map<number, number>();
  pictures.forEach(({ rect, painted }, i) => {
    const caster = signs.find((o) => !kept.has(o.step) && mirrored.has(o.step) && (steps.get(o.step)?.[0]?.painted ?? 0) > painted && area([Math.max(rect[0], o.rect[0]), Math.max(rect[1], o.rect[1]), Math.min(rect[2], o.rect[2]), Math.min(rect[3], o.rect[3])]) > Math.max(area(rect), area(o.rect)) * 0.55);
    if (caster !== undefined && !caster.plain) shadows.set(i, width);
  });
  const moved = new Map<number, number>();
  const pieces = pictures.map((p, i) => ({ i, rect: p.rect })).filter((p) => !isWide(p.rect) && !shadows.has(p.i));
  for (const picture of grouped(pieces, (a, b) => near(a.rect[1], b.rect[1], 1) && near(a.rect[3], b.rect[3], 1) && (near(a.rect[2], b.rect[0], 1) || near(b.rect[2], a.rect[0], 1)))) {
    const by = across(around(picture.map((p) => p.rect)));
    if (Math.abs(by) > 0.5) for (const p of picture) moved.set(p.i, by);
  }
  return { lines, tables, drawings, mirrored, pictures: moved, shadows };
}
