import { toWesternDigits } from './personalData';

/** One spelling for comparing: Western digits, no spaces, vowel marks or stretching, one form of alef. */
export function comparable(text: string): string {
  return toWesternDigits(text.normalize('NFKC'))
    .toLowerCase()
    .replace(/[\p{M}\u0640]/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

const wordsOf = (text: string): readonly string[] => text.split(/[^\p{L}\p{N}\p{M}]+/u).map(comparable).filter((w) => w.length > 0);

/** Letters Arabic writes onto the front of a word: "and", "so", "with", "like", "for", "the". */
const ARABIC_FRONT = /^[وف]?[بكل]?(?:ال|ل)?$/;

/**
 * Tells whether a text contains a word or a name. "Ali" is not found inside "quality", but is found
 * when it is written "A l i", and "سالم" is found in "لسالم". Long numbers count wherever they stand.
 */
export function containsWord(text: string): (word: string) => boolean {
  const parts = wordsOf(text);
  const joined = parts.join('');
  const starts: number[] = [];
  let at = 0;
  for (const part of parts) { starts.push(at); at += part.length; }
  const isStart = new Set(starts);
  const isEnd = new Set([...starts.slice(1), joined.length]);
  return (word) => {
    const key = comparable(word);
    if (key.length === 0) return false;
    const anywhere = key.length >= 10 || /^\d{5,}$/.test(key);
    for (let i = joined.indexOf(key); i !== -1; i = joined.indexOf(key, i + 1)) {
      if (anywhere) return true;
      if (!isEnd.has(i + key.length)) continue;
      if (isStart.has(i)) return true;
      const wordStart = starts.findLast((s) => s < i) ?? 0;
      if (/^\p{Script=Arabic}/u.test(key) && ARABIC_FRONT.test(joined.slice(wordStart, i))) return true;
    }
    return false;
  };
}

/**
 * Tells whether a title or a description repeats removed text: the whole piece, two of its words in
 * a row, a long number from it, or any word of a short piece, which is most likely a name.
 */
export function sameWordsTester(removed: readonly string[]): (text: string) => boolean {
  const pieces = removed.map((r) => ({ whole: comparable(r), words: wordsOf(r) })).filter((p) => p.whole.length >= 3);
  return (text) => {
    const whole = comparable(text);
    const words = wordsOf(text);
    if (whole.length === 0) return false;
    const pairs = new Set(words.slice(1).map((w, i) => `${words[i] ?? ''} ${w}`));
    return pieces.some((p) => {
      if (whole.includes(p.whole) || (whole.length >= 5 && p.whole.includes(whole))) return true;
      if (p.words.some((w) => /^\d{5,}$/.test(w) && whole.includes(w))) return true;
      if (p.words.length <= 4 && p.words.some((w) => w.length >= 3 && words.includes(w))) return true;
      return p.words.slice(1).some((w, i) => (p.words[i]?.length ?? 0) >= 3 && w.length >= 3 && pairs.has(`${p.words[i] ?? ''} ${w}`));
    });
  };
}
