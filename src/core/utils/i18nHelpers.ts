/**
 * UI 5: Normalizes Arabic text for forgiving search matching:
 * أ / إ / آ -> ا, ة -> ه, ى -> ي, strips tashkeel diacritics & tatweel.
 */
export function normalizeForSearch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

/**
 * UI 8: Proper Arabic & English pluralization for page counts:
 * 1 -> صفحة واحدة, 2 -> صفحتان, 3..10 -> N صفحات, 11+ -> N صفحة
 */
export function formatPageCount(count: number, locale: 'ar' | 'en'): string {
  if (locale === 'en') {
    return count === 1 ? '1 page' : `${String(count)} pages`;
  }
  if (count === 1) return 'صفحة واحدة';
  if (count === 2) return 'صفحتان';
  const mod100 = count % 100;
  if (mod100 >= 3 && mod100 <= 10) return `${String(count)} صفحات`;
  return `${String(count)} صفحة`;
}

/** "ملفان", "3 ملفات", "11 ملفاً" / "2 files". */
export function formatFileCount(count: number, locale: 'ar' | 'en'): string {
  if (locale === 'en') return count === 1 ? '1 file' : `${String(count)} files`;
  if (count === 1) return 'ملف واحد';
  if (count === 2) return 'ملفان';
  const mod100 = count % 100;
  return `${String(count)} ${mod100 >= 3 && mod100 <= 10 ? 'ملفات' : 'ملفاً'}`;
}

/**
 * UI 7: Platform-aware Command Palette shortcut label (⌘K on Mac, Ctrl+K on Win/Linux, empty on touch-only devices).
 */
export function getCommandShortcutHint(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return '';
  const isTouchOnly =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  if (isTouchOnly) return '';
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return isMac ? '⌘K' : 'Ctrl+K';
}
