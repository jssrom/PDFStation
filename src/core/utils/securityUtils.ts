export const MAX_CANVAS_DIM = 4096;
export const MAX_CANVAS_PIXELS = 16_777_216;

const UNSAFE_FILENAME_REGEX = /[<>:"/\\|?*\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function stripControlChars(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? '_' : ch;
  }
  return out;
}

export function sanitizeFileName(rawName: string, requiredExtension?: string): string {
  const stripped = stripControlChars(rawName)
    .replace(UNSAFE_FILENAME_REGEX, '_')
    .replace(/\.\./g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[._]+/, '');

  const base = stripped.length > 0 ? stripped.slice(0, 180) : 'document';
  if (requiredExtension === undefined || requiredExtension.length === 0) {
    return base;
  }
  const normalizedExt = requiredExtension.startsWith('.')
    ? requiredExtension.toLowerCase()
    : `.${requiredExtension.toLowerCase()}`;
  return base.toLowerCase().endsWith(normalizedExt) ? base : `${base}${normalizedExt}`;
}

export function sanitizeZipEntryName(rawName: string): string {
  return sanitizeFileName(rawName).replace(/^\/+/, '');
}

/**
 * Neutralizes spreadsheet formula injection (CSV/DDE attacks) in Excel & LibreOffice Calc
 * while preserving normal negative numbers (-12.50), phone numbers (+968 91234567),
 * and Markdown/bullet lines ("- Item").
 */
export function neutralizeCsvFormula(cell: string): string {
  const trimmed = cell.trimStart();
  if (trimmed.length === 0) return cell;

  // Always neutralize '=' or '@' or leading tab/CR
  if (/^[\t\r]/.test(cell) || trimmed.startsWith('=') || trimmed.startsWith('@')) {
    return `'${cell}`;
  }

  // For '+' or '-': allow plain numbers (-12.50, +3.14), phone numbers (+968 9123 4567),
  // and prose bullets ("- Breadth-First"), while neutralizing formula-like expressions (+SUM(, -CMD|, +1+1, -2+3)
  if (trimmed.startsWith('+') || trimmed.startsWith('-')) {
    const isPlainNumber = /^[+-]\d+(?:[.,]\d+)?%?$/.test(trimmed);
    const isPhoneNumber = /^\+\d{1,3}(?:[\s-]?\d{2,4}){2,4}$/.test(trimmed);
    // Reject formula/DDE payloads disguised as prose bullets (e.g. "- cmd|' /C calc'!A0" or "- SUM(A1:A9)")
    const hasFormulaSyntax = /[|=!@()[\]{}]/.test(trimmed);
    const isBulletProse = !hasFormulaSyntax && /^-\s+[A-Za-z\u0600-\u06FF]/.test(trimmed);
    if (!isPlainNumber && !isPhoneNumber && !isBulletProse) {
      return `'${cell}`;
    }
  }

  return cell;
}

export function generateSecureRandomPassword(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

export function clampCanvasDimensions(
  rawWidth: number,
  rawHeight: number,
): { readonly width: number; readonly height: number; readonly scaleFactor: number } {
  const w = Math.max(1, Math.ceil(rawWidth));
  const h = Math.max(1, Math.ceil(rawHeight));

  let scale = 1;
  if (w > MAX_CANVAS_DIM || h > MAX_CANVAS_DIM) {
    scale = Math.min(scale, MAX_CANVAS_DIM / Math.max(w, h));
  }
  const pixels = w * scale * (h * scale);
  if (pixels > MAX_CANVAS_PIXELS) {
    scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  }

  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scaleFactor: scale,
  };
}

const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const COMBINING_MARK_REGEX = /^[\u064B-\u065F\u0670\u06D6-\u06ED]$/;

export function containsArabicScript(text: string): boolean {
  return ARABIC_SCRIPT_REGEX.test(text);
}

export function reverseGraphemeClusters(text: string): string {
  const clusters: string[] = [];
  for (const ch of Array.from(text)) {
    if (COMBINING_MARK_REGEX.test(ch) && clusters.length > 0) {
      const lastIdx = clusters.length - 1;
      clusters[lastIdx] = `${clusters[lastIdx] ?? ''}${ch}`;
    } else {
      clusters.push(ch);
    }
  }
  return clusters.reverse().join('');
}

export function prepareArabicPdfText(text: string): string {
  if (!ARABIC_SCRIPT_REGEX.test(text)) return text;
  return text.normalize('NFC').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
}

/**
 * Preserves full WinAnsi (ISO-8859-1 / Latin-1 0x20-0x7E & 0xA0-0xFF, e.g. José Müller)
 * while safely mapping common typographic punctuation.
 */
export function sanitizeForWinAnsi(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Returns local calendar date (YYYY-MM-DD) in the user's timezone instead of UTC.
 */
export function getLocalIsoDate(date = new Date()): string {
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const TOOL_PREFIX_REGEX =
  /^(?:compressed|sanitized|privacy-clean|metadata|encrypted|unlocked|watermarked|handout-[^-]+|print-light|cropped|notes|highlighted|normalized-[^-]+|under-[^-]+mb|bookmarked|numbered|signed|searchable|no-blanks|visual-diff|redacted|trimmed|share-safe|pipeline|filled|stamped|qr|replaced|reversed|grayscale|booklet|no-links|organized|covered)-/i;

/**
 * UX 9: Builds a clean output filename without stacking repeated tool prefixes
 * when chaining multiple tools (e.g. report.pdf -> report-compressed.pdf -> report-signed.pdf).
 */
export function buildCleanOutputName(originalFileName: string, suffix: string, ext = '.pdf'): string {
  const withoutExt = originalFileName.replace(/\.[^.]+$/, '');
  let stem = withoutExt;
  for (let i = 0; i < 4; i += 1) {
    const next = stem.replace(TOOL_PREFIX_REGEX, '');
    if (next === stem) break;
    stem = next;
  }
  stem = stem.replace(/-(?:compressed|signed|stamped|cropped|grayscale|clean|redacted|watermarked|booklet|reversed|filled|qr)$/i, '');
  const cleanStem = stem.trim().length > 0 ? stem.trim() : 'document';
  return sanitizeFileName(`${cleanStem}-${suffix}`, ext);
}
