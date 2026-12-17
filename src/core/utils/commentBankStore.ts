const COMMENT_BANK_KEY = 'pdftoolbox.teacher.commentbank.v1';

export const DEFAULT_TEACHER_COMMENTS: readonly string[] = [
  'أحسنت! خطوات واضحة ومرتبة',
  'يرجى توضيح خطوات الحل',
  'تحقق من وحدات القياس',
  'Great work — clear reasoning!',
  'Show your working steps',
  'Check units & final rounding',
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
