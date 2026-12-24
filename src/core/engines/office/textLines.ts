import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { DEFAULT_ARABIC_REPAIR_OPTIONS, runArabicRepairPipeline } from '../arabic/arabicRepairPipeline';
import { stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import { reconstructLinesByCoordinates } from '../campus/arabicTextFixer';

/** Words with places → lines → paragraphs, for the tools that make Word, Excel and PowerPoint files. */

export interface OfficeParagraph {
  readonly text: string;
  readonly heading: 0 | 1 | 2;
  readonly rtl: boolean;
  /** Height of its first line on the page, counted from the bottom. */
  readonly y?: number;
  readonly centered?: boolean;
}

export interface LineInfo {
  readonly text: string;
  readonly y: number;
  readonly size: number;
  /** Nearly every letter of the line is bold. */
  readonly bold: boolean;
  /** Where the line begins and ends on the page. */
  readonly x0: number;
  readonly x1: number;
}

const ARABIC_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** "•", "-", "3." or "(ب)" at the start of a line: a new point of a list. */
export const LIST_START_RX = /^(?:[•●○◦▪■□▫◆►▶➢➤✓✔❖\uF0B7\uF0A7\uF0D8]|[-–*]\s|\(?(?:\d{1,2}|[\u0660-\u0669]{1,2}|[a-z]|[\u0621-\u064A])[.)-]\s)/i;
export const isRtlText = (text: string): boolean => ARABIC_RX.test(text);

/** Puts two lines together. A word that was cut with a hyphen at the end of the first becomes whole. */
export const joinText = (a: string, b: string): string =>
  /\p{Ll}{2}-$/u.test(a) && /^\p{Ll}{2}/u.test(b) ? `${a.slice(0, -1)}${b}` : `${a} ${b}`;

/** One line of text put together from its pieces, with reversed Arabic turned back. */
export function textOfItems(items: readonly PdfJsTextItem[]): string {
  const rebuilt = reconstructLinesByCoordinates(items).replace(/\n+/g, ' ');
  const repaired = runArabicRepairPipeline(rebuilt, { ...DEFAULT_ARABIC_REPAIR_OPTIONS, directionMode: 'auto' }).repairedText;
  return repaired.replace(/\s+/g, ' ').trim();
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
    const bold = /bold|black|heavy|semibold/i.test(it.fontName ?? '') ? letters : 0;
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
    .map((r): LineInfo => ({
      text: textOfItems(r.items),
      y: r.y,
      size: r.size,
      bold: r.bold >= r.letters * 0.9,
      x0: Math.min(...r.items.map((it) => it.transform?.[4] ?? 0)),
      x1: Math.max(...r.items.map((it) => (it.transform?.[4] ?? 0) + (typeof it.width === 'number' ? it.width : 0))),
    }))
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
  const endsParagraph = (l: LineInfo): boolean =>
    fullWidth > 0 && l.x1 - l.x0 < fullWidth * 0.72 && /[.!?؟:،؛)\]»]$|[\d\u0660-\u0669]$/.test(l.text);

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
    const text = buf.map((l) => l.text).reduce(joinText);
    out.push({ text, heading: bufHeading, rtl: isRtlText(text), y: first.y, ...(buf.every(inTheMiddle) ? { centered: true } : {}) });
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
      endsParagraph(prev) ||
      Math.abs(l.size - prev.size) > body * 0.15;
    if (breaks) flush();
    buf.push(l);
    if (level !== 0 && !headingGoesOn) bufHeading = level;
  });
  flush();
  return out;
}
