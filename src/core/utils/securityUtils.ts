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

export function neutralizeCsvFormula(cell: string): string {
  if (/^[\s\t\r]*[=+\-@]/.test(cell)) {
    return `'${cell}`;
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
const BRACKET_MIRROR: Readonly<Record<string, string>> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '«': '»',
  '»': '«',
};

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

  const tokens = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s،؛؟:]+|[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s،؛؟:]+/g);
  if (tokens === null) return text;

  const visualTokens = tokens.map((tok) => {
    if (ARABIC_SCRIPT_REGEX.test(tok)) {
      return reverseGraphemeClusters(tok);
    }
    return BRACKET_MIRROR[tok] ?? tok;
  });

  return visualTokens.reverse().join('');
}

export function sanitizeForWinAnsi(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
