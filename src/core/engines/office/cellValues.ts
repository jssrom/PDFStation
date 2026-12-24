/**
 * What a cell of a PDF table means to a spreadsheet: a number that can be added up, a date, or
 * text. Codes such as "0012", telephone numbers and long account numbers stay text, because as
 * numbers they would lose digits.
 */

export type CellValue =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'number'; readonly value: number; /** Number format as Excel writes it. */ readonly format: string };

const CURRENCY = String.raw`(?:[$€£¥₹]|OMR|AED|SAR|QAR|KWD|BHD|EGP|JOD|USD|EUR|GBP|INR|ر\.ع\.?|ر\.س\.?|د\.إ\.?|ر\.ق\.?|د\.ك\.?|د\.ب\.?|ج\.م\.?|د\.أ\.?|ريال|درهم|دينار|جنيه)`;
const BEFORE_RX = new RegExp(`^(${CURRENCY})\\s*(.+)$`, 'u');
const AFTER_RX = new RegExp(`^(.+?)\\s*(${CURRENCY})$`, 'u');
const HIDDEN_RX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** ١٢٣ and ۱۲۳ → 123, with their own decimal and thousands signs. */
const plainDigits = (s: string): string =>
  s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/\u066B/g, '.').replace(/\u066C/g, ',').replace(/\u066A/g, '%');

function readPlainNumber(s: string): { readonly value: number; readonly format: string } | null {
  let digits = s;
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(s)) digits = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) || /^\d{1,3}(?: \d{3})+(?:\.\d+)?$/.test(s)) digits = s.replace(/[, ]/g, '');
  else if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const [whole = '', parts = ''] = digits.split('.');
  const grouped = digits !== s;
  if (/^0\d/.test(whole) || (whole + parts).length > 15 || (!grouped && whole.length > 11)) return null;
  const decimals = parts.length > 0 ? `.${'0'.repeat(parts.length)}` : '';
  return { value: Number(digits), format: grouped ? `#,##0${decimals}` : parts.length > 0 ? `0${decimals}` : 'General' };
}

export function readCell(text: string): CellValue {
  const asText: CellValue = { kind: 'text', text };
  const native = /[\u0660-\u0669]/.test(text) && !/\d/.test(text);
  let s = plainDigits(text.replace(HIDDEN_RX, '')).replace(/[\u00A0\u202F]/g, ' ').trim();
  if (s.length === 0 || s.length > 40 || !/\d/.test(s)) return asText;
  let sign = 1;
  let brackets = false;
  if (/^\(.+\)$/.test(s)) { sign = -1; brackets = true; s = s.slice(1, -1).trim(); }
  const minus = /^[-\u2212]\s?(?=[^-\s])/;
  if (minus.test(s)) { if (brackets) return asText; sign = -1; s = s.replace(minus, ''); }
  const before = BEFORE_RX.exec(s);
  const after = before === null ? AFTER_RX.exec(s) : null;
  let money = '';
  if (before !== null) { money = before[1] ?? ''; s = before[2] ?? ''; } else if (after !== null) { money = after[2] ?? ''; s = after[1] ?? ''; }
  if (money !== '' && minus.test(s)) { sign = -1; s = s.replace(minus, ''); }
  const percent = money === '' && /^[\d.,]+\s?%$/.test(s);
  if (percent) s = s.replace(/\s?%$/, '');
  const read = readPlainNumber(s);
  if (read === null) return asText;
  // A year or a list number with "-" in front of it is still a number; a lone "2026" as well.
  const shape = percent ? `${read.format === 'General' ? '0' : read.format}%` : money === '' ? read.format : (() => {
    const number = read.format === 'General' ? '0' : read.format;
    const quoted = `"${money.replace(/"/g, '')}"`;
    return before !== null ? (/^[$€£¥₹]$/.test(money) ? `${quoted}${number}` : `${quoted} ${number}`) : `${number} ${quoted}`;
  })();
  const format = `${native && shape !== 'General' ? '[$-2000401]' : ''}${native && shape === 'General' ? '[$-2000401]0' : shape}`;
  return { kind: 'number', value: (sign * read.value) / (percent ? 100 : 1), format: brackets ? `${format === 'General' ? '0' : format};(${format === 'General' ? '0' : format})` : format };
}

const DATE_RX = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;
const YEAR_FIRST_RX = /^(\d{4})([/.-])(\d{1,2})\2(\d{1,2})$/;

function serialOf(year: number, month: number, day: number): number | null {
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  if (year < 1901 || year > 2199 || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return Math.round(time / 86_400_000) + 25_569;
}

/**
 * Reads one column together. "05/03/2026" is the 5th of March in one country and the 3rd of May in
 * another, so dates become real dates only when another date of the column shows which it is. A
 * column with codes that start with 0 stays text from top to bottom.
 */
export function readColumn(texts: readonly string[]): readonly CellValue[] {
  const plain = texts.map((t) => plainDigits(t.replace(HIDDEN_RX, '')).trim());
  const dates = plain.map((t) => DATE_RX.exec(t));
  const dayFirst = dates.some((d) => d !== null && Number(d[1]) > 12);
  const monthFirst = dates.some((d) => d !== null && Number(d[3]) > 12);
  const codes = plain.filter((t) => /^0\d+$/.test(t)).length > 0;
  return texts.map((text, i): CellValue => {
    const date = dates[i] ?? null;
    if (date !== null && dayFirst !== monthFirst) {
      const [first, sign, second, year] = [Number(date[1]), date[2] ?? '/', Number(date[3]), Number(date[4])];
      const serial = dayFirst ? serialOf(year, second, first) : serialOf(year, first, second);
      const place = sign === '/' ? '\\/' : sign === '-' ? '\\-' : '\\.';
      if (serial !== null) return { kind: 'number', value: serial, format: (dayFirst ? ['dd', 'mm', 'yyyy'] : ['mm', 'dd', 'yyyy']).join(place) };
    }
    const yearFirst = YEAR_FIRST_RX.exec(plain[i] ?? '');
    if (yearFirst !== null) {
      const serial = serialOf(Number(yearFirst[1]), Number(yearFirst[3]), Number(yearFirst[4]));
      const place = yearFirst[2] === '/' ? '\\/' : yearFirst[2] === '-' ? '\\-' : '\\.';
      if (serial !== null) return { kind: 'number', value: serial, format: ['yyyy', 'mm', 'dd'].join(place) };
    }
    if (codes && /^\d+$/.test(plain[i] ?? '')) return { kind: 'text', text };
    return readCell(text);
  });
}
