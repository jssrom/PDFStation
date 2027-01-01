import { paragraphsOf, type PageLook, type SeenLine } from '../direction/pageLook';

/**
 * Tables without drawn lines look like columns of text, but each cell is a text of its own: the prices under each
 * other are no paragraph, and a row that goes down takes all its cells along.
 */

type Lines = readonly SeenLine[];
type Alike = (a: SeenLine, b: SeenLine) => boolean;

const widthOf = (s: SeenLine): number => (s.line.x1 - s.line.x0) / Math.max(1, s.line.size);
const hasWords = (s: SeenLine): boolean => s.signs.arabic + s.signs.latin > 0;

/** Lines on the same height, beside this one and not on it. */
const besideOf = (lines: Lines, s: SeenLine): Lines =>
  lines.filter((o) => o !== s && Math.abs(o.line.y - s.line.y) < s.line.size * 0.12 && (o.line.x0 >= s.line.x1 || o.line.x1 <= s.line.x0));

/** Lines that are filled from side to side, as in a column of a newspaper. */
function isRunning(lines: Lines): boolean {
  const full = lines.slice(0, -1).map(widthOf);
  if (full.length === 0 || !lines.every((s, i) => hasWords(s) || i === lines.length - 1)) return false;
  const widest = Math.max(...full);
  return full.length === 1 ? widest >= 12 : widest >= 8 && Math.min(...full) >= widest * 0.75;
}

/** A drawn line, or the edge of a box, that passes between two lines of text. */
const isRuledOff = (look: PageLook, a: SeenLine, b: SeenLine): boolean => look.shapes.some((shape) => {
  if (a.strips.includes(shape) || b.strips.includes(shape)) return false;
  const [x0, y0, x1, y1] = shape.rect;
  if (x0 > Math.min(a.line.x0, b.line.x0) + 1 || x1 < Math.max(a.line.x1, b.line.x1) - 1) return false;
  return [y0, y1].some((y) => y > a.line.y + a.line.size * 0.1 && y < b.line.y - b.line.size * 0.6);
});

/** The paragraphs of a page, with every cell of a table as one of its own. */
export function paragraphsAndCells(look: PageLook, alike: Alike): readonly Lines[] {
  const groups = paragraphsOf(look.lines, alike);
  const running = new Map(groups.flatMap((g) => { const is = isRunning(g); return g.map((s) => [s, is] as const); }));
  const isCell = (s: SeenLine): boolean => {
    const beside = besideOf(look.lines, s);
    return beside.length > 0 && !(running.get(s) === true && beside.filter((o) => running.get(o) === true).length * 2 >= beside.length);
  };
  return groups.flatMap((group) => {
    const out: SeenLine[][] = [];
    for (const s of group) {
      const before = out.at(-1)?.at(-1);
      const isNew = before === undefined || isRuledOff(look, before, s) || (isCell(before) && isCell(s)) || (!hasWords(before) && !hasWords(s));
      if (isNew) out.push([s]); else out.at(-1)?.push(s);
    }
    return out;
  });
}

/** For every line in a row of a table, the other cells of that row. Two columns of running text are no table. */
export function rowsOfTables(look: PageLook): ReadonlyMap<SeenLine, Lines> {
  const groups = paragraphsOf(look.lines);
  const running = new Set(groups.filter(isRunning).flat());
  const firsts = new Set(groups.map(([s]) => s));
  return new Map(look.lines.flatMap((s) => {
    const beside = besideOf(look.lines, s);
    const row = [s, ...beside];
    const long = row.filter((o) => running.has(o)).length;
    const isTable = beside.length > 0 && (long * 2 < row.length || (long < row.length && row.every((o) => firsts.has(o))));
    return isTable ? [[s, beside] as const] : [];
  }));
}
