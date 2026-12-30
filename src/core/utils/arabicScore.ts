import type { DirectionKind, DirectionReport } from '../types.direction';
import { listOfPages, wholeFileOffers } from './directionText';

/** One number for how well the Arabic of a file is written, and what it lost points for. */
export interface ScoreLine { readonly id: 'direction' | 'letters' | 'lost' | 'spelling' | 'marks' | 'digits' | 'fonts' | 'missing' | 'marking'; readonly points: number; readonly pages: readonly number[] }
export interface ArabicScore { readonly score: number; readonly lines: readonly ScoreLine[] }

const PLACES: readonly DirectionKind[] = ['order', 'side', 'cells', 'bullet', 'brackets', 'sign', 'table', 'range'];

/** Null when there is no Arabic text to judge. */
export function arabicScore(report: DirectionReport): ArabicScore | null {
  const pages = new Set([...report.arabicPages, ...report.findings.map((f) => f.pageIndex + 1), ...report.lostPages]);
  if (pages.size === 0) return null;
  const of = (kinds: readonly DirectionKind[]): DirectionReport['findings'] => report.findings.filter((f) => f.kinds.some((k) => kinds.includes(k)));
  const pagesOf = (list: DirectionReport['findings']): readonly number[] => [...new Set(list.map((f) => f.pageIndex + 1))].sort((a, b) => a - b);
  const lines: ScoreLine[] = [];
  const take = (id: ScoreLine['id'], points: number, on: readonly number[]): void => { if (points >= 0.5) lines.push({ id, points: Math.round(points), pages: on }); };
  /** A little for one mistake, the most when nearly every page is full of them. */
  const share = (count: number, perPage: number): number => 1 - Math.exp(-count / pages.size / perPage);

  // What only the writer can judge costs nothing, and what is only shown counts half.
  const places = of(PLACES).filter((f) => f.level === 'fix' || (f.level === 'look' && f.reason !== 'your-choice'));
  if (places.length > 0) take('direction', Math.max(2, 45 * share(places.reduce((n, f) => n + (f.level === 'fix' ? 1 : 0.5), 0), 3)), pagesOf(places));
  const letters = of(['broken', 'garbled']);
  if (letters.length > 0) take('letters', Math.max(10, 50 * (pagesOf(letters).length / pages.size)), pagesOf(letters));
  if (report.lostPages.length > 0) take('lost', Math.max(10, 40 * (report.lostPages.length / pages.size)), report.lostPages);
  const spelling = of(['spelling']).filter((f) => f.change?.doubtful !== true);
  if (spelling.length > 0) take('spelling', Math.max(1, 10 * share(spelling.reduce((n, f) => n + (f.change?.all ?? 1), 0), 2)), pagesOf(spelling));
  const marks = of(['marks']);
  if (marks.length > 0) take('marks', Math.max(1, 4 * share(marks.reduce((n, f) => n + (f.change?.all ?? 1), 0), 4)), pagesOf(marks));
  if (report.otherDigits !== null) take('digits', 4, report.otherDigits.pages);
  const offered = wholeFileOffers(report, true).some((o) => o.id.startsWith('font-'));
  // Lines that this app wrote again are in its own font. That is no fault of the file.
  const strays = report.extraFonts.filter((f) => !/^DejaVu/i.test(f.name));
  if (offered || strays.length > 0) take('fonts', 4, [...new Set(strays.flatMap((f) => f.pages))].sort((a, b) => a - b));
  if (report.missingFonts.length > 0) take('missing', 5, []);
  if (report.needsMarking) take('marking', 3, []);
  return { score: Math.max(5, 100 - lines.reduce((n, l) => n + l.points, 0)), lines: lines.sort((a, b) => b.points - a.points) };
}

const NAMES: Readonly<Record<ScoreLine['id'], readonly [string, string]>> = {
  direction: ['سطور أو جداول باتجاه خاطئ', 'Lines or tables that run the wrong way'],
  letters: ['حروف منفصلة أو معكوسة أو رموز', 'Separated, reversed or garbled letters'],
  lost: ['كلمات تحولت إلى ????', 'Words that became ????'],
  spelling: ['أخطاء إملائية', 'Spelling mistakes'],
  marks: ['علامات ترقيم إنجليزية', 'English punctuation marks'],
  digits: ['أرقام 123 و١٢٣ معاً', 'Both 123 and ١٢٣'],
  fonts: ['أكثر من خط عربي بلا حاجة', 'Stray Arabic fonts'],
  missing: ['خطوط غير مضمّنة في الملف', 'Fonts that are not inside the file'],
  marking: ['الملف لا يقول إنه عربي', 'The file does not say that it is Arabic'],
};
export function scoreLineText({ id, points, pages }: ScoreLine, isAr: boolean): string {
  const where = pages.length === 0 ? '' : isAr ? ` (ص ${listOfPages(pages, true)})` : ` (p. ${listOfPages(pages, false)})`;
  return `\u2066−${String(points)}\u2069 ${NAMES[id][isAr ? 0 : 1]}${where}`;
}

export function scoreWord(score: number, isAr: boolean): string {
  if (score >= 95) return isAr ? 'ممتازة' : 'Excellent';
  if (score >= 80) return isAr ? 'جيدة' : 'Good';
  if (score >= 60) return isAr ? 'تحتاج إصلاحاً' : 'Needs repair';
  return isAr ? 'ضعيفة' : 'Poor';
}
