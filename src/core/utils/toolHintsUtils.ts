import type { ActiveWorkspaceTool } from '../types.unified';
import type { PreferredDigitStyle } from './preferencesStore';

const ARABIC_INDIC = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

/**
 * UI #5: Formats digits consistently across counters, step rails, percentages, and tour
 * steps according to the user's chosen digit style ('western' vs 'arabic-indic').
 */
export function formatDisplayDigits(
  value: string | number,
  digitStyle: PreferredDigitStyle,
): string {
  const str = String(value);
  if (digitStyle === 'arabic-indic') {
    return str.replace(/[0-9]/g, (d) => ARABIC_INDIC[Number(d)] ?? d);
  }
  return str.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export interface ToolCapabilityChip {
  readonly id: 'offline' | 'ocr-download' | 'arabic-font';
  readonly tone: 'safe' | 'info' | 'warn';
  readonly labelAr: string;
  readonly labelEn: string;
}

const OCR_TOOLS = new Set<ActiveWorkspaceTool>(['offline-ocr', 'photo-to-text']);
const ARABIC_TEXT_DRAW_TOOLS = new Set<ActiveWorkspaceTool>([
  'watermark-and-number',
  'quick-stamp',
  'mixed-numbering',
  'type-and-fill',
  'fix-typo',
  'academic-cover',
  'markdown-to-pdf',
  'office-to-pdf',
  'letter-templates',
  'receipts-binder',
  'share-safe-preset',
  'bayan-arabic-studio',
  'thesis-wizard',
]);

/**
 * UI #3: Capability facts shown next to the tool name before the user adds a file.
 */
export function getToolCapabilityFacts(toolId: ActiveWorkspaceTool, languagesIncluded = false): readonly ToolCapabilityChip[] {
  const chips: ToolCapabilityChip[] = [];
  if (OCR_TOOLS.has(toolId) && !languagesIncluded) {
    chips.push({
      id: 'ocr-download',
      tone: 'warn',
      labelAr: 'تنزيل حزمة اللغة حتى 20.9 MB مرة واحدة',
      labelEn: 'Downloads up to 20.9 MB once',
    });
  } else {
    chips.push({
      id: 'offline',
      tone: 'safe',
      labelAr: 'يعمل دون إنترنت 100%',
      labelEn: '100% Offline',
    });
  }
  if (ARABIC_TEXT_DRAW_TOOLS.has(toolId)) {
    chips.push({
      id: 'arabic-font',
      tone: 'info',
      labelAr: 'خط عربي مدمج (لا يغيّر خطوط ملفك)',
      labelEn: 'Built-in Arabic font (original fonts untouched)',
    });
  }
  return chips;
}

/**
 * UI #4: Concise Input -> Output flow badge for sidebar rows and tool headers.
 */
export function getToolIoFlowBadge(toolId: ActiveWorkspaceTool, isAr: boolean): string {
  const arrow = isAr ? ' ← ' : ' → ';
  if (toolId === 'extract-tables-csv') {
    return isAr ? `Excel${arrow}PDF` : `PDF${arrow}Excel`;
  }
  if (toolId === 'chapter-word-count') {
    return isAr ? `CSV${arrow}PDF` : `PDF${arrow}CSV`;
  }
  if (toolId === 'images-to-pdf' || toolId === 'id-card-merge' || toolId === 'passport-photo-sheet' || toolId === 'camera-scanner' || toolId === 'rescue-phone-photo' || toolId === 'receipts-binder') {
    return isAr ? `PDF${arrow}صور` : `Photo${arrow}PDF`;
  }
  if (toolId === 'office-to-pdf') {
    return isAr ? `PDF${arrow}Office` : `Office${arrow}PDF`;
  }
  if (toolId === 'markdown-to-pdf') {
    return isAr ? `PDF${arrow}MD` : `MD${arrow}PDF`;
  }
  if (toolId === 'pdf-to-images' || toolId === 'export-svg-png' || toolId === 'extract-vector-region' || toolId === 'export-spreads' || toolId === 'extract-images') {
    return isAr ? `صور/SVG${arrow}PDF` : `PDF${arrow}IMG/SVG`;
  }
  if (toolId === 'arabic-text-fixer' || toolId === 'highlights-to-notes' || toolId === 'arabic-tech-glossary') {
    return isAr ? `نص${arrow}PDF` : `PDF${arrow}TXT/MD`;
  }
  if (toolId === 'photo-to-text') {
    return isAr ? `نص${arrow}صورة` : `Photo${arrow}TXT`;
  }
  if (toolId === 'pdf-to-word') {
    return isAr ? `Word${arrow}PDF` : `PDF${arrow}Word`;
  }
  if (toolId === 'pdf-to-powerpoint') {
    return isAr ? `PowerPoint${arrow}PDF` : `PDF${arrow}PowerPoint`;
  }
  if (toolId === 'verify-signature' || toolId === 'check-redaction') {
    return isAr ? `تقرير${arrow}PDF` : `PDF${arrow}Report`;
  }
  if (toolId === 'multi-pdf-search') {
    return isAr ? `نتائج بحث${arrow}PDF` : `PDFs${arrow}Matches`;
  }
  if (toolId === 'print-preflight' || toolId === 'lms-submission-check' || toolId === 'visual-diff' || toolId === 'drawing-measure' || toolId === 'extract-palette') {
    return isAr ? `تقرير${arrow}PDF` : `PDF${arrow}Audit`;
  }
  return 'PDF → PDF';
}

/**
 * Friendliness #5: Honest pre-run duration estimate for heavy raster/OCR jobs.
 */
export function estimateHeavyJobDuration(
  toolId: ActiveWorkspaceTool,
  pageCount: number,
  digitStyle: PreferredDigitStyle,
  isAr: boolean,
): string | null {
  if (pageCount <= 0) return null;
  if (toolId === 'offline-ocr') {
    const secs = Math.max(8, pageCount * 8);
    const mins = Math.max(1, Math.round(secs / 60));
    const pStr = formatDisplayDigits(pageCount, digitStyle);
    if (secs < 60) {
      const sStr = formatDisplayDigits(secs, digitStyle);
      return isAr
        ? `الوقت المتوقع للتعرّف الضوئي: نحو ${sStr} ثانية لـ ${pStr} صفحة (≈ ٨ ثوانٍ/صفحة).`
        : `Estimated OCR time: about ${sStr}s for ${pStr} page(s) (~8s/page).`;
    }
    const mStr = formatDisplayDigits(mins, digitStyle);
    return isAr
      ? `الوقت المتوقع للتعرّف الضوئي: نحو ${mStr} دقيقة لـ ${pStr} صفحة (≈ ٨ ثوانٍ/صفحة).`
      : `Estimated OCR time: about ${mStr} minute(s) for ${pStr} page(s) (~8s/page).`;
  }
  if ((toolId === 'visual-diff' || toolId === 'true-redaction' || toolId === 'grayscale-pdf') && pageCount >= 20) {
    const secs = Math.round(pageCount * 1.2);
    const sStr = formatDisplayDigits(secs, digitStyle);
    const pStr = formatDisplayDigits(pageCount, digitStyle);
    return isAr
      ? `عملية رسومية ثقيلة: نحو ${sStr} ثانية لمعالجة ${pStr} صفحة محلياً.`
      : `Heavy visual job: roughly ${sStr}s to process ${pStr} pages locally.`;
  }
  return null;
}

/**
 * Friendliness #6: Proactive pre-run warning on phones/constrained devices before memory runs out.
 */
export function evaluateDeviceMemoryWarning(input: {
  readonly totalBytes: number;
  readonly totalPages: number;
  readonly isMobileOrConstrained: boolean;
  readonly digitStyle: PreferredDigitStyle;
  readonly isAr: boolean;
}): string | null {
  if (!input.isMobileOrConstrained) return null;
  const mb = input.totalBytes / (1024 * 1024);
  if (mb < 25 && input.totalPages < 80) return null;
  const mbStr = formatDisplayDigits(mb.toFixed(1), input.digitStyle);
  const pgStr = formatDisplayDigits(input.totalPages, input.digitStyle);
  return input.isAr
    ? `تنبيه لذاكرة الهاتف: الملف كبير (${mbStr} MB · ${pgStr} صفحة). لتفادي امتلاء الذاكرة، جرّب معالجة نطاق صفحات أصغر أو استخدام جهاز كمبيوتر.`
    : `Phone memory heads-up: this PDF is large (${mbStr} MB · ${pgStr} pages). To avoid running out of memory on mobile, try a smaller page range or a desktop computer.`;
}
