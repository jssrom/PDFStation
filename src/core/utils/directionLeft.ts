import type { DirectionFinding, DirectionLeft, DirectionReport } from '../types.direction';
import { isDoubtful, isOffer, kindName, listOfPages, reasonText, wholeFileOffers } from './directionText';

/** "What stayed as it was, and why": one line for every kind of thing that a run of Fix Arabic Direction leaves alone. */

export function leftOver(report: DirectionReport, ids: readonly string[]): readonly DirectionLeft[] {
  const chosen = new Set(ids);
  const offered = new Set(wholeFileOffers(report, true).flatMap((o) => o.ids));
  const lines = new Map<string, { what: DirectionLeft['what']; why: DirectionLeft['why']; count: number; readonly pages: Set<number> }>();
  const add = (what: DirectionLeft['what'], why: DirectionLeft['why'], count: number, pages: readonly number[]): void => {
    if (count === 0) return;
    const key = `${what}|${why}`;
    const line = lines.get(key) ?? { what, why, count: 0, pages: new Set<number>() };
    line.count += count;
    for (const p of pages) line.pages.add(p);
    lines.set(key, line);
  };
  const why = (f: DirectionFinding): DirectionLeft['why'] => isDoubtful(f) && f.level === 'choice' ? 'your-choice' : (f.level === 'fix' || (f.level === 'choice' && (isOffer(f) || f.reason !== 'your-choice')) ? 'not-ticked' : f.reason ?? 'closed');
  for (const f of report.findings) {
    const [what] = f.kinds;
    // Turning the page around is a matter of taste, and nobody misses the numbers of the style that was not chosen.
    if (what === undefined || what === 'layout') continue;
    const all = f.change?.all ?? 1;
    if (chosen.has(f.id)) add(what, 'no-letters', Math.max(0, all - (f.change?.can ?? all)), [f.pageIndex + 1]);
    else if (!isOffer(f)) add(what, why(f), 1, [f.pageIndex + 1]);
    else if (offered.has(f.id) || isDoubtful(f) || (f.level === 'look' && what !== 'digits')) add(what, why(f), all, [f.pageIndex + 1]);
  }
  add('picture', 'picture', report.picturePages.length, report.picturePages);
  add('lost', 'lost', report.lostPages.length, report.lostPages);
  return [...lines.values()].map((l) => ({ ...l, pages: [...l.pages].sort((a, b) => a - b) })).sort((a, b) => b.count - a.count);
}

/** The same list after the run, with the pages that were put back because they did not come out as planned. */
export function leftAfter(left: readonly DirectionLeft[], unchangedPages: readonly number[]): readonly DirectionLeft[] {
  return unchangedPages.length === 0 ? left : [{ what: 'order', why: 'not-certain', count: unchangedPages.length, pages: unchangedPages }, ...left];
}

export interface LeftLine { readonly what: string; readonly why: string; /** A tool that can help with it. */ readonly help: 'offline-ocr' | null }

export function leftLine({ what, why, count, pages }: DirectionLeft, isAr: boolean): LeftLine {
  const where = isAr ? `(ص ${listOfPages(pages, true)})` : `(p. ${listOfPages(pages, false)})`;
  if (what === 'picture') return { what: isAr ? `صفحات هي صور ${where}` : `Pages that are pictures ${where}`, why: isAr ? 'لا نص فيها يمكن نقله. اقرأ نصها أولاً.' : 'They have no text that could be moved. Read their text first.', help: 'offline-ocr' };
  if (what === 'lost') return { what: isAr ? `كلمات تحولت إلى ???? ${where}` : `Words that became ???? ${where}`, why: isAr ? 'الحروف الأصلية لم تعد في الملف. اكتبها في الملف الأصلي وصدّره من جديد.' : 'The letters are no longer in the file. Type them again in the original and export it.', help: null };
  if (why === 'not-certain') return { what: isAr ? `الصفحة ${listOfPages(pages, true)} كاملة` : `All of page ${listOfPages(pages, false)}`, why: isAr ? 'فُحصت بعد الإصلاح ولم تكن النتيجة مضمونة، فأُعيدت كما كانت.' : 'It was checked after the repair and the result was not certain, so it was put back.', help: null };
  const text = ((): string => {
    if (why === 'closed') return isAr ? 'نص هذه الصفحات محفوظ بطريقة لا تسمح بتغييره بأمان.' : 'The text of these pages is stored in a way that cannot be changed safely.';
    if (why === 'not-ticked') return isAr ? 'لم تضع عليها علامة.' : 'You did not tick it.';
    if (why === 'picture' || why === 'lost') return '';
    if (why === 'no-letters') return isAr ? 'حرف منها غير موجود في خط الملف، أو لا مكان لها في السطر.' : 'A letter of it is not in the font of the file, or its line has no room.';
    return why === 'your-choice' ? (isAr ? 'الصواب هنا يعتمد على قصدك، فانظر إليها بنفسك.' : 'What you meant decides here, so look at it yourself.') : reasonText({ id: '', pageIndex: 0, kinds: [what], text: '', box: { x: 0, y: 0, w: 0, h: 0 }, level: 'look', reason: why }, isAr);
  })();
  return { what: `${kindName(what, isAr)}: ${String(count)} ${where}`, why: text, help: null };
}
