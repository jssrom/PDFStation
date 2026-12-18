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
  if (hasComma) return ',';
  if (hasSemi) return ';';
  if (hasTab) return '\t';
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
