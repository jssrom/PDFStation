import type { RedactionCheckReport, RedactionLeak } from '../types.redaction';
import type { PersonalDataKind } from './personalData';

/** The words for the redaction check. The hidden text itself is never part of them. */

const PERSONAL: Readonly<Record<PersonalDataKind, { readonly ar: string; readonly en: string }>> = {
  email: { ar: 'بريد إلكتروني', en: 'e-mail address' },
  iban: { ar: 'رقم حساب (IBAN)', en: 'bank account (IBAN)' },
  'national-id': { ar: 'رقم هوية', en: 'ID number' },
  phone: { ar: 'رقم هاتف', en: 'phone number' },
  card: { ar: 'رقم بطاقة بنكية', en: 'bank card number' },
  number: { ar: 'رقم طويل', en: 'long number' },
};

export const personalDataLabel = (kind: PersonalDataKind, isAr: boolean): string => (isAr ? PERSONAL[kind].ar : PERSONAL[kind].en);

/** Page numbers for a sentence: a long list is cut short, with how many more there are. */
export function pageList(pages: readonly number[], isAr: boolean): string {
  const shown = pages.length > 8 ? pages.slice(0, 6) : pages;
  const rest = pages.length - shown.length;
  return `${shown.join(isAr ? '، ' : ', ')}${rest > 0 ? (isAr ? ` و${String(rest)} غيرها` : ` and ${String(rest)} more`) : ''}`;
}

/** What was found, in one line. */
export function describeLeak(leak: RedactionLeak, isAr: boolean): string {
  const n = String(leak.count);
  switch (leak.kind) {
    case 'covered-text':
      if (leak.cover === 'white') return isAr ? 'نص تحت غطاء أبيض' : 'Text under a white cover';
      if (leak.cover === 'picture') return isAr ? 'نص تحت صورة' : 'Text under a picture';
      if (leak.cover === 'colour') return isAr ? 'نص تحت غطاء ملوّن' : 'Text under a coloured cover';
      return isAr ? 'نص تحت غطاء أسود' : 'Text under a black cover';
    case 'covered-picture':
      return isAr ? 'غطاء مرسوم فوق صورة، والصورة تحته كاملة' : 'A cover drawn over a picture; the picture under it is still whole';
    case 'unapplied-mark':
      return isAr ? 'علامة طمس لم تُطبَّق' : 'A redaction mark that was never applied';
    case 'hidden-layer':
      return isAr ? 'نص في طبقة مطفأة يمكن إظهارها' : 'Text on a switched-off layer that anyone can switch on';
    case 'invisible-text':
      return isAr ? 'نص غير مرئي (عادي في المسح القابل للبحث)' : 'Text you can’t see (normal in a searchable scan)';
    case 'outside-page':
      return isAr ? 'نص خارج حدود الصفحة (بعد قصّها)' : 'Text outside the page edges (the page was cropped)';
    case 'older-version':
      return isAr ? 'نسخة سابقة محفوظة داخل الملف وفيها نص حُذف' : 'An earlier version is still inside the file, with text that was removed';
    case 'comments':
      return isAr ? `تعليقات فيها أسماء أو ملاحظات (${n})` : `Comments with names or notes (${n})`;
    case 'hidden-field':
      return isAr ? `خانات نموذج مخفية فيها نص (${n})` : `Hidden form boxes with text in them (${n})`;
    case 'attachments':
      return isAr ? `ملفات مرفقة داخل الملف (${n})` : `Files attached inside this file (${n})`;
    case 'file-details':
      return isAr ? 'تفاصيل الملف: العنوان أو المؤلف أو ما شابه' : 'File details: title, author or similar';
  }
}

/** How much was found and what it looks like, without showing it. */
export function describeSize(leak: RedactionLeak, isAr: boolean): string {
  const parts: string[] = [];
  if (leak.letters > 0) parts.push(isAr ? `${String(leak.letters)} حرفاً ورقماً` : `${String(leak.letters)} ${leak.letters === 1 ? 'letter' : 'letters'}`);
  const known = leak.personal.filter((k) => k !== 'number');
  if (known.length > 0) {
    const names = known.map((k) => personalDataLabel(k, isAr));
    parts.push(isAr ? `يشبه: ${names.join('، ')}` : `looks like: ${names.join(', ')}`);
  }
  if (leak.alsoVisibleOnPages.length > 0) {
    parts.push(isAr ? `وهو ظاهر أيضاً في الصفحة ${pageList(leak.alsoVisibleOnPages, isAr)}` : `also in plain sight on page ${pageList(leak.alsoVisibleOnPages, isAr)}`);
  }
  return parts.join(' · ');
}

export function describePlace(leak: RedactionLeak, isAr: boolean): string {
  if (leak.pageIndex === null) return isAr ? 'الملف كله' : 'Whole file';
  const page = isAr ? `الصفحة ${String(leak.pageIndex + 1)}` : `Page ${String(leak.pageIndex + 1)}`;
  if (leak.box === null) return page;
  const middle = leak.box.yRatio + leak.box.heightRatio / 2;
  const where = middle < 1 / 3 ? (isAr ? 'أعلى' : 'top') : middle < 2 / 3 ? (isAr ? 'وسط' : 'middle') : (isAr ? 'أسفل' : 'bottom');
  return isAr ? `${page}، ${where}` : `${page}, ${where}`;
}

export type RedactionVerdict = 'danger' | 'review' | 'clean';
export function verdictOf(report: RedactionCheckReport): RedactionVerdict {
  if (report.leaks.some((l) => l.level === 'danger')) return 'danger';
  return report.leaks.length > 0 || report.unreadablePages.length > 0 || report.pictureOnlyPages.length > 0 ? 'review' : 'clean';
}

export function limitsText(isAr: boolean): string {
  return isAr
    ? 'الكلمات داخل الصور تُقرأ فقط إذا طلبت ذلك، وقد يخطئ التعرّف عليها. ولا يكشف الفحص التمويه أو البكسلة التي يمكن عكسها، ولا أن عرض الفراغ قد يدل على الاسم. راجع هذه بنفسك.'
    : 'Words inside pictures are read only when you ask, and the reader can make mistakes. The check can’t tell whether blurred or pixelated parts can be restored, or whether the width of a gap gives a name away. Look at those yourself.';
}

/** A report to keep or send: places and lengths only. */
export function buildRedactionReportText(fileName: string, report: RedactionCheckReport, isAr: boolean): string {
  const verdict = verdictOf(report);
  const lines = [
    isAr ? 'تقرير فحص الطمس — محطة PDF' : 'Redaction check report — PDF Station',
    `${isAr ? 'الملف' : 'File'}: ${fileName}`,
    `${isAr ? 'الصفحات' : 'Pages'}: ${String(report.pageCount)}`,
    `${isAr ? 'النتيجة' : 'Result'}: ${
      verdict === 'danger' ? (isAr ? 'يمكن قراءة شيء كان يُفترض أنه مخفي' : 'something meant to be hidden can still be read')
      : verdict === 'review' ? (isAr ? 'تحتاج إلى مراجعتك' : 'needs a look from you')
      : (isAr ? 'لم يُعثر على شيء مخفي' : 'nothing hidden was found')}`,
    '',
    ...report.leaks.map((l) => {
      const size = describeSize(l, isAr);
      return `- ${describePlace(l, isAr)}: ${describeLeak(l, isAr)}${size.length > 0 ? ` (${size})` : ''}`;
    }),
  ];
  if (report.unreadablePages.length > 0) lines.push(`- ${isAr ? 'صفحات تعذّرت قراءتها' : 'Pages that could not be read'}: ${report.unreadablePages.join(', ')}`);
  if (report.pictureOnlyPages.length > 0) lines.push(`- ${isAr ? 'صفحات هي صور فقط' : 'Pages that are only pictures'}: ${report.pictureOnlyPages.join(', ')}`);
  lines.push('', limitsText(isAr), isAr ? 'النص المخفي نفسه غير مكتوب في هذا التقرير.' : 'The hidden text itself is not written in this report.');
  return lines.join('\n');
}
