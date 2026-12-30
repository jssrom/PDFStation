/** Arabic, Persian and Urdu share a script but not their spelling, their digits or all of their letters. */
export type ScriptLanguage = 'ar' | 'fa' | 'ur';

const count = (text: string, rx: RegExp): number => (text.match(rx) ?? []).length;
/** Letters that only Urdu has, and its full stop. */
const URDU_RX = /[\u0679\u0688\u0691\u06BA\u06BE\u06C1-\u06C3\u06D2-\u06D4]/g;

/** Which of the three a text is written in. Arabic, unless the text clearly says otherwise. */
export function languageOfText(text: string): ScriptLanguage {
  const plain = text.normalize('NFKC');
  const letters = count(plain, /\p{Script=Arabic}/gu);
  if (letters < 4) return 'ar';
  if (count(plain, URDU_RX) > letters * 0.03) return 'ur';
  // پ چ ژ گ, and the ک and ی of Persian keyboards, against the ي, ك, ة and ى of Arabic ones.
  // An Arabic text can hold a Persian name, so the two everyday letters have to be Persian too.
  const persian = count(plain, /[\u06A9\u06CC]/g);
  return persian + count(plain, /[\u067E\u0686\u0698\u06AF]/g) > letters * 0.04 && persian > count(plain, /[\u064A\u0643\u0629\u0649]/g) ? 'fa' : 'ar';
}

/** Letters that the app's usual font does not have. */
export const needsUrduFont = (text: string): boolean => /[\u06C1-\u06C3\u06D2-\u06D4]/.test(text);

/**
 * 1, 2, 3, 0, 8 and 9 look the same in Persian and Arabic, and Chrome names such a sign after the wrong
 * one: "١۴۰۵" is one number in two scripts. A number with one Persian digit is Persian as a whole.
 */
export const onePersianNumber = (text: string): string =>
  text.replace(/[\u0660-\u0669\u06F0-\u06F9][\u0660-\u0669\u06F0-\u06F9.,:/\u066B\u066C-]*/g, (number) => (/[\u06F0-\u06F9]/.test(number) ? number.replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0x90)) : number));

/** After "۱۴۰۵" elsewhere on the page, "١٣٨" is Persian too. */
export function persianDigits(text: string): string {
  const fixed = onePersianNumber(text);
  return languageOfText(fixed) === 'ar' || !/[\u06F0-\u06F9]/.test(fixed) ? fixed : fixed.replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0x90));
}
