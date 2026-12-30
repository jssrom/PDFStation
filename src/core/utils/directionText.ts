import type { DirectionFinding, DirectionKind, DirectionReason, DirectionReport } from '../types.direction';

/** The words of Fix Arabic Direction, in both languages. */

const KINDS: Readonly<Record<DirectionKind, readonly [string, string]>> = {
  order: ['ترتيب السطر', 'Order of the line'],
  side: ['يبدأ من اليسار', 'Starts on the left'],
  cells: ['نص الجدول على اليسار', 'Text in the table is on the left'],
  bullet: ['التعداد على اليسار', 'Bullet on the left'],
  brackets: ['أقواس معكوسة', 'Reversed brackets'],
  sign: ['علامة قبل الرقم', 'Sign on the wrong side of a number'],
  table: ['جدول يبدأ من اليسار', 'Table starts on the left'],
  font: ['خط مختلف', 'Another font'],
  digits: ['أرقام بشكل آخر', 'Numbers in the other style'],
  spelling: ['خطأ إملائي', 'Spelling mistake'],
  marks: ['علامة ترقيم إنجليزية', 'English punctuation mark'],
  broken: ['حروف منفصلة أو معكوسة', 'Separated or reversed letters'],
  garbled: ['رموز بدل العربية', 'Symbols instead of Arabic'],
  range: ['سنوات معكوسة', 'Years the wrong way round'],
  layout: ['اقلب تصميم الصفحة: ما على اليسار يصير على اليمين', 'Turn the page design around: what is on the left goes to the right'],
};
export const kindName = (kind: DirectionKind, isAr: boolean): string => KINDS[kind][isAr ? 0 : 1];

const REASONS: Readonly<Record<DirectionReason, readonly [string, string]>> = {
  'your-choice': ['الصواب هنا يعتمد على قصدك. ضع العلامة إن كان خطأً.', 'What you meant decides here. Tick it if it is wrong.'],
  'no-room': ['لا مكان له على اليمين: فيه نص أو صورة.', 'There is no room for it on the right: other text or a picture is there.'],
  drawing: ['معه خط أو صندوق مرسوم لا يمكن نقله معه.', 'A line or a box is drawn with it that cannot move along.'],
  repeated: ['هذا الجزء مكرر في عدة صفحات من الملف، فلا يُنقل في صفحة وحدها.', 'The file uses this part on several pages, so it cannot be moved on one alone.'],
  'uneven-columns': ['أعمدته غير متساوية، وفيه خط أو نص أو صورة تمتد فوق أكثر من عمود، فلا يمكن قلبه.', 'Its columns are not equally wide, and a line, text or picture in it reaches over several of them, so it cannot be turned.'],
  'no-letters': ['لا توجد في الملف كل الحروف المطلوبة بهذا الخط.', 'The file does not have all the letters it takes in this font.'],
  'no-space': ['السطر ممتلئ، ولا مكان للكلمة الجديدة.', 'The line is full, so there is no room for the new word.'],
  'lone-bracket': ['فيه قوس واحد بلا مقابل، وسيظهر معكوساً لو نُقل.', 'It has a single bracket that would face the wrong way.'],
};
export function reasonText(finding: DirectionFinding, isAr: boolean): string {
  if (finding.reason === null) return isAr ? 'نص هذه الصفحة محفوظ بطريقة لا تسمح بنقله.' : 'The text of this page is stored in a way that does not allow moving it.';
  if (finding.kinds.includes('layout')) return isAr ? 'تنتقل الصور والمربعات والأسهم والأعمدة إلى الجهة الأخرى. انظر إلى الصورة قبل أن تحفظ.' : 'Pictures, boxes, arrows and columns change sides. Look at the picture before you save.';
  if (finding.kinds.includes('range')) return isAr ? 'إذا كانت الفترة تبدأ بالسنة الأقدم فاقلبها.' : 'Turn them if the period begins with the earlier year.';
  if (isDoubtful(finding) && finding.level === 'choice') return isAr ? `قد تكون صحيحة إن كانت الهاء ضميراً. ضع العلامة إن قصدت «${finding.change?.to ?? ''}».` : 'It can be right when it means “his”. Tick it if you meant the other word.';
  if (finding.reason === 'your-choice' && finding.level === 'look') return isAr ? 'علامة الترقيم في أول الفقرة، ومكانها آخرها.' : 'The mark stands before the paragraph and belongs at its end.';
  return REASONS[finding.reason][isAr ? 0 : 1];
}

/** Turning a page around, one font, one kind of digits: offers for the taste of the writer, not something that is wrong with the page. */
export const isOffer = (f: DirectionFinding): boolean => f.kinds.some((k) => k === 'layout' || k === 'font' || k === 'digits' || k === 'spelling' || k === 'marks');

/** "مدرسه" can be a mistake or "his teacher": nobody but the writer knows. */
export const isDoubtful = (f: DirectionFinding): boolean => f.change?.doubtful === true;

/** Two words with an arrow that points from the old one to the new one, whichever way the page runs. */
const fromTo = (from: string, to: string, isAr: boolean): string => (isAr ? `\u2068${from}\u2069 ← \u2068${to}\u2069` : `\u2068${from}\u2069 → \u2068${to}\u2069`);

/** What happens to the words of a finding, in one line, or null when they only move. */
export function changeLine(f: DirectionFinding, isAr: boolean): string | null {
  const { change } = f;
  const [kind] = f.kinds;
  if (change === undefined || kind === undefined) return null;
  const { from, to, can, all } = change;
  if (kind === 'broken' || kind === 'garbled') return isAr ? 'تُكتب هذه السطور من جديد بحروف متصلة وبخط التطبيق.' : 'These lines are written again with joined letters, in the app’s own font.';
  const name = kind === 'digits' ? (isAr ? `اكتبها هكذا: ${to}` : `Write them like this: ${to}`) : fromTo(from, to, isAr);
  if (can === all || can === 0) return name;
  return isAr ? `${name} (يمكن تغيير ${String(can)} من ${String(all)})` : `${name} (${String(can)} of ${String(all)} can be changed)`;
}

export interface FileOffer { readonly id: string; readonly ids: readonly string[]; /** Findings that say the opposite: one of the two can be ticked. */ readonly instead?: readonly string[]; readonly label: string; readonly hint: string }

/** Offers that make sense for the whole file at once. */
export function fileOffers(report: DirectionReport, isAr: boolean): readonly FileOffer[] {
  const out: FileOffer[] = [];
  const of = (kind: DirectionKind): readonly DirectionFinding[] => report.findings.filter((f) => f.kinds[0] === kind && f.level !== 'look');
  const words = (list: readonly DirectionFinding[]): number => list.reduce((n, f) => n + (f.change?.can ?? 0), 0);
  for (const font of report.letters?.otherFonts ?? []) {
    const list = of('font').filter((f) => f.change?.from === font);
    if (list.length === 0) continue;
    const all = report.findings.filter((f) => f.kinds[0] === 'font' && f.change?.from === font).reduce((n, f) => n + (f.change?.all ?? 0), 0);
    const [can, main] = [words(list), report.letters?.mainFont ?? ''];
    out.push({
      id: `font-${font}`, ids: list.map((f) => f.id), label: isAr ? `وحّد الخط: ${fromTo(font, main, true)}` : `Use one font: ${fromTo(font, main, false)}`,
      hint: isAr
        ? `${String(can)} من ${String(all)} كلمة، بحروف الخط الموجودة في ملفك.${can < all ? ' الباقي يبقى كما هو: حرف منه غير موجود في الملف، أو لا مكان له في السطر.' : ''}`
        : `${String(can)} of ${String(all)} words, with the letters that are in your file.${can < all ? ' The rest stays: a letter of it is not in the file, or its line has no room.' : ''}`,
    });
  }
  for (const style of ['123', '١٢٣']) {
    const digits = of('digits').filter((f) => f.change?.to === style);
    const all = report.findings.filter((f) => f.kinds[0] === 'digits' && f.change?.to === style).reduce((n, f) => n + (f.change?.all ?? 0), 0);
    // With only some of them changed, the file would be more mixed than before.
    if (digits.length === 0 || words(digits) < all * 0.9) continue;
    const count = words(digits) === all ? String(all) : isAr ? `${String(words(digits))} من ${String(all)}` : `${String(words(digits))} of ${String(all)}`;
    out.push({
      id: `digits-${style}`, ids: digits.map((f) => f.id), instead: of('digits').filter((f) => f.change?.to !== style).map((f) => f.id),
      label: isAr ? `اكتب كل الأرقام هكذا: ${style}` : `Write all numbers like this: ${style}`,
      hint: isAr ? `أرقام تتغير: ${count}. أرقام الأسماء مثل Office 365 تبقى.` : `${count} to change. Numbers in names such as Office 365 stay.`,
    });
  }
  const spelling = of('spelling').filter((f) => !isDoubtful(f));
  if (spelling.length > 0) {
    const pairs = [...new Set(spelling.map((f) => fromTo(f.change?.from ?? '', f.change?.to ?? '', isAr)))];
    out.push({ id: 'spelling', ids: spelling.map((f) => f.id), label: isAr ? `صحّح الأخطاء الإملائية (${String(words(spelling))})` : `Correct spelling mistakes (${String(words(spelling))})`, hint: `${pairs.slice(0, 6).join(isAr ? '، ' : ', ')}${pairs.length > 6 ? '…' : ''}` });
  }
  const marks = of('marks');
  if (marks.length > 0) {
    const pairs = [...new Set(marks.map((f) => fromTo(f.change?.from ?? '', f.change?.to ?? '', isAr)))];
    out.push({ id: 'marks', ids: marks.map((f) => f.id), label: isAr ? `اكتب علامات الترقيم بالعربية (${String(words(marks))})` : `Use Arabic punctuation marks (${String(words(marks))})`, hint: `${pairs.join(isAr ? '    ' : ', ')}${isAr ? '    داخل الجمل العربية فقط.' : '. Only in Arabic sentences.'}` });
  }
  const layout = of('layout');
  if (layout.length > 1) out.push({ id: 'layout', ids: layout.map((f) => f.id), label: isAr ? `اقلب تصميم الصفحات أيضاً (${String(layout.length)})` : `Turn the design of the pages around too (${String(layout.length)})`, hint: isAr ? 'ما على اليسار من صور ومربعات وأسهم وأعمدة ينتقل إلى اليمين.' : 'Pictures, boxes, arrows and columns on the left go to the right.' });
  return out;
}

/** "3 أخطاء", "12 خطأً": Arabic counts one, two, a few and many in different words. */
const countInArabic = (n: number, [one, two, few, many]: readonly [string, string, string, string]): string =>
  n === 1 ? one : n === 2 ? two : `${String(n)} ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`;
export const joinWords = (list: readonly string[], isAr: boolean): string => list.join(isAr ? '، ' : ', ');

/** Offers that make one thing of the file better, ready to be ticked together. The design of the page is not one of them. */
export function wholeFileOffers(report: DirectionReport, isAr: boolean): readonly FileOffer[] {
  const { otherDigits } = report;
  return fileOffers(report, isAr).filter((o) => o.id !== 'layout' && (!o.id.startsWith('digits-') || (otherDigits !== null && o.id !== `digits-${otherDigits.style}`)));
}

/** What can be better besides the direction, a few words each. */
export function improvements(report: DirectionReport, isAr: boolean): readonly string[] {
  const words = (kind: DirectionKind): number => report.findings.filter((f) => f.kinds[0] === kind && f.level !== 'look' && !isDoubtful(f)).reduce((n, f) => n + (f.change?.can ?? 0), 0);
  const offered = wholeFileOffers(report, isAr).map((o) => o.id);
  const [spelling, font, marks] = [words('spelling'), words('font'), words('marks')];
  const years = report.findings.filter((f) => f.kinds[0] === 'range' && f.level === 'choice').length;
  return [
    ...(spelling > 0 ? [isAr ? countInArabic(spelling, ['خطأ إملائي', 'خطآن إملائيان', 'أخطاء إملائية', 'خطأً إملائياً']) : `${String(spelling)} spelling ${spelling === 1 ? 'mistake' : 'mistakes'}`] : []),
    ...(marks > 0 ? [isAr ? countInArabic(marks, ['علامة ترقيم إنجليزية', 'علامتا ترقيم إنجليزيتان', 'علامات ترقيم إنجليزية', 'علامة ترقيم إنجليزية']) : `${String(marks)} English punctuation ${marks === 1 ? 'mark' : 'marks'}`] : []),
    ...(offered.some((id) => id.startsWith('font-')) ? [isAr ? countInArabic(font, ['كلمة بخط آخر', 'كلمتان بخط آخر', 'كلمات بخط آخر', 'كلمة بخط آخر']) : `${String(font)} ${font === 1 ? 'word' : 'words'} in another font`] : []),
    ...(offered.some((id) => id.startsWith('digits-')) ? [isAr ? 'أرقام بشكلين' : 'two kinds of digits'] : []),
    ...(years > 0 ? [isAr ? 'سنوات معكوسة' : 'years the wrong way round'] : []),
  ];
}

/** Everything the tool is able to put right in one go: all but the design of the page and what only the writer can know. */
export function everythingToFix(report: DirectionReport): readonly string[] {
  const offered = new Set(wholeFileOffers(report, true).flatMap((o) => o.ids));
  return report.findings.filter((f) => f.level === 'fix' || offered.has(f.id) || (f.level === 'choice' && f.kinds[0] === 'range')).map((f) => f.id);
}

export const problemsInArabic = (n: number): string => (n === 1 ? 'مشكلة واحدة' : n === 2 ? 'مشكلتان' : n <= 10 ? `${String(n)} مشاكل` : `${String(n)} مشكلة`);
export const listOfPages = (pages: readonly number[], isAr: boolean): string => {
  const shown = pages.slice(0, 12).join(isAr ? '، ' : ', ');
  return pages.length > 12 ? `${shown}…` : shown;
};

export interface ReadyLine { readonly id: string; readonly good: boolean; readonly text: string }

/** A telephone number would come out in pieces inside right-to-left text, here too. */
export const readable = (text: string): string => text.replace(/\+\d[\d ()-]{6,}\d/g, (number) => `\u2066${number}\u2069`);

/** "Ready to send?": one list to go through before the file leaves. */
export function readyList(report: DirectionReport, isAr: boolean): readonly ReadyLine[] {
  const page = (pages: readonly number[]): string => (isAr ? ` (ص ${listOfPages(pages, true)})` : ` (p. ${listOfPages(pages, false)})`);
  const out: ReadyLine[] = [];
  const add = (id: string, good: boolean, ar: string, en: string): void => { out.push({ id, good, text: isAr ? ar : en }); };
  const { otherDigits, extraFonts, mainFont, missingFonts, smallTextPages, englishPages, commentPages, picturePages } = report;
  if (otherDigits === null) add('digits', true, 'الأرقام كلها بشكل واحد', 'All numbers are written in one way');
  else add('digits', false, `في الملف أرقام 123 و ١٢٣ معاً. الأقل استخداماً: ${otherDigits.style}${page(otherDigits.pages)}`, `The file uses both 123 and ١٢٣. The rarer one is ${otherDigits.style}${page(otherDigits.pages)}`);
  if (extraFonts.length > 0) add('fonts', false, `خطوط عربية قليلة الاستخدام بجانب ${mainFont ?? ''}: ${extraFonts.map((f) => `${f.name}${page(f.pages)}`).join('، ')}`, `Arabic fonts used only here and there beside ${mainFont ?? ''}: ${extraFonts.map((f) => `${f.name}${page(f.pages)}`).join(', ')}`);
  else if (mainFont !== null) add('fonts', true, 'الخط العربي موحّد', 'The Arabic font is the same throughout');
  if (missingFonts.length > 0) add('missing', false, `خطوط غير مضمّنة، وقد تظهر بشكل آخر على جهاز آخر: ${missingFonts.join('، ')}`, `Fonts that are not inside the file and may look different on another computer: ${missingFonts.join(', ')}`);
  else add('missing', true, 'الخطوط مضمّنة في الملف', 'The fonts are inside the file');
  if (smallTextPages.length > 0) add('small', false, `نص أصغر من 12 نقطة في شرائح${page(smallTextPages)}`, `Slides with text under 12 points${page(smallTextPages)}`);
  if (englishPages.length > 0) add('english', false, `صفحات بلا عربية${page(englishPages)}`, `Pages without Arabic${page(englishPages)}`);
  if (commentPages.length > 0) add('comments', false, `تعليقات أو تظليل باقٍ في الملف${page(commentPages)}`, `Comments or highlights still in the file${page(commentPages)}`);
  if (picturePages.length > 0) add('pictures', false, `صفحات هي صور، لم يُفحص نصها${page(picturePages)}`, `Pages that are pictures, so their words were not checked${page(picturePages)}`);
  return out;
}
