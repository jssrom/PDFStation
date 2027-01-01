/**
 * Normalizes Arabic-Indic (٠-٩), Extended Arabic-Indic/Persian (۰-۹) digits
 * and Arabic decimal separator (٫) to ASCII equivalents while keeping raw ID strings untouched.
 */
export function normalizeLocalizedDigits(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
    } else if (code === 0x066b) {
      out += '.';
    } else {
      out += raw[i] ?? '';
    }
  }
  return out;
}

/**
 * Parses a localized numeric string strictly (supports Arabic/Persian numerals and Arabic decimal separator).
 * Returns null if the string is blank or contains non-numeric text.
 */
export function parseLocalizedNumber(raw: string): number | null {
  const cleaned = normalizeLocalizedDigits(raw.trim())
    .replace(/\u066c/g, '')
    .replace(/[\s\u00a0\u200f\u200e]+/g, '');
  if (cleaned.length === 0) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

function detectDelimiter(text: string): ',' | ';' | '\t' {
  let inQuotes = false;
  let hasComma = false;
  let hasSemi = false;
  let hasTab = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes) {
      if (ch === ',') hasComma = true;
      else if (ch === ';') hasSemi = true;
      else if (ch === '\t') hasTab = true;
      else if (ch === '\n' || ch === '\r') {
        if (hasComma || hasSemi || hasTab) break;
      }
    }
  }
  // Cells copied from a spreadsheet have tabs between them, and may well hold commas: "Smith, John".
  if (hasTab) return '\t';
  if (hasComma) return ',';
  if (hasSemi) return ';';
  return ',';
}

/**
 * RFC 4180 quoting-aware CSV parser preserving commas, semicolons, tabs,
 * escaped double quotes (""), and Arabic punctuation inside quoted fields.
 */
export function parseCsvRows(raw: string, forcedDelimiter?: ',' | ';' | '\t'): readonly (readonly string[])[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized.trim().length === 0) return [];
  const delimiter = forcedDelimiter ?? detectDelimiter(normalized);

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim().length === 0) {
      cell = '';
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

const NAME_HEADER_RX = /^(?:(?:full|student)?\s*name|student|الاسم(?:\s*الكامل)?|اسم\s*الطالبة?|الطالبة?)$/i;
const ID_HEADER_RX = /^(?:(?:student)?[\s._-]?(?:id|no\.?|number)|code|رقم|الرقم(?:\s*(?:الجامعي|الأكاديمي))?|رقم\s*الطالبة?|الرمز)$/i;
export const isNameHeader = (cell: string): boolean => NAME_HEADER_RX.test(cell.trim());
const SCORE_HEADER_RX = /^(?:score|mark|marks|grade|points|total|result|الدرجة|درجة|العلامة|المجموع|التقييم)$/i;
export const isScoreHeader = (cell: string): boolean => SCORE_HEADER_RX.test(cell.trim());
export const isIdHeader = (cell: string): boolean => ID_HEADER_RX.test(cell.trim());

export interface StudentColumns { readonly hasHeader: boolean; readonly name: number; readonly id: number }

/** Which columns of a class list hold the names and the numbers. Without a first row that says so: name, then number. */
export function studentColumns(firstRow: readonly string[]): StudentColumns {
  const name = firstRow.findIndex(isNameHeader);
  if (name < 0) return { hasHeader: false, name: 0, id: 1 };
  const id = firstRow.findIndex((cell, i) => i !== name && isIdHeader(cell));
  return { hasHeader: true, name, id: id >= 0 ? id : name === 0 ? 1 : 0 };
}
