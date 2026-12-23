import type { PdfInspectionReport } from '../types';
import type { ActiveWorkspaceTool } from '../types.unified';

/** Something about a file worth knowing before running a tool, with the button that fixes it. */
export interface FileIssue {
  readonly id: 'damaged' | 'locked' | 'scanned';
  readonly tone: 'danger' | 'warn' | 'info';
  readonly textAr: string;
  readonly textEn: string;
  readonly fix: { readonly tool: ActiveWorkspaceTool; readonly labelAr: string; readonly labelEn: string };
}

const OCR_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set(['offline-ocr', 'photo-to-text', 'fix-scan']);

/** The most serious problem only: a damaged file is not also called "scanned". */
export function findFileIssue(report: PdfInspectionReport, activeTool: ActiveWorkspaceTool): FileIssue | null {
  if (report.isEncrypted) {
    return {
      id: 'locked',
      tone: 'warn',
      textAr: 'الملف مقفل بكلمة مرور.',
      textEn: 'This file is locked with a password.',
      fix: { tool: 'unlock', labelAr: 'فتح القفل', labelEn: 'Unlock' },
    };
  }
  if (report.isCorrupted || report.pageCount === 0) {
    return {
      id: 'damaged',
      tone: 'danger',
      textAr: 'الملف تالف أو لم يكتمل تنزيله، ولا تظهر صفحاته.',
      textEn: 'This file is damaged or was not fully downloaded. Its pages can’t be read.',
      fix: { tool: 'repair-pdf', labelAr: 'إصلاح الملف', labelEn: 'Repair' },
    };
  }
  if (report.estimatedHasTextLayer === false && !OCR_TOOLS.has(activeTool)) {
    return {
      id: 'scanned',
      tone: 'info',
      textAr: 'صفحات مصوّرة: لا يمكن البحث في نصها أو نسخه.',
      textEn: 'Scanned pages: the text can’t be searched or copied.',
      fix: { tool: 'offline-ocr', labelAr: 'قراءة النص (OCR)', labelEn: 'Read the text (OCR)' },
    };
  }
  return null;
}
