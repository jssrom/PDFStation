import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';

/**
 * Rebuilds a page's text from the glyphs MuPDF draws, using where each glyph stands on the page.
 *
 * Two readings of the same page are put together:
 * - the drawing itself (one entry per glyph): exact positions and widths, nothing dropped or
 *   repeated, but a dotted letter can come out as a dotless base plus an unnamed dot;
 * - MuPDF's structured text: the letters from /ActualText, but some are repeated or dropped and the
 *   order inside a line cannot be relied on.
 * Positions come from the first, and the letter comes from the second only where the first does not
 * know it. A glyph neither reading can name stays U+FFFD: a letter is never guessed.
 */

export type Matrix6 = readonly [number, number, number, number, number, number];

interface MuPdfFont {
  getName(): string;
  advanceGlyph(gid: number, wmode?: number): number;
}
interface MuPdfText {
  walk(walker: {
    showGlyph(font: MuPdfFont, trm: readonly number[], gid: number, unicode: number, wmode: number): void;
  }): void;
}
interface MuPdfStructuredText {
  walk(walker: { onChar?(c: string, origin: readonly number[]): void }): void;
  destroy?(): void;
}
export interface MuPdfGlyphPage {
  toStructuredText(options: string): MuPdfStructuredText;
  run(device: unknown, matrix: readonly number[]): void;
  getTransform(): readonly number[];
  destroy?(): void;
}
type TextCallback = (text: MuPdfText, ctm: readonly number[]) => void;
type StrokeTextCallback = (text: MuPdfText, stroke: unknown, ctm: readonly number[]) => void;
export interface MuPdfDeviceRuntime {
  readonly Device: new (callbacks: {
    fillText: TextCallback;
    clipText: TextCallback;
    ignoreText: TextCallback;
    strokeText: StrokeTextCallback;
    clipStrokeText: StrokeTextCallback;
  }) => { close?(): void; destroy?(): void };
}

export interface GlyphTextResult {
  readonly items: readonly PdfJsTextItem[];
  /** Letters drawn on the page. */
  readonly letters: number;
  /** Letters (or the dots that tell them apart) the file does not name. */
  readonly lostLetters: number;
}

const IDENTITY: Matrix6 = [1, 0, 0, 1, 0, 0];
const LOST = '\uFFFD';
const ARABIC_BASE_RX = /[\u0620-\u064A\u066E-\u066F\u0671-\u06D3\u06D5\u06EE-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08C9]/;
const MARK_RX = /^\p{M}+$/u;
const LAM_ALEF_RX = /^\u0644\p{M}*[\u0622\u0623\u0625\u0627]/u;
const LEADING_MARK_RX = /^\p{M}/u;
// Letters without their dots. Real text (outside a few manuscripts) never holds these; a PDF does
// when the dots are drawn as a separate glyph. ں is left out because Urdu ends words with it.
const DOTLESS_RX = /[\u066E\u066F\u06A1]/;
const LTR_CHAR_RX = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9\u0660-\u0669\u06F0-\u06F9]/u;
// Kept inside a number, code, address or link when it stands between two of its characters.
const LTR_JOINER_RX = /[.,:/\\@_\-+&=#~?%'\u2019\u066B\u066C]/;

interface Glyph {
  /** Position along the line and across it, with the text turned upright. */
  along: number;
  readonly across: number;
  advance: number;
  readonly size: number;
  readonly angle: number;
  readonly originX: number;
  readonly originY: number;
  readonly font: string;
  readonly gid: number;
  /** Glyphs drawn by one text call share a number: a base and its dots nearly always do. */
  readonly call: number;
  text: string;
}

interface Placed {
  readonly glyph: Glyph;
  readonly text: string;
}

function concat(m: readonly number[], n: readonly number[]): Matrix6 {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [na = 1, nb = 0, nc = 0, nd = 1, ne = 0, nf = 0] = n;
  return [a * na + b * nc, a * nb + b * nd, c * na + d * nc, c * nb + d * nd, e * na + f * nc + ne, e * nb + f * nd + nf];
}

function invert(m: readonly number[]): Matrix6 {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-9) return IDENTITY;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** Turns shaped letters (ﻼ) into plain ones and leaves everything else (½, …) as it is. */
const plainLetters = (s: string): string => s.replace(/[\uFB50-\uFDFF\uFE70-\uFEFF]+/g, (m) => m.normalize('NFKC'));
const baseLetters = (s: string): string => s.normalize('NFKC').replace(/[^\p{L}]/gu, '');

function groupBy<K, T>(values: Iterable<T>, keyOf: (value: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const value of values) {
    const key = keyOf(value);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [value]);
    else group.push(value);
  }
  return groups;
}

function readGlyphs(page: MuPdfGlyphPage, runtime: MuPdfDeviceRuntime): Glyph[] {
  const glyphs: Glyph[] = [];
  let call = 0;
  const collect = (text: MuPdfText, ctm: readonly number[]): void => {
    call += 1;
    let last: Glyph | undefined;
    const drawn: Glyph[] = [];
    text.walk({
      showGlyph(font, trm, gid, unicode, wmode) {
        const char = unicode > 0 ? String.fromCodePoint(unicode) : LOST;
        if (gid < 0) {
          // One glyph can stand for several letters (لا): the rest follow it, in reading order.
          if (last !== undefined) last.text += char;
          return;
        }
        const m = concat(trm, ctm);
        const size = Math.hypot(m[2], m[3]);
        const angle = Math.atan2(m[1], m[0]);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        last = {
          along: m[4] * cos + m[5] * sin,
          across: m[5] * cos - m[4] * sin,
          advance: font.advanceGlyph(gid, wmode) * Math.hypot(m[0], m[1]),
          size,
          angle: Math.round((angle * 180) / Math.PI),
          originX: m[4],
          originY: m[5],
          font: font.getName(),
          gid,
          call,
          text: char,
        };
        drawn.push(last);
      },
    });
    // Some embedded fonts give their letters no width. A glyph without width next to one that has
    // it is something else: a dot, hamza or vowel mark.
    if (drawn.every((g) => g.advance < g.size * 0.01)) {
      for (const g of drawn) if (/[\p{L}\p{N}]/u.test(g.text)) g.advance = g.size * 0.45;
    }
    // Chrome can put the space of "هذه كلمة" somewhere else, when the ك reaches over it. It was drawn between the two.
    drawn.forEach((g, i) => {
      const [a, b] = [drawn[i - 1], drawn[i + 1]];
      if (g.text.trim().length > 0 || a === undefined || b === undefined || a.text.trim().length === 0 || b.text.trim().length === 0 || a.across !== b.across) return;
      const [left, right] = a.along < b.along ? [a, b] : [b, a];
      if (g.along < left.along || g.along > right.along) g.along = right.along - 0.001;
    });
    glyphs.push(...drawn);
  };
  const onStroke: StrokeTextCallback = (text, _stroke, ctm) => {
    collect(text, ctm);
  };
  const device = new runtime.Device({
    fillText: collect,
    clipText: collect,
    ignoreText: collect,
    strokeText: onStroke,
    clipStrokeText: onStroke,
  });
  try {
    page.run(device, IDENTITY);
    device.close?.();
  } finally {
    device.destroy?.();
  }
  return withoutStretches(flattenMarks(dropOverprinted(glyphs)));
}

/** Text drawn twice at nearly the same place (fill plus outline, a shadow, false bold) is one text. */
function dropOverprinted(glyphs: readonly Glyph[]): Glyph[] {
  const seen = new Map<string, Glyph[]>();
  return glyphs.filter((g) => {
    if (g.advance <= 0) return true;
    const key = `${g.text}|${String(Math.round(g.originY / 4))}`;
    const near = seen.get(key) ?? [];
    const tolerance = g.size * 0.12;
    const copy = near.some(
      (o) => o.call !== g.call && Math.abs(o.originX - g.originX) <= tolerance && Math.abs(o.originY - g.originY) <= tolerance,
    );
    if (!copy) seen.set(key, [...near, g]);
    return !copy;
  });
}

/** Signs that people do write between two Arabic letters. Any other sign there has no meaning. */
const BETWEEN_LETTERS_RX = /[\d\s.,;:!?()[\]{}/\-\u2010-\u2015+=\u00D7\u00F7"'%\u2026\u00AB\u00BB\u201C-\u201F]/;
const isArabicSign = (text: string): boolean => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
const isArabicBase = (g: Glyph): boolean => ARABIC_BASE_RX.test(plainLetters(g.text));

/**
 * Some fonts (Amiri) give their vowel marks a width, and the file moves them back over the letter. A
 * sign without a meaning that lies on top of a letter is such a mark.
 */
function flattenMarks(glyphs: readonly Glyph[]): readonly Glyph[] {
  for (const letters of groupBy(glyphs, (g) => g.call).values()) {
    const bases = letters.filter((g) => isArabicBase(g) && g.advance > 0);
    if (bases.length === 0) continue;
    for (const g of letters) {
      if (g.advance <= 0 || isArabicSign(g.text) || BETWEEN_LETTERS_RX.test(g.text)) continue;
      const covered = bases.some((b) => Math.abs(b.across - g.across) < b.size && Math.min(b.along + b.advance, g.along + g.advance) - Math.max(b.along, g.along) > Math.min(g.advance, b.advance) * 0.55);
      if (covered) g.advance = 0;
    }
  }
  return glyphs;
}

/**
 * Justified Arabic is made wider with small strokes between two joined letters (ـــ). LibreOffice
 * writes them under the name of whatever glyph comes to hand, so "التقرير" came out as "التقريppر".
 * One and the same glyph, several times in a row and always between two Arabic letters, is a stroke. A
 * sign that can be meant, such as ".." or "11", has to overlap itself too, which written text never does.
 */
function withoutStretches(glyphs: readonly Glyph[]): Glyph[] {
  const drop = new Set<Glyph>();
  const ends = new Map<Glyph, readonly [Glyph, Glyph]>();
  const inside = new Map<string, { readonly runs: Glyph[][]; elsewhere: number }>();
  const lines = [...groupBy(glyphs.filter((g) => g.advance > 0 && g.text.trim().length > 0), (g) => `${String(g.angle)}|${String(Math.round(g.across))}`).values()];
  const touches = (a: Glyph | undefined, b: Glyph | undefined): boolean => a !== undefined && b !== undefined && b.along - (a.along + a.advance) < Math.max(a.size, b.size) * 0.12;
  const overlaps = (run: readonly Glyph[]): boolean => run.some((g, i) => { const next = run[i + 1]; return next !== undefined && next.along - g.along < g.advance * 0.8; });
  for (const line of lines) {
    line.sort((a, b) => a.along - b.along);
    for (let i = 0; i < line.length;) {
      const first = line[i];
      let end = i + 1;
      if (first === undefined) break;
      while (line[end]?.gid === first.gid && line[end]?.font === first.font && touches(line[end - 1], line[end])) end += 1;
      if (!isArabicSign(first.text)) {
        const key = `${first.font}|${String(first.gid)}`;
        const seen = inside.get(key) ?? { runs: [], elsewhere: 0 };
        const [left, right] = [line[i - 1], line[end]];
        if (touches(left, first) && touches(line[end - 1], right) && left !== undefined && right !== undefined && isArabicBase(left) && isArabicBase(right)) { seen.runs.push(line.slice(i, end)); ends.set(first, [left, right]); }
        else seen.elsewhere += 1;
        inside.set(key, seen);
      }
      i = end;
    }
  }
  for (const { runs, elsewhere } of inside.values()) {
    const text = runs[0]?.[0]?.text ?? '';
    const long = runs.filter((r) => r.length > 1 && (!BETWEEN_LETTERS_RX.test(text) || overlaps(r))).length;
    // A letter that the file does not name can come twice in a row as well, but seldom on one page.
    const enough = runs.some(overlaps) ? 1 : text === LOST ? 3 : BETWEEN_LETTERS_RX.test(text) ? Infinity : 1;
    if (long >= enough && elsewhere <= runs.length * 0.1) for (const run of runs) {
      for (const g of run) drop.add(g);
      // The letter takes the room of its stroke, so that no gap is left in the word.
      const [left, right] = (run[0] === undefined ? undefined : ends.get(run[0])) ?? [];
      if (left !== undefined && right !== undefined) left.advance = Math.max(left.advance, right.along - left.along);
    }
  }
  return drop.size === 0 ? [...glyphs] : glyphs.filter((g) => !drop.has(g));
}

type OriginLookup = (g: Glyph) => string;

/** The structured text's characters, looked up by the exact origin of the glyph they came from. */
function readStructuredText(page: MuPdfGlyphPage): OriginLookup {
  const cells = new Map<string, { readonly x: number; readonly y: number; readonly c: string }[]>();
  const st = page.toStructuredText('inhibit-spaces,preserve-whitespace');
  st.walk({
    onChar(c, origin) {
      const x = origin[0] ?? 0;
      const y = origin[1] ?? 0;
      const key = `${String(Math.round(x))}|${String(Math.round(y))}`;
      const cell = cells.get(key);
      if (cell === undefined) cells.set(key, [{ x, y, c }]);
      else cell.push({ x, y, c });
    },
  });
  st.destroy?.();
  return (g) => {
    const near: { readonly c: string; readonly away: number }[] = [];
    const cx = Math.round(g.originX);
    const cy = Math.round(g.originY);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const ch of cells.get(`${String(cx + dx)}|${String(cy + dy)}`) ?? []) {
          const away = Math.max(Math.abs(ch.x - g.originX), Math.abs(ch.y - g.originY));
          if (away <= 0.15) near.push({ c: ch.c, away });
        }
      }
    }
    // The next letter's marks can start a hair's breadth away.
    const closest = Math.min(...near.map((n) => n.away));
    return near.filter((n) => n.away <= closest + 0.02).map((n) => n.c).join('');
  };
}

/**
 * Puts one glyph's /ActualText letters in reading order. The structured text lists them from left
 * to right or from right to left; a letter comes before its own marks either way.
 */
function orderCluster(raw: string, found: string): string {
  const chars = Array.from(plainLetters(found));
  const own = baseLetters(raw).at(0);
  const first = chars[0] ?? '';
  const backwards = LEADING_MARK_RX.test(first) || (own !== undefined && first !== own && chars.at(-1) === own);
  const ordered = backwards ? chars.reverse() : chars;
  // A letter whose mark is drawn at exactly the same spot is handed over twice, marks and all.
  const known = baseLetters(raw).length;
  const syllables = ordered.join('').match(/\P{M}\p{M}*/gu) ?? [];
  if (known > 1 && syllables.length > known) {
    const once = syllables.filter((part, i) => part !== syllables[i - 1]);
    if (once.length === known) return once.join('').normalize('NFC');
  }
  const bases = ordered.filter((c) => !MARK_RX.test(c));
  const [letter] = bases;
  if (letter !== undefined && bases.length > 1 && bases.every((c) => c === letter) && known <= 1) {
    return [letter, ...new Set(ordered.filter((c) => MARK_RX.test(c)))].join('').normalize('NFC');
  }
  const out: string[] = [];
  let marks = new Set<string>();
  for (const c of ordered) {
    if (!MARK_RX.test(c)) marks = new Set();
    else if (marks.has(c)) continue;
    else marks.add(c);
    out.push(c);
  }
  return out.join('').normalize('NFC');
}

/** A real combining mark or its shaped form; "\u02DC" and the like only turn into one when normalized. */
const markText = (g: Glyph): string => plainLetters(g.text).replace(/[\s\u0640]/g, '');
const isMark = (g: Glyph): boolean => MARK_RX.test(markText(g));

/**
 * Glyphs that take no room of their own: dots, hamza and vowel marks. The file often has no letter
 * for them, or a meaningless one ("#", "m"), so what they are called is not looked at.
 */
const takesNoRoom = (g: Glyph): boolean => g.advance < g.size * 0.01;

function findBase(mark: Glyph, bases: readonly Glyph[], sameCall: readonly Glyph[]): Glyph | undefined {
  let best: Glyph | undefined;
  let bestDistance = Infinity;
  for (const b of sameCall.length > 0 ? sameCall : bases) {
    if (b.angle !== mark.angle || Math.abs(b.across - mark.across) > b.size * 1.2) continue;
    const distance = Math.max(b.along - mark.along, mark.along - (b.along + b.advance), 0);
    if (distance < bestDistance && distance <= b.size * 0.5) {
      best = b;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * What dots, hamzas and rings make of the shape under them: one below turns ح into ج. LibreOffice names a
 * dot after the first letter it was drawn on, so in "الأدوات" the د was called أ after the hamza beside it.
 */
type Dots = 'one-below' | 'one-above' | 'two-above' | 'two-below' | 'three-above' | 'three-below' | 'hamza-above' | 'hamza-below' | 'madda';
const SHAPES: readonly (readonly [bare: string, dotted: Partial<Record<Dots, string>>])[] = [
  ['\u066E\u0649', { 'one-below': 'ب', 'one-above': 'ن', 'two-above': 'ت', 'two-below': 'ي', 'three-above': 'ث', 'three-below': 'پ', 'hamza-above': 'ئ' }],
  ['ح', { 'one-below': 'ج', 'one-above': 'خ', 'three-below': 'چ' }],
  ['د', { 'one-above': 'ذ' }], ['ر', { 'one-above': 'ز', 'three-above': 'ژ' }], ['س', { 'three-above': 'ش' }], ['ص', { 'one-above': 'ض' }], ['ط', { 'one-above': 'ظ' }], ['ع', { 'one-above': 'غ' }],
  ['\u06A1\u066F', { 'one-above': 'ف', 'two-above': 'ق' }], ['ا', { 'hamza-above': 'أ', 'hamza-below': 'إ', madda: 'آ' }], ['و', { 'hamza-above': 'ؤ' }], ['ه', { 'two-above': 'ة' }],
];
interface Shape { readonly shape: number; readonly dots: Dots | null }
const SHAPE_OF: ReadonlyMap<string, Shape> = new Map(SHAPES.flatMap(([bare, dotted], shape): readonly (readonly [string, Shape])[] => [
  ...Array.from(bare, (c) => [c, { shape, dots: null }] as const),
  ...Object.entries(dotted).map(([dots, c]) => [c, { shape, dots: dots as Dots }] as const),
]));
const withDots = (under: Shape, dots: Dots): string | undefined => SHAPES[under.shape]?.[1][dots];
const shapeOf = (text: string): Shape | undefined => { const letters = baseLetters(text); return letters.length === 1 ? SHAPE_OF.get(letters) : undefined; };

/** What each dot of a font means, from the letters it stands on where the file is clear about them. */
function learnDots(attached: ReadonlyMap<Glyph, readonly Glyph[]>, lookup: OriginLookup): ReadonlyMap<string, Dots> {
  const votes = new Map<string, Map<Dots | 'none', number>>();
  for (const [base, marks] of attached) {
    const under = shapeOf(base.text);
    for (const m of marks) {
      if (isMark(m)) continue;
      const name = baseLetters(lookup(m));
      if (name.length === 0) continue;
      const said = shapeOf(name);
      // A vowel mark stands on every letter, on those that have no dots too.
      const unknown = under === undefined && !isArabicSign(base.text);
      const vote = said === undefined || said.dots === null || (under === undefined && !unknown) ? 'none' : unknown || said.shape === under?.shape ? said.dots : null;
      if (vote === null) continue;
      const count = votes.get(dotKey(m)) ?? new Map<Dots | 'none', number>();
      count.set(vote, (count.get(vote) ?? 0) + 1);
      votes.set(dotKey(m), count);
    }
  }
  const out = new Map<string, Dots>();
  for (const [key, count] of votes) {
    const [first] = [...count].sort((a, b) => b[1] - a[1]);
    const others = [...count.values()].reduce((a, b) => a + b, 0) - (first?.[1] ?? 0);
    if (first !== undefined && first[0] !== 'none' && first[1] >= 2 && first[1] >= others * 4) out.set(key, first[0]);
  }
  return out;
}

/**
 * Puts each dot on a letter that can have it. The hamza of "أد" often hangs nearer to the د, which never
 * has one, and a letter has its dots only once.
 */
function placeDots(marks: readonly Glyph[], bases: readonly Glyph[], dots: ReadonlyMap<string, Dots>, attached: Map<Glyph, Glyph[]>): void {
  // A letter that has its own dots already is not given another one.
  const taken = new Set([...attached].flatMap(([base, list]) => (list.some((m) => !marks.includes(m) && dotsOf(m, dots) !== undefined) ? [base] : [])));
  const choices = marks.flatMap((mark) => {
    const kind = dotsOf(mark, dots);
    if (kind === undefined) return [];
    const near = bases.flatMap((base) => {
      const under = shapeOf(base.text);
      if (under === undefined || withDots(under, kind) === undefined || base.angle !== mark.angle || Math.abs(base.across - mark.across) > base.size * 1.2) return [];
      const distance = Math.max(base.along - mark.along, mark.along - (base.along + base.advance), 0);
      return distance <= base.size * 0.5 ? [{ base, distance }] : [];
    }).sort((a, b) => a.distance - b.distance);
    return near.length === 0 ? [] : [{ mark, near }];
  });
  // First the dots that leave no doubt.
  for (const { mark, near } of choices.sort((a, b) => a.near.length - b.near.length || (a.near[0]?.distance ?? 0) - (b.near[0]?.distance ?? 0))) {
    const base = (near.find((n) => !taken.has(n.base)) ?? near[0])?.base;
    if (base === undefined) continue;
    taken.add(base);
    for (const [owner, list] of attached) if (list.includes(mark)) attached.set(owner, list.filter((m) => m !== mark));
    attached.set(base, [...(attached.get(base) ?? []), mark]);
  }
}

/** A hamza that the file names as one needs no learning. */
const HAMZAS: Readonly<Record<string, Dots>> = { '\u0654': 'hamza-above', '\u0655': 'hamza-below', '\u0653': 'madda' };
const dotsOf = (g: Glyph, dots: ReadonlyMap<string, Dots>): Dots | undefined => HAMZAS[markText(g)] ?? dots.get(dotKey(g));
const dotKey = (g: Glyph): string => `${g.font}|${String(g.gid)}`;

interface NamedGlyphs {
  readonly placed: readonly Placed[];
  readonly letters: number;
  readonly lost: number;
}

function nameGlyphs(glyphs: readonly Glyph[], lookup: OriginLookup): NamedGlyphs {
  // Amiri draws the long stroke of "لك" apart. The file gives it the name of its letter, which would then be there twice.
  const isStroke = (g: Glyph, i: number): boolean => (g.text === LOST || !isArabicSign(g.text)) && [glyphs[i - 1], glyphs[i + 1]].some((o) => o !== undefined && o.call === g.call && o.text !== LOST && o.advance > 0 && isArabicBase(o)
    && Math.abs(o.across - g.across) < 0.1 && o.text === lookup(g) && [o.text, ''].includes(lookup(o)) && Math.min(Math.abs(o.along - g.along - g.advance), Math.abs(g.along - o.along - o.advance)) < g.size * 0.03);
  const bases = glyphs.filter((g, i) => !takesNoRoom(g) && !isStroke(g, i));
  const basesByCall = groupBy(bases, (b) => b.call);
  const attached = new Map<Glyph, Glyph[]>();
  for (const g of glyphs) {
    if (!takesNoRoom(g)) continue;
    const base = findBase(g, bases, basesByCall.get(g.call) ?? []);
    if (base !== undefined) attached.set(base, [...(attached.get(base) ?? []), g]);
  }

  const dots = learnDots(attached, lookup);
  // Only dots whose name cannot be right where they hang are looked at again.
  const astray = [...attached].flatMap(([base, marks]) => {
    const under = shapeOf(base.text);
    return under === undefined ? [] : marks.filter((m) => { const kind = dotsOf(m, dots); const said = shapeOf(lookup(m)); return kind !== undefined && (withDots(under, kind) === undefined || (said !== undefined && said.shape !== under.shape)); });
  });
  if (astray.length > 0) placeDots(astray, bases, dots, attached);
  const moved = new Set(astray);
  // A shape that has its dots drawn apart is bare wherever it stands without them, whatever it is called.
  const dottedApart = new Set([...attached].flatMap(([base, marks]) => (marks.some((m) => dotsOf(m, dots) !== undefined) ? [dotKey(base)] : [])));

  // A glyph under a wrong name ("'" for the end of لا) is called by its letter where it has a hamza. That tells its shape.
  const shapes = new Map<string, Set<number>>();
  for (const g of bases) {
    if (isArabicSign(g.text)) continue;
    for (const m of attached.get(g) ?? []) { const said = shapeOf(lookup(m)); if (said !== undefined) shapes.set(dotKey(g), (shapes.get(dotKey(g)) ?? new Set()).add(said.shape)); }
  }
  const bareShape = (g: Glyph): string | undefined => {
    const [shape, ...others] = shapes.get(dotKey(g)) ?? [];
    return shape === undefined || others.length > 0 || isArabicSign(g.text) ? undefined : SHAPES[shape]?.[0].at(-1);
  };

  let letters = 0;
  let lost = 0;
  const placed = bases.map((g): Placed => {
    const raw = bareShape(g) ?? plainLetters(g.text);
    const marks = attached.get(g) ?? [];
    const usable = (s: string): boolean => !s.includes(LOST) && ARABIC_BASE_RX.test(s.normalize('NFKC'));
    const under = shapeOf(raw);
    // The name on a dot can belong to another letter. The shape under it cannot.
    const fits = (s: string): boolean => { const said = shapeOf(s); return under === undefined || said === undefined || said.shape === under.shape; };
    const says = marks.map(lookup).filter(usable);
    const fromMark = says.find(fits);
    const fromBase = lookup(g);
    const kind = marks.filter((m) => moved.has(m) || says.length === 0).map((m) => dotsOf(m, dots)).find((d) => d !== undefined);
    const drawn = under === undefined ? undefined
      : kind !== undefined ? withDots(under, kind)
        : dottedApart.has(dotKey(g)) && !marks.some((m) => !isMark(m)) ? SHAPES[under.shape]?.[0].replace(/[\u066E\u06A1\u066F\u0649]/g, '') || undefined : undefined;
    let text = raw;
    let named = !raw.includes(LOST) && !DOTLESS_RX.test(raw);
    if (drawn !== undefined) {
      // The vowel marks that belong to it are kept.
      text = `${drawn}${[...new Set(says.filter(fits).flatMap((s) => Array.from(plainLetters(s).normalize('NFC').matchAll(/[\u064B-\u0652\u0670]/g), (m) => m[0])))].join('')}`;
      named = true;
    } else if (says.length > 0 && fromMark === undefined) {
      named = true;
    } else if (fromMark !== undefined) {
      text = orderCluster(raw, fromMark);
      named = true;
    } else if (usable(fromBase) && (!named || !baseLetters(fromBase).includes(baseLetters(raw).charAt(0)))) {
      // When the letter is among them, the rest is a neighbour's text that starts at the same spot.
      text = orderCluster(raw, fromBase);
      named = true;
    } else if (ARABIC_BASE_RX.test(raw) && marks.some((m) => !isMark(m))) {
      // A dot or mark nobody names: the letter under it may be a different one.
      named = false;
    } else if (!/[\p{L}\p{N}]/u.test(raw) && !usable(fromBase) && marks.some((m) => !isMark(m) && !/\p{P}|\p{S}/u.test(m.text))) {
      // A full stop has no dots of its own: this is a letter whose name the file does not give.
      text = LOST;
      named = false;
    } else if (marks.length === 0 && usable(fromBase)) {
      // LibreOffice names a glyph after its first use: every later "لا" is then called "لًا" too.
      text = raw.replace(/\p{M}/gu, (mark) => (fromBase.normalize('NFKD').includes(mark) ? mark : ''));
    }
    // "لاً" is one glyph with a mark over it. What is said about the mark knows only one of the two letters.
    if (LAM_ALEF_RX.test(raw) && baseLetters(text) === 'ل') text = raw;
    for (const m of marks) {
      const mark = markText(m);
      if (isMark(m) && !text.normalize('NFD').includes(mark.normalize('NFD'))) text = `${text}${mark}`;
    }
    if (/\p{L}/u.test(text) || text.includes(LOST)) {
      letters += 1;
      if (!named) lost += 1;
    }
    return { glyph: g, text: text.normalize('NFC') };
  });
  return { placed, letters, lost };
}

/**
 * Some programs (Apache FOP) put one /ActualText on a whole run of glyphs. Its letters are then
 * right but sit on the wrong glyphs, so they are read in the order the glyphs were drawn.
 */
function readRunLevelActualText(call: readonly Glyph[], lookup: OriginLookup): string | null {
  let compared = 0;
  let different = 0;
  for (const g of call) {
    const own = baseLetters(g.text).at(0);
    const said = lookup(g);
    if (own === undefined || said.length === 0) continue;
    compared += 1;
    if (baseLetters(said).at(0) !== own) different += 1;
  }
  if (compared < 4 || different < compared * 0.5) return null;
  const text = call.map(lookup).join('').normalize('NFC');
  return text.includes(LOST) || !ARABIC_BASE_RX.test(text) ? null : text;
}

type CharKind = 'arabic' | 'ltr' | 'other';

function kindOf(text: string): CharKind {
  if (LTR_CHAR_RX.test(text)) return 'ltr';
  if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text) && !/^[\u066A-\u066C]$/.test(text)) return 'arabic';
  return text.includes(LOST) ? 'arabic' : 'other';
}

/** Cuts one row (left to right) into words, and each word where its direction changes. */
function rowToPieces(row: readonly Placed[]): Placed[][] {
  const words: Placed[][] = [];
  let word: Placed[] = [];
  let end = 0;
  const hasSpaces = row.some((p) => p.text.trim().length === 0);
  for (const p of row) {
    if (p.text.trim().length === 0) {
      // A long stroke (ك) may reach over the space. Its word ends where the space begins.
      const before = word.at(-1)?.glyph;
      const room = before === undefined ? 0 : p.glyph.along - before.along;
      if (before !== undefined && room > before.advance * 0.35 && room < before.advance) before.advance = room;
      if (word.length > 0) words.push(word);
      word = [];
      continue;
    }
    // The letters of an Arabic word touch, or nearly do, whatever the line is stretched to.
    const arabic = isArabicSign(p.text) && isArabicSign(word.at(-1)?.text ?? '');
    if (word.length > 0 && p.glyph.along - end > p.glyph.size * (hasSpaces && !arabic ? 0.9 : 0.2)) {
      words.push(word);
      word = [];
    }
    const right = p.glyph.along + p.glyph.advance;
    end = word.length === 0 ? right : Math.max(end, right);
    word.push(p);
  }
  if (word.length > 0) words.push(word);

  return words.flatMap((w) => {
    const kinds = w.map((p) => kindOf(p.text));
    // "2026/12/21", "a@b.om": punctuation between two left-to-right characters belongs to them.
    w.forEach((p, i) => {
      if (kinds[i] !== 'other' || !LTR_JOINER_RX.test(p.text)) return;
      let next = i + 1;
      while (kinds[next] === 'other' && LTR_JOINER_RX.test(w[next]?.text ?? '')) next += 1;
      if (kinds[i - 1] === 'ltr' && kinds[next] === 'ltr') kinds[i] = 'ltr';
    });
    const pieces: Placed[][] = [];
    w.forEach((p, i) => {
      const last = pieces.at(-1);
      // Punctuation stays on its own, so the line builder can decide which side it belongs to.
      if (last !== undefined && kinds[i] === kinds[i - 1] && kinds[i] !== 'other') last.push(p);
      else pieces.push([p]);
    });
    return pieces;
  });
}

function rowsOf(placed: readonly Placed[]): Placed[][] {
  const rows: Placed[][] = [];
  for (const p of [...placed].sort((a, b) => a.glyph.across - b.glyph.across)) {
    const last = rows.at(-1);
    const previous = last?.at(-1);
    if (last !== undefined && previous !== undefined && Math.abs(previous.glyph.across - p.glyph.across) <= p.glyph.size * 0.12) last.push(p);
    else rows.push([p]);
  }
  return rows.map((r) => r.sort((a, b) => a.glyph.along - b.glyph.along));
}

function toItem(str: string, glyphs: readonly Glyph[], toUserSpace: Matrix6): PdfJsTextItem | null {
  const first = glyphs[0];
  if (first === undefined || str.length === 0) return null;
  const start = Math.min(...glyphs.map((g) => g.along));
  const end = Math.max(...glyphs.map((g) => g.along + g.advance));
  const across = [...glyphs].map((g) => g.across).sort((a, b) => a - b)[Math.floor(glyphs.length / 2)] ?? first.across;
  const size = Math.max(...glyphs.map((g) => g.size));
  const angle = (first.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // MuPDF's page space points down, PDF's points up.
  const placedAt: Matrix6 = [size * cos, size * sin, size * sin, -size * cos, start * cos - across * sin, start * sin + across * cos];
  const transform = concat(placedAt, toUserSpace);
  const scale = Math.hypot(transform[0], transform[1]) / Math.max(size, 1e-6);
  return { str, transform, width: Math.max(0.5, (end - start) * scale), fontName: first.font, logicalOrder: true };
}

export function readGlyphText(page: MuPdfGlyphPage, runtime: MuPdfDeviceRuntime): GlyphTextResult {
  const glyphs = readGlyphs(page, runtime);
  const lookup = readStructuredText(page);
  const toUserSpace = invert(page.getTransform());

  const items: PdfJsTextItem[] = [];
  const push = (str: string, from: readonly Glyph[]): void => {
    const item = toItem(str, from, toUserSpace);
    if (item !== null) items.push(item);
  };

  let letters = 0;
  const single: Glyph[] = [];
  for (const call of groupBy(glyphs, (g) => g.call).values()) {
    const text = readRunLevelActualText(call, lookup);
    if (text === null) {
      single.push(...call);
    } else {
      push(text, call);
      letters += (text.match(/\p{L}/gu) ?? []).length;
    }
  }

  const named = nameGlyphs(single, lookup);
  for (const placed of groupBy(named.placed, (p) => p.glyph.angle).values()) {
    for (const row of rowsOf(placed)) {
      for (const piece of rowToPieces(row)) {
        const arabic = piece.some((p) => kindOf(p.text) === 'arabic');
        const ordered = arabic ? [...piece].reverse() : piece;
        push(ordered.map((p) => p.text.trim()).join(''), piece.map((p) => p.glyph));
      }
    }
  }
  return { items, letters: letters + named.letters, lostLetters: named.lost };
}
