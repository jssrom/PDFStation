import type { SeenLine, PageLook } from '../direction/pageLook';
import { near } from '../direction/pageLook';
import { reachOf, type Paragraph } from './readParagraphs';
import { placeInLine, type Piece } from './readingOrder';

/** Sets the words of a paragraph in lines again, in the room it has on the page. */

/** Something to set: a piece that stays, or a new one. Spaces have no width of their own. */
export interface SetPiece extends Piece { readonly width: number; /** Its place in the old text, or -1. */ readonly old: number; /** A new line begins here because the person pressed Enter. */ readonly breaks: boolean }
export interface PlacedPiece { readonly index: number; readonly x: number; readonly y: number; readonly fromRight: boolean; readonly line: number }
export interface Setting { readonly placed: readonly PlacedPiece[]; readonly scale: number; readonly lines: number; /** How far what is under it has to go down. */ readonly push: number }

export interface Room { readonly start: number; readonly end: number; /** How far in the first line begins. */ readonly indent: number; /** The lowest place for a baseline. */ readonly lowest: number; /** As low as it can go without coming nearer to what is under it. */ readonly nice: number; readonly pitch: number; readonly space: number; readonly size: number }

const median = (list: readonly number[], other: number): number => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? other;

/** `shift` tells where the lines of the page are by now: those above may have pushed them down. */
export function roomOf(look: PageLook, p: Paragraph, shift: (s: SeenLine) => number = () => 0): Room {
  const { page } = look;
  const { lines, rtl } = p;
  const [first] = lines;
  const last = lines.at(-1);
  if (first === undefined || last === undefined) return { start: 0, end: 0, indent: 0, lowest: 0, nice: 0, pitch: 0, space: 0, size: 0 };
  const size = median(lines.map((s) => s.line.size), 12);
  const startOf = (s: SeenLine): number => (rtl ? s.line.x1 : s.line.x0);
  const usual = lines.length > 1 ? median(lines.slice(1).map(startOf), startOf(first)) : startOf(first);
  const [x0, x1] = [Math.min(...lines.map((s) => s.line.x0)), Math.max(...lines.map((s) => s.line.x1))];
  const middle = median(lines.map((s) => (s.line.x0 + s.line.x1) / 2), 0);
  const { room } = first;
  let [left, right] = [x0, x1];
  if (p.side === 'middle') {
    const inset = (wall: boolean): number => (wall ? size * 0.4 : page.width * 0.06);
    [left, right] = [Math.min(x0, room.left + inset(room.leftWall)), Math.max(x1, room.right - inset(room.rightWall))];
  } else if (p.side === (rtl ? 'left' : 'right')) {
    // It is lined up on the side where its lines end, so it grows towards the other one.
    if (rtl) right = Math.max(x1, room.right - Math.max(size * 0.3, Math.min(x0 - room.left, page.width * 0.2)));
    else left = Math.min(x0, room.left + Math.max(size * 0.3, Math.min(room.right - x1, page.width * 0.2)));
  } else if (p.side !== 'both') {
    const { end } = reachOf(look, lines, rtl);
    if (rtl) left = Math.min(x0, end); else right = Math.max(x1, end);
  }
  // Another column beside it.
  for (const o of look.lines) {
    if (lines.includes(o) || o.line.y < first.line.y - size || o.line.y - o.line.size * 0.8 > last.line.y + size * 1.3) continue;
    if (o.line.x1 <= x0 + 1) left = Math.max(left, Math.min(x0, o.line.x1 + size * 0.6));
    if (o.line.x0 >= x1 - 1) right = Math.min(right, Math.max(x1, o.line.x0 - size * 0.6));
  }
  // A drawing or a picture beside it, but not one that it stands on.
  for (const [r0, top, r1, bottom] of [...look.shapes.map((s) => s.rect), ...page.pictures.map((o) => o.rect)]) {
    if (top > last.line.y + size * 0.2 || bottom < first.line.y - size * 0.7) continue;
    if (r1 <= x0 + 1) left = Math.max(left, Math.min(x0, r1 + size * 0.4));
    if (r0 >= x1 - 1) right = Math.min(right, Math.max(x1, r0 - size * 0.4));
  }
  if (p.side === 'middle') { const half = Math.min(middle - left, right - middle); [left, right] = [Math.min(x0, middle - half), Math.max(x1, middle + half)]; }
  // The first line may begin further in, or further out, than the others.
  const start = p.side === 'middle' || p.side === (rtl ? 'left' : 'right') ? (rtl ? right : left) : usual;
  const end = rtl ? left : right;
  const indent = start === usual ? (rtl ? start - startOf(first) : startOf(first) - start) : 0;

  let lowest = page.height * 0.965;
  let nice = lowest;
  const here = shift(last);
  const block = (y: number): void => { if (y > last.line.y + 1) lowest = Math.min(lowest, y - size * 0.3); };
  for (const o of look.lines) if (!lines.includes(o) && o.line.y > last.line.y + 1 && o.line.x1 > left && o.line.x0 < right) {
    const y = o.line.y + shift(o) - here;
    block(y - o.line.size * 0.8);
    nice = Math.min(nice, y - Math.min(y - last.line.y, Math.max(o.line.size, size) * 3));
  }
  for (const rect of [...look.shapes.map((s) => s.rect), ...page.pictures.map((o) => o.rect)]) {
    if (rect[2] <= left || rect[0] >= right) continue;
    if (rect[1] > last.line.y + size * 0.3) block(rect[1] - size * 0.2);
    else if (rect[1] <= first.line.y && rect[3] > last.line.y + size * 0.2) block(rect[3]);
  }
  const downs = lines.slice(1).map((s, i) => s.line.y - (lines[i]?.line.y ?? 0));
  const others = look.lines.flatMap((s) => { const below = look.lines.filter((o) => o.room.key === s.room.key && near(o.line.size, size, size * 0.1) && near(s.line.size, size, size * 0.1) && o.line.y > s.line.y + size * 0.8 && o.line.y < s.line.y + size * 2.2 && o.line.x0 < s.line.x1 && o.line.x1 > s.line.x0).map((o) => o.line.y - s.line.y); return below.length === 0 ? [] : [Math.min(...below)]; });
  const gaps = (line: number): readonly number[] => { const own = p.pieces.filter((o) => o.line === line && o.clusters.length > 0).sort((a, b) => a.x0 - b.x0); return own.slice(1).map((o, i) => o.x0 - (own[i]?.x1 ?? 0)).filter((g) => g > size * 0.14 && g < size); };
  const all = lines.map((_, i) => gaps(i));
  // Lines that are spread over the whole width have wide spaces. The last one has them as they are.
  const space = p.side === 'both' ? median(all.at(-1) ?? [], size * 0.27) : median(all.flat(), size * 0.27);
  return { start, end, indent, lowest, nice: Math.min(nice, lowest), pitch: median(downs, median(others, size * (rtl ? 1.6 : 1.3))), space: Math.min(space, size * 0.45), size };
}

/** Puts the pieces in lines. Null when there is no room for them in this size. */
function setWith(p: Paragraph, pieces: readonly SetPiece[], room: Room, keep: number, scale: number, pitch: number, lowest: number): Setting | null {
  const { rtl, lines: old } = p;
  const [first] = old;
  if (first === undefined) return null;
  const width = Math.abs(room.end - room.start);
  const space = room.space * scale;
  // Pieces that touch each other stay together.
  const words: { from: number; to: number; width: number; breaks: boolean }[] = [];
  const innerGap = (i: number): number => {
    const [a, b] = [pieces[i - 1], pieces[i]];
    const [p0, p1] = [p.pieces[a?.old ?? -1], p.pieces[b?.old ?? -1]];
    if (a === undefined || b === undefined || p0 === undefined || p1 === undefined || b.old !== a.old + 1 || p0.line !== p1.line) return 0;
    const gap = Math.max(p1.x0 - p0.x1, p0.x0 - p1.x1);
    return Math.abs(gap) < room.size * 0.14 ? gap * scale : 0;
  };
  let breaks = false;
  pieces.forEach((piece, i) => {
    if (piece.kind === 'space') { if (piece.breaks) breaks = true; return; }
    const last = words.at(-1);
    if (last?.to === i && i > 0 && pieces[i - 1]?.kind !== 'space') { last.to = i + 1; last.width += piece.width * scale + innerGap(i); return; }
    words.push({ from: i, to: i + 1, width: piece.width * scale, breaks });
    breaks = false;
  });
  const lines: (typeof words)[] = [];
  let used = 0;
  const lineOf = (w: (typeof words)[number]): number => p.pieces[pieces[w.from]?.old ?? -1]?.line ?? -1;
  for (const w of words) {
    const line = lines.at(-1);
    // Lines above the first change are left as they are.
    const kept = scale === 1 && lineOf(w) >= 0 && lineOf(w) < keep;
    const room1 = width - (lines.length <= 1 ? room.indent : 0);
    const before = line?.at(-1);
    const sameAsBefore = kept && before !== undefined && lineOf(before) === lineOf(w);
    if (line === undefined || (!sameAsBefore && (kept || w.breaks || (before !== undefined && lineOf(before) >= 0 && lineOf(before) < keep && scale === 1) || used + space * (p.side === 'both' ? 0.9 : 1) + w.width > room1 + 0.75))) { lines.push([w]); used = w.width; } else { line.push(w); used += space + w.width; }
  }
  const yOf = (i: number): number => {
    const own = old[i]?.line.y;
    if (own !== undefined && Math.abs(pitch - room.pitch) < 0.01) return own;
    return old.length > 0 && Math.abs(pitch - room.pitch) < 0.01 ? (old.at(-1)?.line.y ?? 0) + (i - old.length + 1) * pitch : first.line.y + i * pitch;
  };
  if (lines.length > 0 && yOf(lines.length - 1) > Math.max(lowest, old.at(-1)?.line.y ?? 0) + 0.5) return null;
  if (words.some((w) => w.width > width + 1)) return null;

  const placed: PlacedPiece[] = [];
  lines.forEach((line, n) => {
    const list = line.flatMap((w, k) => [...(k === 0 ? [] : [-1]), ...Array.from({ length: w.to - w.from }, (_, i) => w.from + i)]);
    const order = placeInLine(list.map((i): Piece => pieces[i] ?? { text: ' ', kind: 'space' }), rtl);
    const natural = line.reduce((sum, w) => sum + w.width, 0);
    const gaps = line.length - 1;
    const own = width - (n === 0 ? room.indent : 0);
    const lastOne = n === lines.length - 1 || lines[n + 1]?.[0]?.breaks === true;
    const spread = p.side === 'both' && !lastOne && gaps > 0 ? Math.min((own - natural) / gaps, room.size * 1.2) : space;
    // A line that has all its words where they were keeps its own spaces.
    const oldGap = (left: number, right: number): number | null => {
      const [a, b] = [p.pieces[pieces[left]?.old ?? -1], p.pieces[pieces[right]?.old ?? -1]];
      return scale !== 1 || p.side === 'both' || a === undefined || b === undefined || a.line !== b.line || Math.abs((pieces[left]?.old ?? 0) - (pieces[right]?.old ?? 0)) !== 2 || b.x0 < a.x1 || b.x0 - a.x1 > room.size * 0.7 ? null : b.x0 - a.x1;
    };
    const row = order.map((o) => ({ ...o, piece: list[o.index] ?? -1 }));
    const widths = row.map((o, i): number => {
      if (o.piece >= 0) return (pieces[o.piece]?.width ?? 0) * scale;
      return oldGap(row[i - 1]?.piece ?? -1, row[i + 1]?.piece ?? -1) ?? spread;
    });
    const inner = row.map((o, i): number => { const next = row[i + 1]; return next === undefined || o.piece < 0 || next.piece < 0 ? 0 : innerGap(Math.max(o.piece, next.piece)) * (Math.abs(o.piece - next.piece) === 1 ? 1 : 0); });
    const total = widths.reduce((a, b) => a + b, 0) + inner.reduce((a, b) => a + b, 0);
    const indent = n === 0 ? room.indent : 0;
    const { side } = p;
    const oldMiddle = old.map((s) => (s.line.x0 + s.line.x1) / 2);
    let x = side === 'middle' ? median(oldMiddle, 0) - total / 2
      : (side === 'both' ? rtl : side === 'right') ? (rtl ? room.start - indent : Math.max(...old.map((s) => s.line.x1))) - total
        : rtl ? Math.min(...old.map((s) => s.line.x0)) : room.start + indent;
    row.forEach((o, i) => {
      if (o.piece >= 0) placed.push({ index: o.piece, x, y: yOf(n), fromRight: o.fromRight, line: n });
      x += (widths[i] ?? 0) + (inner[i] ?? 0);
    });
  });
  return { placed, scale, lines: lines.length, push: Math.max(0, yOf(lines.length - 1) - Math.max(room.nice, old.at(-1)?.line.y ?? 0)) };
}

/**
 * Tries the size it has, with more room below if `canPush` says that what is under it can go down. Then lines
 * that stand closer together, then smaller letters.
 */
export function setLines(p: Paragraph, pieces: readonly SetPiece[], room: Room, keep: number, canPush: (by: number) => boolean): Setting | null {
  const free = setWith(p, pieces, room, keep, 1, room.pitch, Infinity);
  if (free !== null && (free.push < 0.05 || canPush(free.push))) return free;
  const tight = Math.min(room.pitch, room.size * (p.rtl ? 1.35 : 1.18));
  for (const scale of [1, 0.95, 0.9, 0.85, 0.8]) {
    for (const pitch of scale === 1 ? [room.pitch, (room.pitch + tight) / 2, tight] : [tight * scale]) {
      const set = setWith(p, pieces, room, keep, scale, pitch, room.lowest);
      if (set !== null) return { ...set, push: 0 };
    }
  }
  return null;
}
