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
    ar: 'يحذف الكلمة القديمة من الملف نفسه ثم يكتب الجديدة. للأسرار استخدم أداة الطمس، فهي تفحص الملف بعد الحذف.',
    en: 'Deletes the old word from the file itself, then writes the new one. For secrets use the redaction tool, which checks the file afterwards.',
  },
  'strip-header-footer': {
    ar: 'يحذف نص الترويسة والتذييل من الملف نفسه. للأسرار استخدم أداة الطمس، فهي تفحص الملف بعد الحذف.',
    en: 'Deletes the header and footer text from the file itself. For secrets use the redaction tool, which checks the file afterwards.',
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
    ar: 'يُحذف ما تحت المربعات من الملف نهائياً، ثم تُفحص كل صفحة. الصفحات الممسوحة ضوئياً تتحول إلى صور.',
    en: 'What is under the boxes is deleted from the file for good, and each page is checked. Scanned pages become pictures.',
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
