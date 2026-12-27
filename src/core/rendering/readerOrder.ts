/**
 * PDF.js puts the letters of an Arabic line back into reading order. It takes long dashes, bullets, arrows and
 * curly quotes for English letters, though, so in "المشاريع — azal" the dash ends up on the wrong side of the
 * English word. The dash is only on the wrong side of its own group, so it can be put back exactly.
 */
const ARABIC = '\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF';
/** Signs that belong to neither direction and that PDF.js counts as English. */
const SIGN = '\\u2010-\\u2027\\u2030-\\u205E\\u2190-\\u2BFF';
const GROUP_RX = new RegExp(`[^\\s${ARABIC}](?:[^${ARABIC}]*[^\\s${ARABIC}])?`, 'gu');
const FROM_FIRST_RX = new RegExp(`[\\p{L}${SIGN}].*$`, 'su');
const TO_LAST_RX = new RegExp(`^.*[\\p{L}\\p{N}${SIGN}]`, 'su');
const SIGN_RX = new RegExp(`[${SIGN}]`, 'u');
/** The English or the number in a group, with what is written close to it: "C++", "#5", "2.4". */
const CORE_RX = /[@#_$]*[\p{L}\p{N}](?:.*[\p{L}\p{N}])?[+#%_]*/su;

const turned = (text: string): string => Array.from(text).reverse().join('');

export function withSignsInPlace(text: string): string {
  if (!SIGN_RX.test(text)) return text;
  return text.replace(GROUP_RX, (group) => {
    const run = TO_LAST_RX.exec(FROM_FIRST_RX.exec(group)?.[0] ?? '')?.[0] ?? '';
    const core = CORE_RX.exec(run);
    // "2 — 5" could have been drawn either way round, so numbers alone stay as they came.
    if (core === null || !/\p{L}/u.test(core[0])) return group;
    const [before, after] = [run.slice(0, core.index), run.slice(core.index + core[0].length)];
    if (!SIGN_RX.test(before + after)) return group;
    const at = group.indexOf(run);
    return `${group.slice(0, at)}${turned(after)}${core[0]}${turned(before)}${group.slice(at + run.length)}`;
  });
}
