import type { PageBox, PageTextLine } from '../types.pageWork';

/** A point on the page: parts of its width and height. */
export type PagePoint = readonly [number, number];

const right = (b: PageBox): number => b.x + b.w;
const bottom = (b: PageBox): number => b.y + b.h;

function distance(b: PageBox, [x, y]: PagePoint): number {
  const dx = Math.max(b.x - x, 0, x - right(b));
  const dy = Math.max(b.y - y, 0, y - bottom(b));
  // A finger is easily a little above or below its line, but seldom in the wrong column.
  return Math.hypot(dx * 2, dy);
}

/** The line at a point, or the nearest one when it is close enough. */
export function lineAt(lines: readonly PageTextLine[], point: PagePoint, reach = 0.04): number {
  let best = -1;
  let bestDistance = reach;
  lines.forEach((line, i) => {
    const d = distance(line, point);
    if (d < bestDistance || (d === 0 && best === -1)) { best = i; bestDistance = d; }
  });
  return best;
}

/** Whether a word is on the reading side of x: at it or after it. */
const startsBy = (word: PageBox, x: number, rtl: boolean): boolean => (rtl ? word.x < x : right(word) > x);
const endsBy = (word: PageBox, x: number, rtl: boolean): boolean => (rtl ? right(word) > x : word.x < x);

function around(words: readonly PageBox[], line: PageBox): PageBox | null {
  if (words.length === 0) return null;
  const x = Math.min(...words.map((w) => w.x));
  return { x, y: line.y, w: Math.max(...words.map(right)) - x, h: line.h };
}

/**
 * The text between two points, whole words at a time, the way a word processor selects it: from the
 * first point to the end of its line, all lines between, and the last line up to the second point.
 * Returns one box per line and the words.
 */
export function selectText(lines: readonly PageTextLine[], from: PagePoint, to: PagePoint): { readonly boxes: readonly PageBox[]; readonly text: string } {
  let a = lineAt(lines, from);
  let b = lineAt(lines, to, Number.POSITIVE_INFINITY);
  if (a < 0 || b < 0) return { boxes: [], text: '' };
  let [start, end] = [from, to];
  if (a > b) { [a, b] = [b, a]; [start, end] = [to, from]; }

  const boxes: PageBox[] = [];
  const text: string[] = [];
  for (let i = a; i <= b; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    let words = line.words;
    if (a === b) {
      const [low, high] = start[0] <= end[0] ? [start[0], end[0]] : [end[0], start[0]];
      words = words.filter((w) => right(w) > low && w.x < high);
      // A tap marks the word under the finger.
      if (words.length === 0) {
        const nearest = [...line.words].sort((p, q) => distance(p, start) - distance(q, start))[0];
        words = nearest === undefined ? [] : [nearest];
      }
    } else if (i === a) {
      words = words.filter((w) => startsBy(w, start[0], line.rtl));
    } else if (i === b) {
      words = words.filter((w) => endsBy(w, end[0], line.rtl));
    }
    const box = around(words, line);
    if (box === null) continue;
    boxes.push(box);
    text.push(words.map((w) => w.text).join(' '));
  }
  return { boxes, text: text.join(' ') };
}
