import type { ActiveWorkspaceTool } from '../types.unified';

export interface ToolRecoveryAction {
  readonly targetTool: ActiveWorkspaceTool;
  readonly labelAr: string;
  readonly labelEn: string;
}

export interface HonestToolLimit {
  readonly ar: string;
  readonly en: string;
}

export const CONFIRM_BEFORE_RUN_TOOLS = new Set<ActiveWorkspaceTool>([
  'true-redaction',
  'redact-by-search',
  'anonymous-marking',
  'offline-ocr',
]);

export const TEXT_DEPENDENT_TOOLS = new Set<ActiveWorkspaceTool>([
  'redact-by-search',
  'chapter-word-count',
  'arabic-text-fixer',
  'extract-tables-csv',
  'pdf-to-word',
  'fix-typo',
  'auto-straighten',
]);

export const HONEST_TOOL_LIMITS: Partial<Readonly<Record<ActiveWorkspaceTool, HonestToolLimit>>> = {
  'fix-typo': {
    ar: 'يغطّي الكلمة القديمة بصرياً بمربع أبيض؛ النص القديم يبقى في طبقة البحث (للحذف النهائي استخدم الطمس الحقيقي).',
    en: 'Covers the old text visually with white paper; underlying text remains searchable (use True Redaction for permanent removal).',
  },
  'strip-header-footer': {
    ar: 'القص والتغطية البيضاء يخفيان الترويسة بصرياً فقط؛ النص المخفي يبقى داخل الملف.',
    en: 'Both crop and whiteout hide headers visually only; underlying text stays in the file.',
  },
  'exam-builder': {
    ar: 'نسخة B تخلط ترتيب الصفحات (للاختبارات من صفحتين فأكثر) وتولّد خريطة لترتيب الصفحات.',
    en: 'Version B shuffles page order (2+ page exams) and outputs a page-order mapping.',
  },
  'grayscale-pdf': {
    ar: 'تتحول الصفحات إلى صور رمادية عالية الدقة للطباعة، لذا لن يكون النص قابلاً للتحديد.',
    en: 'Pages are rasterized for ink-saving printing, so text will no longer be selectable.',
  },
  'true-redaction': {
    ar: 'تُحرق مربعات الطمس في صور الصفحات المعالجة لحذف النص السري نهائياً.',
    en: 'Redacted pages are rasterized so sensitive text cannot be copied or recovered.',
  },
};

export function getFailureRecoveryActions(
  activeTool: ActiveWorkspaceTool,
  errorMessage: string,
): readonly ToolRecoveryAction[] {
  const lower = errorMessage.toLowerCase();
  const actions: ToolRecoveryAction[] = [];

  if (activeTool === 'repair-pdf') {
    actions.push(
      { targetTool: 'pdf-to-images', labelAr: 'تحويل الصفحات إلى صور كبديل', labelEn: 'Convert pages to images instead' },
      { targetTool: 'flatten', labelAr: 'تسطيح إلى PDF جديد', labelEn: 'Flatten to a new PDF' },
    );
    return actions;
  }

  if (
    TEXT_DEPENDENT_TOOLS.has(activeTool) ||
    lower.includes('no text') ||
    lower.includes('no highlights') ||
    lower.includes('no matching') ||
    lower.includes('scanned') ||
    lower.includes('ocr')
  ) {
    actions.push({
      targetTool: 'offline-ocr',
      labelAr: 'هذا الملف يبدو كصورة ممسوحة — اجعله قابلاً للبحث (OCR)',
      labelEn: 'This file looks like a scan — make it searchable with OCR first',
    });
  }

  if (lower.includes('encrypted') || lower.includes('password') || lower.includes('كلمة مرور')) {
    actions.push({
      targetTool: 'unlock',
      labelAr: 'فتح أداة إزالة كلمة المرور',
      labelEn: 'Open Unlock PDF',
    });
  }

  return actions;
}
