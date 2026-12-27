/** Which of its four forms an Arabic letter takes in a word: that depends on whether its neighbours can be joined. */

/** Letters that join only the one before them. */
const RIGHT_ONLY_RX = /[\u0622-\u0625\u0627\u0629\u062F-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06C0-\u06CB\u06CD\u06CF\u06D2\u06D3\u06D5]/;
const NEVER_RX = /[\u0621\u0674]/;
const LETTER_RX = /[\u0620-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u0750-\u077F]/;
export const VOWEL_MARK_RX = /[\u064B-\u065F\u0670\u06D6-\u06ED]/;
const ALEF_RX = /[\u0622\u0623\u0625\u0627]/;

const joinsNext = (c: string | undefined): boolean => c !== undefined && LETTER_RX.test(c) && !RIGHT_ONLY_RX.test(c) && !NEVER_RX.test(c);
const joinsBefore = (c: string | undefined): boolean => c !== undefined && LETTER_RX.test(c) && !NEVER_RX.test(c);

export type LetterForm = 'alone' | 'first' | 'middle' | 'last';

/** One letter of a word, or لا, which every font draws in a way of its own. */
export interface WordUnit {
  readonly letters: string;
  readonly form: LetterForm;
  /** The vowel marks on it, in the order they are typed. */
  readonly marks: string;
}

/** The units of a word, in reading order. Letters may come in groups that a font draws as one sign. */
export function unitsOf(groups: readonly { readonly letters: string; readonly marks: string }[]): readonly WordUnit[] {
  const joined: { letters: string; marks: string }[] = [];
  for (const g of groups) {
    const last = joined.at(-1);
    if (last?.letters === '\u0644' && ALEF_RX.test(g.letters.charAt(0)) && g.letters.length === 1) { last.letters += g.letters; last.marks += g.marks; } else joined.push({ ...g });
  }
  return joined.map((g, i) => {
    const before = joinsNext(joined[i - 1]?.letters.at(-1)) && joinsBefore(g.letters.at(0));
    const after = joinsNext(g.letters.at(-1)) && joinsBefore(joined[i + 1]?.letters.at(0));
    return { ...g, form: before ? (after ? 'middle' : 'last') : after ? 'first' : 'alone' };
  });
}

/** A typed word in groups of one letter with its marks. */
export function groupsOf(word: string): readonly { readonly letters: string; readonly marks: string }[] {
  const out: { letters: string; marks: string }[] = [];
  for (const c of word.normalize('NFC')) {
    const last = out.at(-1);
    if (VOWEL_MARK_RX.test(c) && last !== undefined) last.marks += c; else out.push({ letters: c, marks: '' });
  }
  return out;
}

/**
 * What a sign of a font stands for, in plain letters. Word names the letters of one sign from left to
 * right: "ال" for لا. No alef joins the letter after it, so that can only be read the other way round.
 */
export function plainLetters(text: string): string {
  const plain = Array.from(text.normalize('NFKC')).filter((c) => c.trim().length > 0).join('');
  return /^[\u0622\u0623\u0625\u0627]\u0644$/.test(plain) ? Array.from(plain).reverse().join('') : plain;
}

// --- Shaped letters ------------------------------------------------------------------------------------------

/** What a shaped letter such as U+FE91 is: the plain letter, and its form. */
export interface ShapedLetter { readonly letters: string; readonly form: LetterForm }

/** Unicode lists the forms of a letter in this order. The letters of Arabic itself come first, then those of Persian and Urdu. */
const FORMS: readonly LetterForm[] = ['alone', 'last', 'first', 'middle'];

export const SHAPED_LETTERS: ReadonlyMap<number, ShapedLetter> = (() => {
  const out = new Map<number, ShapedLetter>();
  let [letters, n] = ['', 0];
  for (const [from, to] of [[0xfe80, 0xfefc], [0xfb50, 0xfbb1], [0xfbd3, 0xfbe9], [0xfbfc, 0xfbff]] as const) {
    for (let code: number = from; code <= to; code += 1) {
      const plain = String.fromCodePoint(code).normalize('NFKC');
      n = plain === letters ? n + 1 : 0;
      letters = plain;
      // The two joined forms of ى without its other two.
      const form = code === 0xfbe8 ? 'first' : code === 0xfbe9 ? 'middle' : FORMS[n];
      if (form !== undefined) out.set(code, { letters: plain, form });
    }
  }
  return out;
})();
