import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { areaOf, around, heightOf, middleIn, shared, sharedArea, touches, widthOf, type Box } from './boxes';
import type { PageArt, PlacedPicture } from './pageArt';
import type { FoundTable } from './tableFinder';
import { boxOfItem } from './textStyles';

/** Decides which pictures and drawn charts of a page are worth keeping, and what belongs to one picture. */

export interface PagePicture {
  readonly box: Box;
  /** A single stored picture, or a part of the page (a drawn chart, a picture in strips). */
  readonly source: { readonly kind: 'stored'; readonly picture: PlacedPicture } | { readonly kind: 'region' };
}

const GRID = 6;
const isCover = (box: Box, art: PageArt): boolean => areaOf(box) > art.width * art.height * 0.85;

/** A strip of color right across the page with a title on it. */
const isBand = (box: Box, art: PageArt, items: readonly PdfJsTextItem[]): boolean =>
  widthOf(box) > art.width * 0.95 && items.some((it) => middleIn(boxOfItem(it, art.height), box));

/** Groups of shapes that touch each other, found on a coarse grid. */
function groupsOfShapes(art: PageArt, tables: readonly FoundTable[]): readonly { readonly box: Box; readonly members: PageArt['shapes'] }[] {
  const cols = Math.ceil(art.width / GRID) + 1;
  const rows = Math.ceil(art.height / GRID) + 1;
  const owner = new Int32Array(cols * rows).fill(-1);
  const parent: number[] = [];
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    return r;
  };
  const shapes = art.shapes.filter((s) => !s.white && areaOf(s.box) < art.width * art.height * 0.3
    && (s.bent || widthOf(s.box) < art.width * 0.75) && !tables.some((t) => !s.bent && middleIn(s.box, { x0: t.box.x0 - 3, y0: t.box.y0 - 3, x1: t.box.x1 + 3, y1: t.box.y1 + 3 })));
  shapes.forEach((s, i) => {
    parent.push(i);
    for (let row = Math.max(0, Math.floor(s.box.y0 / GRID)); row <= Math.min(rows - 1, Math.floor(s.box.y1 / GRID) + 1); row += 1) {
      for (let col = Math.max(0, Math.floor(s.box.x0 / GRID)); col <= Math.min(cols - 1, Math.floor(s.box.x1 / GRID) + 1); col += 1) {
        const at = row * cols + col;
        const other = owner[at] ?? -1;
        if (other >= 0) parent[root(i)] = root(other);
        owner[at] = i;
      }
    }
  });
  const groups = new Map<number, (typeof shapes)[number][]>();
  shapes.forEach((s, i) => { groups.set(root(i), [...(groups.get(root(i)) ?? []), s]); });
  return [...groups.values()].map((members) => ({ box: around(members.map((m) => m.box)), members }));
}

/** Three or more solid bars of different lengths that start from the same line. */
function hasBars(members: PageArt['shapes'], words: readonly Box[]): boolean {
  const bars = members.filter((m) => m.filled && !m.bent && widthOf(m.box) > 3 && heightOf(m.box) > 3 && !words.some((w) => middleIn(w, m.box))).map((m) => m.box);
  return bars.some((b) => {
    const standing = bars.filter((o) => Math.abs(o.y1 - b.y1) < 1 && Math.abs(widthOf(o) - widthOf(b)) < 1);
    const lying = bars.filter((o) => Math.abs(o.x0 - b.x0) < 1 && Math.abs(heightOf(o) - heightOf(b)) < 1);
    return new Set(standing.map((o) => Math.round(heightOf(o)))).size >= 3 || new Set(lying.map((o) => Math.round(widthOf(o)))).size >= 3;
  });
}

function findCharts(art: PageArt, items: readonly PdfJsTextItem[], tables: readonly FoundTable[]): readonly Box[] {
  const words = items.filter((it) => (it.str ?? '').trim().length > 0).map((it) => ({ box: boxOfItem(it, art.height), size: Math.hypot(it.transform?.[2] ?? 0, it.transform?.[3] ?? 0), letters: (it.str ?? '').trim().length }));
  const sizes = words.map((w) => w.size).sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)] ?? 11;
  const charts: Box[] = [];
  for (const { box, members } of groupsOfShapes(art, tables)) {
    if (widthOf(box) < 45 || heightOf(box) < 45 || areaOf(box) > art.width * art.height * 0.75) continue;
    const bent = members.filter((m) => m.bent && Math.max(widthOf(m.box), heightOf(m.box)) > 4).length;
    if (bent < 2 && !hasBars(members, words.map((w) => w.box))) continue;
    const inside = words.filter((w) => middleIn(w.box, box));
    // A decorated heading or a panel with sentences on it is not a chart: its words stay words.
    if (inside.some((w) => w.size > body * 1.6 || w.letters > 60)) continue;
    if (inside.reduce((n, w) => n + areaOf(w.box), 0) > areaOf(box) * 0.3) continue;
    // The names and numbers along the axes belong to it.
    let whole = box;
    for (let turn = 0; turn < 3; turn += 1) {
      const near = words.filter((w) => w.letters <= 24 && touches(w.box, whole, 9) && !middleIn(w.box, whole)
        && !words.some((o) => o !== w && Math.abs(o.box.y1 - w.box.y1) < 3 && !touches(o.box, whole, 9) && o.box.x0 - w.box.x1 < w.size * 1.5 && w.box.x0 - o.box.x1 < w.size * 1.5));
      if (near.length === 0) break;
      whole = around([whole, ...near.map((w) => w.box)]);
    }
    charts.push({ x0: Math.max(0, whole.x0 - 2), y0: Math.max(0, whole.y0 - 2), x1: Math.min(art.width, whole.x1 + 2), y1: Math.min(art.height, whole.y1 + 2) });
  }
  return charts;
}

/** Pictures that were cut into strips when the file was made. */
function joinStrips(pictures: readonly PlacedPicture[]): readonly PagePicture[] {
  const groups: PlacedPicture[][] = [];
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 1.5;
  for (const p of pictures) {
    const group = groups.find((g) => g.some((o) =>
      (same(o.box.x0, p.box.x0) && same(o.box.x1, p.box.x1) && (same(o.box.y1, p.box.y0) || same(o.box.y0, p.box.y1))) ||
      (same(o.box.y0, p.box.y0) && same(o.box.y1, p.box.y1) && (same(o.box.x1, p.box.x0) || same(o.box.x0, p.box.x1)))));
    if (group === undefined) groups.push([p]);
    else group.push(p);
  }
  return groups.map((g): PagePicture => {
    const [first] = g;
    return g.length === 1 && first !== undefined
      ? { box: first.box, source: { kind: 'stored', picture: first } }
      : { box: around(g.map((p) => p.box)), source: { kind: 'region' } };
  });
}

export function choosePictures(art: PageArt, items: readonly PdfJsTextItem[], tables: readonly FoundTable[]): readonly PagePicture[] {
  const hasWords = art.seenLetters + art.hiddenLetters > 0 && items.length > 0;
  // A picture behind the whole page is the paper (or the scan whose words were read already).
  const stored = joinStrips(art.pictures.filter((p) => !p.faint))
    .filter((p) => widthOf(p.box) >= 9 && heightOf(p.box) >= 9 && !(hasWords && isCover(p.box, art)) && !isBand(p.box, art, items));
  const charts = findCharts(art, items, tables);
  const out: PagePicture[] = [];
  const used = new Set<PagePicture>();
  for (const chart of charts) {
    // Arrows and frames drawn on a picture stay on it.
    const under = stored.filter((p) => sharedArea(p.box, chart) > Math.min(areaOf(p.box), areaOf(chart)) * 0.3);
    under.forEach((p) => used.add(p));
    out.push({ box: around([chart, ...under.map((p) => p.box)]), source: { kind: 'region' } });
  }
  const later: PagePicture[] = [];
  for (const p of stored) {
    if (used.has(p)) continue;
    // The same picture drawn twice at one place, or a picture made of layers.
    const over = later.find((o) => sharedArea(o.box, p.box) > Math.min(areaOf(o.box), areaOf(p.box)) * 0.6);
    if (over === undefined) later.push(p);
    else later[later.indexOf(over)] = { box: around([over.box, p.box]), source: { kind: 'region' } };
  }
  return [...out, ...later].sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
}

/** Words that are part of a chart: they are in the picture, so they are not written again. */
export const wordsOutside = (items: readonly PdfJsTextItem[], pictures: readonly PagePicture[], art: PageArt): readonly PdfJsTextItem[] => {
  const charts = pictures.filter((p) => p.source.kind === 'region');
  return charts.length === 0 ? items : items.filter((it) => !charts.some((c) => middleIn(boxOfItem(it, art.height), c.box)));
};

export const besideEachOther = (a: Box, b: Box): boolean => shared(a.y0, a.y1, b.y0, b.y1) > Math.min(heightOf(a), heightOf(b)) * 0.5;
