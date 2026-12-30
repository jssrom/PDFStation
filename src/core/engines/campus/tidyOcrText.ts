/**
 * Puts right what the text reader gets wrong in every Arabic page: it knows the marks of English better
 * ("المؤسسة," for "المؤسسة،") and writes "%85" for "85%". Words are never changed.
 */
const LETTER = '\\u0621-\\u064A\\u0671-\\u06D3';
const ENDS = '(?=\\s|$)';
const MARKS: readonly (readonly [string, string])[] = [[',', '،'], [';', '؛'], ['\\?', '؟']];

export function tidyOcrText(text: string): string {
  return text.split('\n').map((line) => {
    if (!new RegExp(`[${LETTER}]{2}`).test(line)) return line;
    let out = line.replace(/\u0640+/g, '').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
    for (const [latin, arabic] of MARKS) out = out.replace(new RegExp(`(?<=[${LETTER}\\d])\\s?${latin}${ENDS}`, 'g'), arabic);
    out = out.replace(/([\u060C,])\s?\.(?=\s|$)/g, '،').replace(/%(\d[\d.,]*\d|\d)(?![\d%])/g, '$1%').replace(/٪([\u0660-\u0669]+)/g, '$1٪');
    // A closing quote that nothing opened is a comma of the page.
    let open = 0;
    out = out.replace(/[«»]/g, (quote, at: number) => {
      if (quote === '«') { open += 1; return quote; }
      if (open > 0) { open -= 1; return quote; }
      return new RegExp(`[${LETTER}\\d]$`).test(out.slice(0, at)) && /^(?:\s|$)/.test(out.slice(at + 1)) ? '،' : quote;
    });
    return out;
  }).join('\n');
}
