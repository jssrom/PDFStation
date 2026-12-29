import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { DEFAULT_ARABIC_REPAIR_OPTIONS, runArabicRepairPipeline } from '../arabic/arabicRepairPipeline';
import { stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import { persianDigits } from '../../utils/arabicLanguages';
import { reconstructLinesByCoordinates } from '../campus/arabicTextFixer';

/** Words with places → lines → paragraphs, for the tools that make Word, Excel and PowerPoint files. */

export interface OfficeParagraph {
  readonly text: string;
  readonly heading: 0 | 1 | 2;
  readonly rtl: boolean;
  /** Height of its first line on the page, counted from the bottom. */
  readonly y?: number;
  readonly centered?: boolean;
  /** Both edges of its lines are even. */
  readonly justified?: boolean;
  /** The text in pieces, when only some of its words are bold. */
  readonly runs?: readonly TextRun[];
  /** It is a point of a list, and its text comes without the bullet or number. */
  readonly list?: ListPoint;
}

export interface TextRun { readonly text: string; readonly bold: boolean }
export interface ListPoint { readonly kind: 'bullet' | '123' | '١٢٣'; /** Points with the same number belong to one list. */ readonly id: number; readonly start: number }

export interface LineInfo {
  readonly text: string;
  readonly y: number;
  readonly size: number;
  /** Nearly every letter of the line is bold. */
  readonly bold: boolean;
  /** Where the line begins and ends on the page. */
  readonly x0: number;
  readonly x1: number;
  /** The line in pieces, when only some of its words are bold. */
  readonly runs?: readonly TextRun[];
}

const ARABIC_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** "•", "-", "3." or "(ب)" at the start of a line: a new point of a list. */
export const LIST_START_RX = /^(?:[•●○◦▪■□▫◆►▶➢➤✓✔❖\uF0B7\uF0A7\uF0D8]|[-–*]\s|\(?(?:\d{1,2}|[\u0660-\u0669]{1,2}|[a-z]|[\u0621-\u064A])[.)-]\s)/i;
export const isRtlText = (text: string): boolean => ARABIC_RX.test(text);
/** An English paragraph with one Arabic name in it still runs from the left. */
export function runsFromTheRight(text: string): boolean {
  const arabic = (text.match(/\p{Script=Arabic}/gu) ?? []).length;
  return arabic > 0 && (arabic * 2 >= (text.match(/\p{Script=Latin}/gu) ?? []).length || /^[^\p{L}]*\p{Script=Arabic}/u.test(text));
}
const endsSentence = (text: string): boolean => /[.!?؟:\u06D4]$/.test(text) || !/\p{Ll}$/u.test(text);

/** Puts two lines together. A word that was cut with a hyphen at the end of the first becomes whole. */
export const joinText = (a: string, b: string): string =>
  /\p{Ll}{2}-$/u.test(a) && /^\p{Ll}{2}/u.test(b) ? `${a.slice(0, -1)}${b}` : `${a} ${b}`;

/** One line of text put together from its pieces, with reversed Arabic turned back. */
export function textOfItems(items: readonly PdfJsTextItem[]): string {
  const rebuilt = reconstructLinesByCoordinates(items).replace(/\n+/g, ' ');
  const repaired = runArabicRepairPipeline(rebuilt, { ...DEFAULT_ARABIC_REPAIR_OPTIONS, directionMode: 'auto' }).repairedText;
  return pairBrackets(persianDigits(repaired.replace(/\s+/g, ' ').trim()));
}

const PAIRS = ['()', '[]', '«»'] as const;
/**
 * Brackets that all face the wrong way are turned: ")الطابق الثاني(" and "«م3«". Some files name a bracket
 * after how it looks and others after what it means. A single one, as in "1)", is left alone.
 */
export function pairBrackets(text: string): string {
  let out = text;
  if (!isRtlText(text)) return text;
  for (const [open = '', close = ''] of PAIRS) {
    const chars = Array.from(out);
    const at = chars.flatMap((c, i) => (c === open || c === close ? [i] : []));
    if (at.length === 0 || at.length % 2 !== 0) continue;
    const balanced = (first: string): boolean => { let depth = 0; return at.every((i) => { depth += chars[i] === first ? 1 : -1; return depth >= 0; }) && depth === 0; };
    if (balanced(open)) continue;
    const turned = balanced(close);
    at.forEach((i, n) => { chars[i] = turned ? (chars[i] === open ? close : open) : n % 2 === 0 ? open : close; });
    out = chars.join('');
  }
  return out;
}

const isBoldItem = (it: PdfJsTextItem): boolean => /bold|black|heavy|semibold/i.test(it.fontName ?? '');

/** Finds the bold words of a line in its finished text. Null when that is not certain. */
function boldRuns(items: readonly PdfJsTextItem[], text: string): readonly TextRun[] | null {
  const inOrder = [...items].filter((it) => (it.str ?? '').trim().length > 0).sort((a, b) => (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0));
  const groups: PdfJsTextItem[][] = [];
  inOrder.forEach((it, i) => {
    if (!isBoldItem(it)) return;
    const before = inOrder[i - 1];
    if (before !== undefined && isBoldItem(before)) groups.at(-1)?.push(it);
    else groups.push([it]);
  });
  const marked: { readonly from: number; readonly to: number }[] = [];
  for (const group of groups) {
    const words = textOfItems(group);
    const from = text.indexOf(words);
    if (words.length === 0 || from < 0 || text.includes(words, from + 1)) return null;
    marked.push({ from, to: from + words.length });
  }
  const runs: TextRun[] = [];
  let at = 0;
  for (const { from, to } of marked.sort((a, b) => a.from - b.from)) {
    if (from < at) return null;
    if (from > at) runs.push({ text: text.slice(at, from), bold: false });
    runs.push({ text: text.slice(from, to), bold: true });
    at = to;
  }
  if (at < text.length) runs.push({ text: text.slice(at), bold: false });
  return runs;
}

/** One rebuilt line per row of items, with its baseline, size and boldness. */
export function linesWithMetrics(items: readonly PdfJsTextItem[]): readonly LineInfo[] {
  const rows: { y: number; size: number; letters: number; bold: number; items: PdfJsTextItem[] }[] = [];
  for (const it of items) {
    const letters = stripControlAndInvisibleChars(it.str ?? '').trim().length;
    const tr = it.transform;
    if (letters === 0 || tr === undefined) continue;
    const y = tr[5] ?? 0;
    const size = Math.hypot(tr[2] ?? 0, tr[3] ?? 0) || 12;
    const bold = isBoldItem(it) ? letters : 0;
    const row = rows.find((r) => Math.abs(r.y - y) <= Math.max(3, Math.min(r.size, size) * 0.42));
    if (row !== undefined) {
      row.items.push(it);
      row.size = Math.max(row.size, size);
      row.letters += letters;
      row.bold += bold;
    } else {
      rows.push({ y, size, letters, bold, items: [it] });
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r): LineInfo => {
      const text = textOfItems(r.items);
      const runs = r.bold > 0 && r.bold < r.letters * 0.9 ? boldRuns(r.items, text) : null;
      return {
      text,
      ...(runs === null ? {} : { runs }),
      y: r.y,
      size: r.size,
      bold: r.bold >= r.letters * 0.9,
      x0: Math.min(...r.items.map((it) => it.transform?.[4] ?? 0)),
      x1: Math.max(...r.items.map((it) => (it.transform?.[4] ?? 0) + (typeof it.width === 'number' ? it.width : 0))),
      };
    })
    .filter((l) => l.text.length > 0);
}

/** The size of the running text: half of all letters are this large or smaller. */
export function bodySizeOf(lines: readonly LineInfo[]): number {
  const half = lines.reduce((n, l) => n + l.text.length, 0) / 2;
  let letters = 0;
  for (const line of [...lines].sort((a, b) => a.size - b.size)) {
    letters += line.text.length;
    if (letters >= half) return line.size;
  }
  return 12;
}

export interface PageMeasures {
  readonly bodySize: number;
  /** Most of the page is not bold, so a bold line stands out. */
  readonly boldStandsOut: boolean;
  /** Where the text of the page begins and ends, and the middle of the page. */
  readonly x0: number;
  readonly x1: number;
  readonly middle: number;
}

export function measurePage(lines: readonly LineInfo[], pageWidth: number): PageMeasures {
  return {
    bodySize: bodySizeOf(lines),
    boldStandsOut: lines.filter((l) => l.bold).length <= lines.length * 0.4,
    x0: Math.min(...lines.map((l) => l.x0)),
    x1: Math.max(...lines.map((l) => l.x1)),
    middle: pageWidth / 2,
  };
}

/** Lines → paragraphs: a bigger gap than usual, a size change or a heading-looking line breaks. */
export function groupLinesIntoParagraphs(lines: readonly LineInfo[], page: PageMeasures): readonly OfficeParagraph[] {
  if (lines.length === 0) return [];
  const body = page.bodySize;
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const g = (lines[i - 1]?.y ?? 0) - (lines[i]?.y ?? 0);
    if (g > 0) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const normalGap = gaps[Math.floor(gaps.length / 2)] ?? body * 1.4;
  // The last line of a paragraph is usually short; a full-width line is followed by more of it.
  const fullWidth = Math.max(0, ...lines.map((l) => l.x1 - l.x0));
  const widths = lines.map((l) => l.x1 - l.x0).sort((a, b) => b - a);
  // How wide the text runs. One line alone says little: it may be a heading across the page.
  const measure = widths.find((w, i) => (widths[i + 1] ?? 0) > w * 0.96) ?? null;
  const [left, right] = [Math.min(...lines.map((l) => l.x0)), Math.max(...lines.map((l) => l.x1))];
  const endsParagraph = (l: LineInfo, next: LineInfo): boolean => {
    const width = l.x1 - l.x0;
    if (width < fullWidth * 0.72 && /[.!?؟:،؛)\]»\u06D4]$|[\d\u0660-\u0669\u06F0-\u06F9]$/.test(l.text)) return true;
    // The first word of the next line would have fitted in this one, so the writer began anew.
    const word = (next.text.split(' ')[0]?.length ?? 0) / Math.max(1, next.text.length) * (next.x1 - next.x0);
    return measure !== null && width < measure * 0.97 && measure - width > word * 1.2 + l.size;
  };
  const isEven = (l: LineInfo): boolean => l.x0 - left < 1.6 && right - l.x1 < 1.6;
  const evenLines = lines.filter(isEven).length;

  const headingLevel = (l: LineInfo): 0 | 1 | 2 => {
    if (l.text.split(/\s+/).length > 14 || LIST_START_RX.test(l.text) || !/\p{L}/u.test(l.text)) return 0;
    if (l.size >= body * 1.45) return 1;
    if (l.size >= body * 1.15 || (l.bold && page.boldStandsOut && l.size >= body * 0.98 && l.text.length <= 80 && !/[.،,;؛]$/.test(l.text))) return 2;
    return 0;
  };
  /** In the middle of the page and clearly away from the side where its text would start. */
  const inTheMiddle = (l: LineInfo): boolean =>
    Math.abs((l.x0 + l.x1) / 2 - page.middle) < Math.max(4, page.middle * 0.025) 
    && ((isRtlText(l.text) ? page.x1 - l.x1 : l.x0 - page.x0) > 14 || l.x0 > page.middle * 0.4);

  const out: OfficeParagraph[] = [];
  let buf: LineInfo[] = [];
  let bufHeading: 0 | 1 | 2 = 0;
  const flush = (): void => {
    const [first] = buf;
    if (first === undefined) return;
    // A line of numbers alone does not say that it is Arabic: its full stop was then read first.
    const arabic = runsFromTheRight(buf.map((l) => l.text).join(' '));
    if (arabic) buf = buf.map((l) => (/\p{L}/u.test(l.text) ? l : { ...l, text: l.text.replace(/^([.,:;!\u060C\u061B\u061F])(\S.*)$/, '$2$1') }));
    // Brackets can open in one line and close in the next.
    const text = pairBrackets(buf.map((l) => l.text).reduce(joinText));
    const justified = bufHeading === 0 && buf.length > 1 && evenLines > 2 && buf.slice(0, -1).every(isEven);
    const runs = buf.some((l) => l.runs !== undefined || l.bold) && bufHeading === 0
      ? buf.flatMap((l, i): readonly TextRun[] => [...(i > 0 ? [{ text: ' ', bold: false }] : []), ...(l.runs ?? [{ text: l.text, bold: l.bold }])])
      : [];
    const whole = runs.map((r) => r.text).join('') === text;
    out.push({ text, heading: bufHeading, rtl: runsFromTheRight(text), y: first.y, ...(buf.every(inTheMiddle) && !justified ? { centered: true } : {}), ...(justified ? { justified } : {}), ...(whole ? { runs } : {}) });
    buf = [];
    bufHeading = 0;
  };
  lines.forEach((l, i) => {
    const prev = i > 0 ? lines[i - 1] : undefined;
    const level = headingLevel(l);
    const gap = prev !== undefined ? prev.y - l.y : 0;
    // A long heading goes on in the next line when both look the same.
    const headingGoesOn = prev !== undefined && bufHeading !== 0 && !LIST_START_RX.test(l.text) && Math.abs(l.size - prev.size) < 0.5 && l.bold === prev.bold
      && gap <= l.size * 2 && prev.x1 - prev.x0 > fullWidth * 0.8;
    const breaks =
      prev === undefined ||
      (level !== 0 && !headingGoesOn) ||
      (bufHeading !== 0 && !headingGoesOn) ||
      gap > normalGap * 1.45 ||
      LIST_START_RX.test(l.text) ||
      endsParagraph(prev, l) ||
      /\p{L}/u.test(prev.text) && /\p{L}/u.test(l.text) && runsFromTheRight(prev.text) !== runsFromTheRight(l.text) && endsSentence(prev.text) ||
      Math.abs(l.size - prev.size) > body * 0.15;
    if (breaks) flush();
    buf.push(l);
    if (level !== 0 && !headingGoesOn) bufHeading = level;
  });
  flush();
  return out;
}
