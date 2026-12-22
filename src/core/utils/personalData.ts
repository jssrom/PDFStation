/** Personal numbers and addresses, with the Gulf formats and Arabic digits. */
export type PersonalDataKind = 'email' | 'iban' | 'national-id' | 'phone' | 'card' | 'number';

export interface PersonalDataMatch {
  readonly kind: PersonalDataKind;
  readonly value: string;
}

/** ٠١٢ (Arabic) and ۰۱۲ (Persian) become 012. */
export function toWesternDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
}

const GULF_IBAN_LENGTH: Readonly<Record<string, number>> = { AE: 23, BH: 22, KW: 30, OM: 23, QA: 29, SA: 24 };

function passesIbanCheck(iban: string): boolean {
  let rest = 0;
  for (const ch of `${iban.slice(4)}${iban.slice(0, 4)}`) {
    const value = /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55;
    rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
  }
  return rest === 1;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

const isDate = (yymmdd: string): boolean => {
  const month = Number(yymmdd.slice(2, 4));
  const day = Number(yymmdd.slice(4, 6));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
};

/** ID numbers whose shape alone gives them away. */
function isNationalId(d: string): boolean {
  if (d.length === 15) return /^784(?:19|20)\d{2}/.test(d); // UAE
  if (d.length === 12) return /^[23]/.test(d) && isDate(d.slice(1, 7)); // Kuwait
  if (d.length === 11) return /^[23]\d{2}(?:048|050|051|356|400|414|422|512|524|586|608|634|682|736|760|784|818|887)/.test(d); // Qatar
  if (d.length === 10) return /^[12]/.test(d) && passesLuhn(d); // Saudi Arabia: citizens and residents
  return false;
}

function isPhone(raw: string, d: string): boolean {
  const international = /^(?:\+|00)/.test(raw.trim()) || /^(?:968|966|971|965|973|974)/.test(d);
  const local = d.replace(/^00/, '').replace(/^(?:968|966|971|965|973|974)/, '');
  if (international && d !== local) return local.length === 8 || local.length === 9 || (local.length === 10 && local.startsWith('0'));
  if (/^\+/.test(raw.trim())) return d.length >= 9 && d.length <= 15;
  return /^05\d{8}$/.test(d);
}

/** Finds personal data in text. Digits may be Arabic, and numbers may be written in groups. */
export function findPersonalData(rawText: string): readonly PersonalDataMatch[] {
  const out: PersonalDataMatch[] = [];
  let text = toWesternDigits(rawText).replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  const take = (rx: RegExp, judge: (hit: string) => PersonalDataKind | null): void => {
    text = text.replace(rx, (hit) => {
      const kind = judge(hit);
      if (kind === null) return hit;
      out.push({ kind, value: hit.trim() });
      return ' '.repeat(hit.length);
    });
  };
  take(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, () => 'email');
  take(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g, (hit) => {
    const iban = hit.replace(/ /g, '');
    // A capital word right after the number can be caught too, so "at least" the country's length.
    const gulfLength = GULF_IBAN_LENGTH[iban.slice(0, 2)];
    return (gulfLength !== undefined && iban.length >= gulfLength) || passesIbanCheck(iban) ? 'iban' : null;
  });
  take(/(?:\+|\b)\d(?:[ \-\u2011]?\d){5,18}\b/g, (hit) => {
    const d = hit.replace(/\D/g, '');
    if (isNationalId(d)) return 'national-id';
    if (isPhone(hit, d)) return 'phone';
    if (d.length >= 13 && d.length <= 19 && passesLuhn(d)) return 'card';
    return 'number';
  });
  return out;
}

export function personalDataKinds(text: string): readonly PersonalDataKind[] {
  return [...new Set(findPersonalData(text).map((m) => m.kind))];
}
