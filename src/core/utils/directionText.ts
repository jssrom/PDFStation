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
  layout: ['اقلب تصميم الصفحة: ما على اليسار يصير على اليمين', 'Turn the page design around: what is on the left goes to the right'],
};
export const kindName = (kind: DirectionKind, isAr: boolean): string => KINDS[kind][isAr ? 0 : 1];

const REASONS: Readonly<Record<DirectionReason, readonly [string, string]>> = {
  'your-choice': ['الصواب هنا يعتمد على قصدك. ضع العلامة إن كان خطأً.', 'What you meant decides here. Tick it if it is wrong.'],
  'no-room': ['لا مكان له على اليمين: فيه نص أو صورة.', 'There is no room for it on the right: other text or a picture is there.'],
  drawing: ['معه خط أو صندوق مرسوم لا يمكن نقله معه.', 'A line or a box is drawn with it that cannot move along.'],
  repeated: ['هذا الجزء مكرر في عدة صفحات من الملف، فلا يُنقل في صفحة وحدها.', 'The file uses this part on several pages, so it cannot be moved on one alone.'],
  'uneven-columns': ['أعمدته غير متساوية، وفيه خط أو نص أو صورة تمتد فوق أكثر من عمود، فلا يمكن قلبه.', 'Its columns are not equally wide, and a line, text or picture in it reaches over several of them, so it cannot be turned.'],
  'lone-bracket': ['فيه قوس واحد بلا مقابل، وسيظهر معكوساً لو نُقل.', 'It has a single bracket that would face the wrong way.'],
};
export function reasonText(finding: DirectionFinding, isAr: boolean): string {
  if (finding.reason === null) return isAr ? 'نص هذه الصفحة محفوظ بطريقة لا تسمح بنقله.' : 'The text of this page is stored in a way that does not allow moving it.';
  if (finding.kinds.includes('layout')) return isAr ? 'تنتقل الصور والمربعات والأسهم والأعمدة إلى الجهة الأخرى. انظر إلى الصورة قبل أن تحفظ.' : 'Pictures, boxes, arrows and columns change sides. Look at the picture before you save.';
  if (finding.reason === 'your-choice' && finding.level === 'look') return isAr ? 'علامة الترقيم في أول الفقرة، ومكانها آخرها.' : 'The mark stands before the paragraph and belongs at its end.';
  return REASONS[finding.reason][isAr ? 0 : 1];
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
