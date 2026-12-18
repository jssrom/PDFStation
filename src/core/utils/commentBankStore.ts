import { isUniversityLabModeActive } from './preferencesStore';
const COMMENT_BANK_KEY = 'pdftoolbox.teacher.commentbank.v1';
const CATEGORIZED_STICKERS_KEY = 'pdfstation.teacher.stickers.v1';

export const DEFAULT_TEACHER_COMMENTS: readonly string[] = [
  'أحسنت! خطوات واضحة ومرتبة',
  'يرجى توضيح خطوات الحل',
  'تحقق من وحدات القياس',
  'Great work — clear reasoning!',
  'Show your working steps',
  'Check units & final rounding',
];

export type StickerSkillCategory =
  | 'comprehension'
  | 'method'
  | 'accuracy'
  | 'writing'
  | 'praise';

export interface CategorizedSticker {
  readonly id: string;
  readonly text: string;
  readonly skillCategory: StickerSkillCategory;
  readonly usageCount: number;
}

export const STICKER_CATEGORIES: readonly {
  readonly id: StickerSkillCategory;
  readonly labelAr: string;
  readonly labelEn: string;
}[] = [
  { id: 'method', labelAr: 'خطوات الحل', labelEn: 'Working Steps' },
  { id: 'accuracy', labelAr: 'الدقة والوحدات', labelEn: 'Units & Accuracy' },
  { id: 'comprehension', labelAr: 'الفهم والاستيعاب', labelEn: 'Comprehension' },
  { id: 'writing', labelAr: 'الصياغة والإملاء', labelEn: 'Writing & Clarity' },
  { id: 'praise', labelAr: 'تميّز وتعزيز', labelEn: 'Praise' },
];

export const DEFAULT_CATEGORIZED_STICKERS: readonly CategorizedSticker[] = [
  { id: 'stk-1', text: 'يرجى توضيح خطوات الحل بالتفصيل', skillCategory: 'method', usageCount: 0 },
  { id: 'stk-2', text: 'تحقق من وحدات القياس والتقريب النهائي', skillCategory: 'accuracy', usageCount: 0 },
  { id: 'stk-3', text: 'اربط الإجابة بالمفهوم العلمي في السؤال', skillCategory: 'comprehension', usageCount: 0 },
  { id: 'stk-4', text: 'راجع الإملاء وعلامات الترقيم', skillCategory: 'writing', usageCount: 0 },
  { id: 'stk-5', text: 'أحسنت! إجابة دقيقة ومنظمة', skillCategory: 'praise', usageCount: 0 },
  { id: 'stk-6', text: 'Show intermediate working steps', skillCategory: 'method', usageCount: 0 },
  { id: 'stk-7', text: 'Check units & rounding', skillCategory: 'accuracy', usageCount: 0 },
];

export function loadCommentBank(): readonly string[] {
  try {
    const raw = window.localStorage.getItem(COMMENT_BANK_KEY);
    if (raw === null) return DEFAULT_TEACHER_COMMENTS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_TEACHER_COMMENTS;
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, 30);
  } catch {
    return DEFAULT_TEACHER_COMMENTS;
  }
}

export function saveCommentBank(comments: readonly string[]): void {
  if (isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(COMMENT_BANK_KEY, JSON.stringify(comments.slice(0, 30)));
  } catch {
    // Ignore restricted storage
  }
}

export function addBankComment(existing: readonly string[], text: string): readonly string[] {
  const clean = text.trim();
  if (clean.length === 0) return existing;
  const next = [clean, ...existing.filter((c) => c !== clean)].slice(0, 30);
  saveCommentBank(next);
  return next;
}

export function removeBankComment(existing: readonly string[], text: string): readonly string[] {
  const next = existing.filter((c) => c !== text);
  saveCommentBank(next);
  return next;
}

export function loadCategorizedStickers(): readonly CategorizedSticker[] {
  if (typeof window === 'undefined') return DEFAULT_CATEGORIZED_STICKERS;
  try {
    const raw = window.localStorage.getItem(CATEGORIZED_STICKERS_KEY);
    if (raw === null) return DEFAULT_CATEGORIZED_STICKERS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_CATEGORIZED_STICKERS;
    const valid = parsed.filter((item): item is CategorizedSticker => {
      if (typeof item !== 'object' || item === null) return false;
      const obj = item as Record<string, unknown>;
      return (
        typeof obj['id'] === 'string' &&
        typeof obj['text'] === 'string' &&
        typeof obj['skillCategory'] === 'string' &&
        typeof obj['usageCount'] === 'number'
      );
    });
    return valid.length > 0 ? valid.slice(0, 50) : DEFAULT_CATEGORIZED_STICKERS;
  } catch {
    return DEFAULT_CATEGORIZED_STICKERS;
  }
}

export function saveCategorizedStickers(stickers: readonly CategorizedSticker[]): void {
  if (typeof window === 'undefined' || isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(CATEGORIZED_STICKERS_KEY, JSON.stringify(stickers.slice(0, 50)));
  } catch {
    // Ignore restricted storage
  }
}

export function addCategorizedSticker(
  existing: readonly CategorizedSticker[],
  text: string,
  skillCategory: StickerSkillCategory,
): readonly CategorizedSticker[] {
  const clean = text.trim();
  if (clean.length === 0) return existing;
  if (existing.some((s) => s.text === clean)) return existing;
  const next: CategorizedSticker[] = [
    { id: `stk-${String(Date.now())}`, text: clean, skillCategory, usageCount: 0 },
    ...existing,
  ].slice(0, 50);
  saveCategorizedStickers(next);
  return next;
}

export function recordStickerUsage(
  existing: readonly CategorizedSticker[],
  stickerId: string,
): readonly CategorizedSticker[] {
  const next = existing.map((s) =>
    s.id === stickerId ? { ...s, usageCount: s.usageCount + 1 } : s,
  );
  saveCategorizedStickers(next);
  return next;
}

export function resetStickerTallies(
  existing: readonly CategorizedSticker[],
): readonly CategorizedSticker[] {
  const next = existing.map((s) => ({ ...s, usageCount: 0 }));
  saveCategorizedStickers(next);
  return next;
}

/**
 * Suggestion 09: Returns the top recurring class errors (excluding pure praise stickers)
 * sorted by usage frequency so teachers see which skill needs reteaching.
 */
export function getTopClassErrors(
  stickers: readonly CategorizedSticker[],
  topN = 5,
): readonly CategorizedSticker[] {
  return stickers
    .filter((s) => s.skillCategory !== 'praise' && s.usageCount > 0)
    .sort((a, b) => b.usageCount - a.usageCount)
    .slice(0, topN);
}
