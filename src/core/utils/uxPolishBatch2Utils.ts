import type { PageReference } from '../types';
import type { ActiveWorkspaceTool } from '../types.unified';
import { isUniversityLabModeActive } from './preferencesStore';
import { getLocalIsoDate } from './securityUtils';

/* ============================================================================
 * #14: One-Tap Smart Output Naming Chips
 * ============================================================================ */

export type SmartNameChipKind = 'date' | 'signed' | 'small' | 'ar' | 'print';

export function applySmartNameChip(currentFileName: string, chip: SmartNameChipKind, todayIso = getLocalIsoDate()): string {
  const dotIdx = currentFileName.lastIndexOf('.');
  const hasExt = dotIdx > 0;
  const stem = hasExt ? currentFileName.slice(0, dotIdx) : currentFileName;
  const ext = hasExt ? currentFileName.slice(dotIdx) : '.pdf';

  const suffix =
    chip === 'date'
      ? `_${todayIso}`
      : chip === 'signed'
        ? '_Signed'
        : chip === 'small'
          ? '_Small'
          : chip === 'ar'
            ? '_AR'
            : '_Print';

  if (stem.endsWith(suffix)) return currentFileName;
  return `${stem}${suffix}${ext}`;
}

/* ============================================================================
 * #15: Contextual "Next Best Step" Chain Bar After Completion
 * ============================================================================ */

export interface NextBestStepSpec {
  readonly targetTool: ActiveWorkspaceTool;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function getNextBestStepChains(completedTool: string): readonly NextBestStepSpec[] {
  if (completedTool === 'merge' || completedTool === 'application-packet' || completedTool === 'course-pack-builder') {
    return [
      { targetTool: 'compress-target-size', labelEn: 'Shrink under 2 MB', labelAr: 'ضغط تحت 2 ميجابايت' },
      { targetTool: 'mixed-numbering', labelEn: 'Add Page Numbers', labelAr: 'إضافة أرقام الصفحات' },
    ];
  }
  if (completedTool === 'sign-handwritten' || completedTool === 'quick-stamp' || completedTool === 'fill-acroform') {
    return [
      { targetTool: 'flatten', labelEn: 'Flatten & Lock Copy', labelAr: 'تثبيت وقفل النسخة' },
      { targetTool: 'share-safe-preset', labelEn: 'Share Safe Copy', labelAr: 'نسخة آمنة للمشاركة' },
    ];
  }
  if (completedTool === 'camera-scanner' || completedTool === 'rescue-phone-photo' || completedTool === 'images-to-pdf') {
    return [
      { targetTool: 'offline-ocr', labelEn: 'Make Searchable (OCR)', labelAr: 'جعل النص قابلاً للبحث (OCR)' },
      { targetTool: 'compress-target-size', labelEn: 'Shrink for Upload', labelAr: 'تقليل الحجم للرفع' },
    ];
  }
  if (completedTool === 'compress' || completedTool === 'compress-target-size') {
    return [
      { targetTool: 'share-safe-preset', labelEn: 'Strip Hidden Metadata', labelAr: 'مسح البيانات المخفية' },
      { targetTool: 'encrypt', labelEn: 'Password Protect', labelAr: 'حماية بكلمة مرور' },
    ];
  }
  if (completedTool === 'split' || completedTool === 'organize') {
    return [
      { targetTool: 'compress-target-size', labelEn: 'Shrink under 2 MB', labelAr: 'ضغط تحت 2 ميجابايت' },
      { targetTool: 'sign-handwritten', labelEn: 'Sign Document', labelAr: 'توقيع المستند' },
    ];
  }
  return [
    { targetTool: 'compress-target-size', labelEn: 'Shrink for Portal', labelAr: 'ضغط للبوابة' },
    { targetTool: 'share-safe-preset', labelEn: 'Share Safe Copy', labelAr: 'نسخة آمنة للمشاركة' },
  ];
}

/* ============================================================================
 * #20: Bilingual Gregorian / Hijri Date & Numeral Formatter
 * ============================================================================ */

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

export function toArabicIndicDigits(raw: string): string {
  return raw.replace(/\d/g, (d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d);
}

export function formatBilingualDateChip(
  calendar: 'gregorian' | 'hijri',
  numerals: 'western' | 'arabic-indic',
  now: Date = new Date(),
): string {
  let formatted: string;
  if (calendar === 'hijri') {
    try {
      const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const y = parts.find((p) => p.type === 'year')?.value ?? '1448';
      const m = parts.find((p) => p.type === 'month')?.value ?? '01';
      const d = parts.find((p) => p.type === 'day')?.value ?? '01';
      formatted = `${d}/${m}/${y} هـ`;
    } catch {
      formatted = `${getLocalIsoDate(now)} هـ`;
    }
  } else {
    formatted = getLocalIsoDate(now);
  }
  return numerals === 'arabic-indic' ? toArabicIndicDigits(formatted) : formatted;
}

/* ============================================================================
 * #23: 3-Step Non-Blocking First-Visit Spotlight State (Lab Mode Safe)
 * ============================================================================ */

const SPOTLIGHT_KEY = 'pdfstation.spotlight.v55.dismissed';

export interface TourStep {
  readonly stepNumber: 1 | 2 | 3;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly bodyEn: string;
  readonly bodyAr: string;
}

/**
 * The first-visit tour follows what the person does: it asks for a file, then for Run, then points
 * at the result. The words fit the device, so phones hear nothing about dragging or keys.
 */
export function tourStep(now: { readonly needsFile: boolean; readonly hasFile: boolean; readonly hasResult: boolean; readonly touch: boolean }): TourStep {
  if (now.hasResult) {
    return {
      stepNumber: 3,
      titleEn: 'Your file is ready',
      titleAr: 'ملفك جاهز',
      bodyEn: 'Download saves it. Your own file has not changed.',
      bodyAr: 'اضغط «تنزيل الملف» لحفظه. ملفك الأصلي لم يتغير.',
    };
  }
  if (now.hasFile || !now.needsFile) {
    return {
      stepNumber: 2,
      titleEn: now.needsFile ? 'Now press the big button' : 'Fill this in, then press the big button',
      titleAr: now.needsFile ? 'الآن اضغط الزر الكبير' : 'املأ البيانات ثم اضغط الزر الكبير',
      bodyEn: 'The settings are already chosen for you. Change them only if you want to.',
      bodyAr: 'اخترنا لك الإعدادات مسبقاً. غيّرها فقط إذا أردت.',
    };
  }
  return {
    stepNumber: 1,
    titleEn: 'Start with a file',
    titleAr: 'ابدأ بملف',
    bodyEn: now.touch ? 'Tap the box above and choose a PDF from your phone. It stays on your phone.' : 'Drop a PDF anywhere on this page, or click the box above. It stays on your computer.',
    bodyAr: now.touch ? 'اضغط المربع في الأعلى واختر ملف PDF من هاتفك. يبقى الملف على هاتفك.' : 'اسحب ملف PDF إلى أي مكان في الصفحة أو اضغط المربع في الأعلى. يبقى الملف على جهازك.',
  };
}

export function loadSpotlightDismissed(): boolean {
  if (isUniversityLabModeActive()) return true;
  try {
    return window.localStorage.getItem(SPOTLIGHT_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveSpotlightDismissed(dismissed: boolean): void {
  if (isUniversityLabModeActive()) return;
  try {
    if (dismissed) window.localStorage.setItem(SPOTLIGHT_KEY, '1');
    else window.localStorage.removeItem(SPOTLIGHT_KEY);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/* ============================================================================
 * #24: One-Click Personal Workspace Profiles (Personal / Study / Print Shop)
 * ============================================================================ */

export type WorkspaceProfileId = 'personal' | 'study' | 'print-shop';

export interface WorkspaceProfileSpec {
  readonly id: WorkspaceProfileId;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly summaryEn: string;
  readonly summaryAr: string;
  readonly defaults: {
    readonly documentDirection: 'rtl' | 'ltr';
    readonly targetSizeMb: number;
    readonly bleedMm: number;
    readonly defaultVatRate: number;
    readonly defaultCurrency: 'OMR' | 'SAR' | 'AED' | 'USD';
    readonly nupSlidesPerPage: 2 | 4 | 6;
    readonly nupRtlOrder: boolean;
    readonly bookletRtlBinding: boolean;
  };
}

export const WORKSPACE_PROFILES: readonly WorkspaceProfileSpec[] = [
  {
    id: 'personal',
    labelEn: 'Personal & Errands',
    labelAr: 'شخصي ومعاملات',
    summaryEn: 'A4 · 2 MB portal cap · 5% VAT (OMR) · RTL defaults',
    summaryAr: 'A4 · حد 2 ميجا للبوابات · ضريبة 5% (OMR) · عربي RTL',
    defaults: { documentDirection: 'rtl', targetSizeMb: 2, bleedMm: 3, defaultVatRate: 5, defaultCurrency: 'OMR', nupSlidesPerPage: 4, nupRtlOrder: true, bookletRtlBinding: true },
  },
  {
    id: 'study',
    labelEn: 'Study & Research',
    labelAr: 'دراسة وبحث',
    summaryEn: '4-Up handouts with notes · 5 MB LMS cap · RTL slides',
    summaryAr: '4 شرائح/صفحة مع ملاحظات · حد 5 ميجا · ترتيب عربي',
    defaults: { documentDirection: 'rtl', targetSizeMb: 5, bleedMm: 3, defaultVatRate: 5, defaultCurrency: 'OMR', nupSlidesPerPage: 4, nupRtlOrder: true, bookletRtlBinding: true },
  },
  {
    id: 'print-shop',
    labelEn: 'Print Shop & Prepress',
    labelAr: 'مطبعة وتصميم',
    summaryEn: '3 mm bleed · 300 PPI checks · CMYK K-only & crop marks',
    summaryAr: 'تجاوز 3 مم · فحص 300 PPI · أسود صافي وعلامات قص',
    defaults: { documentDirection: 'ltr', targetSizeMb: 10, bleedMm: 3, defaultVatRate: 5, defaultCurrency: 'OMR', nupSlidesPerPage: 2, nupRtlOrder: false, bookletRtlBinding: false },
  },
];

const ACTIVE_PROFILE_KEY = 'pdfstation.workspace.profile.v1';

export function loadActiveWorkspaceProfile(): WorkspaceProfileId {
  try {
    const raw = window.localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (raw === 'personal' || raw === 'study' || raw === 'print-shop') return raw;
    return 'personal';
  } catch {
    return 'personal';
  }
}

export function saveActiveWorkspaceProfile(id: WorkspaceProfileId): void {
  if (isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

/* ============================================================================
 * #25: One-Tap Visual Range Chips
 * ============================================================================ */

export type VisualRangePresetKind = 'first' | 'last' | 'odd' | 'even' | 'invert';

export function buildVisualRangePreset(
  preset: VisualRangePresetKind,
  totalPages: number,
  currentSelectedIndices0: ReadonlySet<number>,
): { readonly rangeExpr: string; readonly indices0: readonly number[] } {
  if (totalPages <= 0) return { rangeExpr: '', indices0: [] };
  if (preset === 'first') return { rangeExpr: '1', indices0: [0] };
  if (preset === 'last') return { rangeExpr: String(totalPages), indices0: [totalPages - 1] };

  const indices0: number[] = [];
  if (preset === 'odd') {
    for (let i = 0; i < totalPages; i += 2) indices0.push(i);
  } else if (preset === 'even') {
    for (let i = 1; i < totalPages; i += 2) indices0.push(i);
  } else {
    for (let i = 0; i < totalPages; i += 1) {
      if (!currentSelectedIndices0.has(i)) indices0.push(i);
    }
  }
  return {
    rangeExpr: indices0.map((i) => String(i + 1)).join(', '),
    indices0,
  };
}

/* ============================================================================
 * #26: "Before You Print" Sheet & Ink Savings Readout
 * ============================================================================ */

export interface BeforeYouPrintSummary {
  readonly physicalSheetsDuplex: number;
  readonly physicalSheetsSimplex: number;
  readonly paperSavingsPercent: number;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function computeBeforeYouPrintSummary(input: {
  readonly totalPages: number;
  readonly pagesPerSide: number; // 1 for grayscale/normal, 2 for booklet, 2/4/6 for n-up
  readonly monochromeOnly: boolean;
}): BeforeYouPrintSummary {
  const pages = Math.max(1, Math.round(input.totalPages));
  const perSide = Math.max(1, Math.round(input.pagesPerSide));
  const simplex = Math.ceil(pages / perSide);
  const duplex = Math.ceil(simplex / 2);
  const savings = Math.max(0, Math.round((1 - duplex / pages) * 100));
  const inkEn = input.monochromeOnly ? ' · Black ink only (0% CMY)' : '';
  const inkAr = input.monochromeOnly ? ' · حبر أسود فقط (توفير الألوان)' : '';

  return {
    physicalSheetsDuplex: duplex,
    physicalSheetsSimplex: simplex,
    paperSavingsPercent: savings,
    labelEn: `Uses ${String(duplex)} physical sheet(s) duplex (${String(simplex)} single-sided) · Saves ${String(savings)}% paper${inkEn}`,
    labelAr: `يستهلك ${String(duplex)} ورقة مطبوعة على الوجهين (${String(simplex)} وجه واحد) · يوفر ${String(savings)}% من الورق${inkAr}`,
  };
}

/* ============================================================================
 * #27: Auto-Detect Sideways & Upside-Down Pages on Upload
 * ============================================================================ */

export interface SidewaysPageDetection {
  readonly sidewaysIndices0: readonly number[];
  readonly count: number;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function detectSidewaysPages(pages: readonly PageReference[]): SidewaysPageDetection {
  const sidewaysIndices0: number[] = [];
  pages.forEach((p, idx) => {
    if (p.rotation === 90 || p.rotation === 180 || p.rotation === 270) {
      sidewaysIndices0.push(idx);
    }
  });
  return {
    sidewaysIndices0,
    count: sidewaysIndices0.length,
    labelEn: `${String(sidewaysIndices0.length)} sideways/upside-down page(s) detected`,
    labelAr: `تم رصد ${String(sidewaysIndices0.length)} صفحة مائلة أو مقلوبة`,
  };
}

/* ============================================================================
 * #28: 3×3 Tap-to-Place Grid + 2 mm Directional Nudge Math
 * ============================================================================ */

export interface TapPlaceZone {
  readonly id: string;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly xRatio: number;
  readonly yRatio: number;
}

export const TAP_PLACE_ZONES_3X3: readonly TapPlaceZone[] = [
  { id: 'tl', labelEn: 'Top Left', labelAr: 'أعلى يسار', xRatio: 0.16, yRatio: 0.12 },
  { id: 'tc', labelEn: 'Top Center', labelAr: 'أعلى وسط', xRatio: 0.5, yRatio: 0.12 },
  { id: 'tr', labelEn: 'Top Right', labelAr: 'أعلى يمين', xRatio: 0.84, yRatio: 0.12 },
  { id: 'ml', labelEn: 'Mid Left', labelAr: 'وسط يسار', xRatio: 0.16, yRatio: 0.5 },
  { id: 'mc', labelEn: 'Center', labelAr: 'منتصف', xRatio: 0.5, yRatio: 0.5 },
  { id: 'mr', labelEn: 'Mid Right', labelAr: 'وسط يمين', xRatio: 0.84, yRatio: 0.5 },
  { id: 'bl', labelEn: 'Bottom Left', labelAr: 'أسفل يسار', xRatio: 0.16, yRatio: 0.86 },
  { id: 'bc', labelEn: 'Bottom Center', labelAr: 'أسفل وسط', xRatio: 0.5, yRatio: 0.86 },
  { id: 'br', labelEn: 'Bottom Right', labelAr: 'أسفل يمين', xRatio: 0.84, yRatio: 0.86 },
];

export function nudgeRatioByMm(
  xRatio: number,
  yRatio: number,
  dxMm: number,
  dyMm: number,
  pageWidthMm = 210,
  pageHeightMm = 297,
): { readonly xRatio: number; readonly yRatio: number } {
  const nx = Math.min(0.95, Math.max(0.05, Number((xRatio + dxMm / Math.max(50, pageWidthMm)).toFixed(3))));
  const ny = Math.min(0.95, Math.max(0.05, Number((yRatio + dyMm / Math.max(50, pageHeightMm)).toFixed(3))));
  return { xRatio: nx, yRatio: ny };
}

/* ============================================================================
 * #29: Plain-Language Security Presets in Protect PDF
 * ============================================================================ */

export interface SecurityIntentPreset {
  readonly id: 'view-print-only' | 'password-to-open' | 'fill-sign-allowed';
  readonly titleEn: string;
  readonly titleAr: string;
  readonly descEn: string;
  readonly descAr: string;
  readonly permissions: {
    readonly allowPrinting: boolean;
    readonly allowCopying: boolean;
    readonly allowModifying: boolean;
    readonly allowAnnotations: boolean;
  };
}

export const SECURITY_INTENT_PRESETS: readonly SecurityIntentPreset[] = [
  {
    id: 'view-print-only',
    titleEn: 'View & Print Only',
    titleAr: 'عرض وطباعة فقط',
    descEn: 'Recipients can read and print, but copying text and editing are restricted.',
    descAr: 'يسمح بالقراءة والطباعة مع تقييد النسخ والتعديل.',
    permissions: { allowPrinting: true, allowCopying: false, allowModifying: false, allowAnnotations: false },
  },
  {
    id: 'password-to-open',
    titleEn: 'Strict Password Lock',
    titleAr: 'قفل كامل بكلمة مرور',
    descEn: 'Encrypts file with AES-256 and restricts printing, copying, and editing.',
    descAr: 'تشفير AES-256 كامل مع تقييد الطباعة والنسخ والتعديل.',
    permissions: { allowPrinting: false, allowCopying: false, allowModifying: false, allowAnnotations: false },
  },
  {
    id: 'fill-sign-allowed',
    titleEn: 'Fill & Sign Allowed (No Editing)',
    titleAr: 'يسمح بالتوقيع والتعبئة دون تعديل النص',
    descEn: 'Recipients can fill forms, add comments/signatures, and print cleanly.',
    descAr: 'يسمح بتعبئة النماذج وإضافة التعليقات والتوقيع والطباعة.',
    permissions: { allowPrinting: true, allowCopying: false, allowModifying: true, allowAnnotations: true },
  },
];
