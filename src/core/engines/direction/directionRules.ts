/**
 * Rules for Arabic text that hold in any file format.
 *
 * They follow "Rules for correct Arabic in PowerPoint and Word files" from Fixer by Jalal Al-Rashdi
 * (https://github.com/jssrom/fixer/tree/main/rules, CC BY 4.0) and are written new for this app. The
 * examples published with the rules are in tests/fixtures/direction/cases.json.
 */

const ARABIC_LETTER_RX = /[\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u06EE\u06EF\u06FA-\u06FC\u0750-\u077F\u08A0-\u08C9\uFB50-\uFDFD\uFE70-\uFEFC]/;
const LATIN_LETTER_RX = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/;
const PHRASE_END_RX = /[.,:;!?\u060C\u061B\u061F]$/;

export const isArabicLetter = (c: string): boolean => ARABIC_LETTER_RX.test(c);
export const isLatinLetter = (c: string): boolean => LATIN_LETTER_RX.test(c);

/** A paragraph is Arabic if its first letter is, or if most of its letters are. */
export function isArabicParagraph(text: string): boolean {
  const letters = Array.from(text).filter((c) => isArabicLetter(c) || isLatinLetter(c));
  const arabic = letters.filter(isArabicLetter).length;
  return arabic > 0 && (isArabicLetter(letters[0] ?? '') || arabic * 2 > letters.length);
}

export interface DigitUse { readonly western: boolean; readonly arabicIndic: boolean }

/** Which digits a text writes its own numbers with. "Office 365" and "ISO 9001-2" are names, not numbers of the text. */
export function digitsUsed(text: string): DigitUse {
  const words = text.split(/\s+/u).filter((w) => w.length > 0);
  const partOfName = (i: number): boolean => {
    const [before = '', word = '', after = ''] = [words[i - 1], words[i], words[i + 1]];
    return LATIN_LETTER_RX.test(word) ||
      (LATIN_LETTER_RX.test(before) && !PHRASE_END_RX.test(before)) ||
      (LATIN_LETTER_RX.test(after) && !PHRASE_END_RX.test(word));
  };
  return {
    western: words.some((w, i) => /[0-9]/.test(w) && !partOfName(i)),
    arabicIndic: /[\u0660-\u0669\u06F0-\u06F9]/.test(text),
  };
}

/** Headings of a first and of a last column, without "ال", and how clearly each one says so. */
const FIRST_COLUMN: ReadonlyMap<string, number> = new Map([
  ...['م', 'ت', '#', 'no', 'مسلسل', 'تسلسل', 'اسم', 'بند', 'صنف', 'منتج', 'مشروع', 'نشاط', 'مهمة', 'مدينة', 'مصطلح', 'مرحلة', 'مؤشر', 'معيار', 'عنصر', 'موضوع', 'مجال', 'هدف', 'سؤال', 'بيان'].map((w) => [w, 2] as const),
  ...['تاريخ', 'وقت', 'يوم', 'شهر', 'سنة', 'عام', 'رقم', 'قسم', 'فرع', 'دولة', 'خدمة', 'مادة', 'معدة', 'نوع'].map((w) => [w, 1] as const),
]);
const LAST_COLUMN: ReadonlyMap<string, number> = new Map([
  ...['ملاحظات', 'ملاحظة', 'إجمالي', 'مجموع', 'نسبة'].map((w) => [w, 2] as const),
  ...['حالة', 'قيمة', 'سعر', 'مدة', 'درجة', 'تكلفة', 'كمية', 'نتيجة', 'معنى', 'شرح', 'وصف', 'تعليق', 'عدد'].map((w) => [w, 1] as const),
]);

const wordCharacters = (s: string): number => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
const averageLength = (column: readonly string[]): number => column.reduce((n, c) => n + wordCharacters(c), 0) / Math.max(1, column.length);
const toNumber = (s: string): number | null => {
  if (!/^[0-9\u0660-\u0669\u06F0-\u06F9]{1,4}$/.test(s)) return null;
  return Number(s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 15)));
};
const isAmount = (s: string): boolean => {
  const digits = (s.match(/\p{N}/gu) ?? []).length;
  return digits > 0 && digits * 2 > wordCharacters(s) && !/[:/]/.test(s);
};

/** How strongly one heading beats the one at the other end. */
function headingPoints(list: ReadonlyMap<string, number>, here: string, there: string): number {
  const of = (h: string): number => list.get(h.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim().replace(/^ال/, '')) ?? 0;
  const [a, b] = [of(here), of(there)];
  return a === b ? 0 : a > b ? a : -b;
}

/** Headings with the same name and a number, such as "سنة 2024 | سنة 2025": 1 when they count up, -1 when they count down. */
function headingsCount(head: readonly string[]): number {
  const numbered = head.flatMap((h) => {
    const value = toNumber((h.match(/\p{N}/gu) ?? []).join(''));
    return value === null ? [] : [{ value, name: h.replace(/\p{N}/gu, '').trim() }];
  });
  if (numbered.length < 2 || new Set(numbered.map((n) => n.name)).size > 1) return 0;
  const steps = new Set(numbered.slice(1).map((n, i) => Math.sign(n.value - (numbered[i]?.value ?? 0))));
  const [step = 0] = steps;
  return steps.size === 1 ? step : 0;
}

/**
 * Where an Arabic table starts, judged by what is in it. The rows are given as they stand on the page,
 * from left to right. "left": the first column is on the left, so the table should be turned.
 * "right": it is right as it is. null: a person has to say.
 */
export function tableStart(rows: readonly (readonly string[])[]): 'left' | 'right' | null {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const full = rows.map((r) => r.map((c) => c.trim())).filter((r) => width > 1 && r.length === width && r[0] !== '' && r[width - 1] !== '');
  const [head, ...body] = full;
  if (head === undefined) return null;
  const [leftHead = '', rightHead = ''] = [head[0], head[width - 1]];
  const left = body.map((r) => r[0] ?? '');
  const right = body.map((r) => r[width - 1] ?? '');
  const isCount = (column: readonly string[]): boolean => column.length > 1 && column.every((c, i) => toNumber(c) === i + 1);
  const amounts = (column: readonly string[]): boolean => column.length > 0 && column.filter(isAmount).length * 2 >= column.length;

  let points = headingPoints(FIRST_COLUMN, leftHead, rightHead) + headingPoints(LAST_COLUMN, rightHead, leftHead);
  // "الاسم:" stands before what it asks for.
  const labels = (column: number): boolean => full.length > 1 && full.every((r) => /^[:\uFF1A]|[:\uFF1A]$/.test(r[column] ?? ''));
  if (width === 2 && labels(0) !== labels(1)) points += labels(0) ? 2 : -2;
  if (isCount(left)) points += 3;
  if (isCount(right)) points -= 3;
  points += 2 * headingsCount(head);
  const [amountsLeft, amountsRight] = [amounts(left), amounts(right)];
  if (amountsLeft !== amountsRight) points += amountsRight ? 1 : -1;
  else if (!amountsLeft && body.length > 0 && Math.abs(points) < 2) {
    // Names are short and stand first; what is said about them is long and stands last.
    const [a, b] = [averageLength(left), averageLength(right)];
    if (b >= a * 2) points += 1;
    else if (a >= b * 2) points -= 1;
  }
  return points >= 2 ? 'left' : points <= -2 ? 'right' : null;
}
