import { isLowConfidenceArabicLine } from './arabicRepairPipeline';

/**
 * How far a page's extracted text can be trusted. A page that gives nothing, or gives letters the
 * file does not name, says so instead of passing for good text.
 */
export type PageTextState = 'ok' | 'partial' | 'needs-ocr';
export type PageTextReason = 'no-text' | 'unnamed-letters';

export interface PageTextVerdict {
  /** 1-based. */
  readonly page: number;
  readonly state: PageTextState;
  readonly reason?: PageTextReason;
}

/** From this share of unnamed letters on, the words cannot be made out and only OCR can help. */
const UNREADABLE_SHARE = 0.2;

export function judgePageText(
  page: number,
  text: string,
  counted: { readonly letters?: number; readonly lostLetters?: number } = {},
): PageTextVerdict {
  if (!/[\p{L}\p{N}\uFFFD]/u.test(text)) return { page, state: 'needs-ocr', reason: 'no-text' };
  const shown = (text.match(/\uFFFD/g) ?? []).length;
  const letters = counted.letters ?? (text.match(/[\p{L}\uFFFD]/gu) ?? []).length;
  const lost = Math.max(shown, counted.lostLetters ?? 0);
  if (lost > 0 && lost >= letters * UNREADABLE_SHARE) return { page, state: 'needs-ocr', reason: 'unnamed-letters' };
  if (lost > 0 || text.split('\n').some(isLowConfidenceArabicLine)) return { page, state: 'partial', reason: 'unnamed-letters' };
  return { page, state: 'ok' };
}

/** A line for the exported text, in both languages because the file may be passed on. */
export function pageNotice({ page, state, reason }: PageTextVerdict): string | null {
  if (state !== 'needs-ocr') return null;
  const n = String(page);
  return reason === 'no-text'
    ? `[الصفحة ${n}: لا يوجد فيها نص، فهي فارغة أو صورة. إن كانت صورة فشغّل «قراءة النص من الصور والمسح».]\n[Page ${n}: no text here; it is blank or a picture. If it is a picture, run “Read Text in Scans & Photos”.]`
    : `[الصفحة ${n}: الملف لا يعرّف كثيرًا من حروفها، والنص أدناه ناقص. شغّل «قراءة النص من الصور والمسح».]\n[Page ${n}: the file does not name many of its letters, so the text below is incomplete. Run “Read Text in Scans & Photos”.]`;
}
