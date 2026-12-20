import type { PdfInspectionReport } from '../types';
import type { ActiveWorkspaceTool } from '../types.unified';
import { formatBytes } from '../state/workspaceDefaults';

/* ============================================================================
 * #2: Nested Drawer Directory for Command Palette Search + Auto-Expand
 * ============================================================================ */

export interface IndexedNestedDrawer {
  readonly drawerId: string;
  readonly parentTool: ActiveWorkspaceTool;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly keywords: string;
  readonly categoryEn: string;
  readonly categoryAr: string;
}

export const NESTED_DRAWER_DIRECTORY: readonly IndexedNestedDrawer[] = [
  { drawerId: 'drawer-safe-form-renewal', parentTool: 'fill-acroform', labelEn: 'Renew a Form Safely (Copy Unchanged Fields)', labelAr: 'تجديد نموذج بأمان (نسخ الحقول المطابقة فقط)', keywords: 'renew form compare edition signature consent تجديد نموذج حقول توقيع', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-wallet-copy', parentTool: 'qr-stamper', labelEn: 'Make a Phone Wallet Copy (Ticket Card)', labelAr: 'إنشاء نسخة بطاقة هاتف للتذكرة (Wallet Copy)', keywords: 'wallet ticket boarding pass qr quiet zone بطاقة تذكرة هاتف', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-receipt-dates', parentTool: 'receipts-binder', labelEn: 'Sort Receipt Dates & Flag Ambiguous Dates', labelAr: 'فرز تواريخ الإيصالات وكشف التواريخ الملتبسة', keywords: 'receipt date ambiguous dmy mdy sort إيصال تاريخ ملتبس فرز', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-find-signed-copy', parentTool: 'find-duplicate-pages', labelEn: 'Find the Signed Copy Among Drafts', labelAr: 'العثور على النسخة الموقّعة بين المسودات', keywords: 'signed copy drafts ink diff compare نسخة موقعة مسودات حبر', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-solution-replay', parentTool: 'past-paper-selftest', labelEn: 'Replay a Solution Step-by-Step', labelAr: 'إعادة عرض خطوات الحل سطراً بسطر', keywords: 'solution replay divider steps missed خطوات حل فاصل مراجعة', categoryEn: 'Study', categoryAr: 'الدراسة' },
  { drawerId: 'drawer-formula-index', parentTool: 'cheat-sheet-builder', labelEn: 'Build a Formula Index (With Equation Crops)', labelAr: 'بناء فهرس القوانين (مع قص المعادلة الأصلية)', keywords: 'formula index equation variables units crop فهرس قوانين معادلات وحدات', categoryEn: 'Study', categoryAr: 'الدراسة' },
  { drawerId: 'drawer-refresh-lecture-notes', parentTool: 'highlights-to-notes', labelEn: 'Refresh Lecture Notes Against Revised Deck', labelAr: 'تحديث ملاحظات المحاضرة مع الشرائح المعدّلة', keywords: 'refresh lecture notes revised slides transfer تحديث ملاحظات شرائح محاضرة', categoryEn: 'Study', categoryAr: 'الدراسة' },
  { drawerId: 'drawer-viva-brief', parentTool: 'source-linked-citations', labelEn: 'Build a Viva Brief (Examiner + Candidate Copies)', labelAr: 'إعداد ملف المناقشة الشفهية (نسخة ممتحن وطالب)', keywords: 'viva brief thesis examiner candidate defense مناقشة شفهية رسالة ممتحن', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-reader-permissions', parentTool: 'course-pack-builder', labelEn: 'Trace Course Reader Permissions & Expiry', labelAr: 'تتبع أذونات القراءة وتواريخ الانتهاء', keywords: 'course reader permission expiry licence copyright أذونات قراءة ترخيص انتهاء', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-reconcile-scripts', parentTool: 'anonymous-marking', labelEn: 'Reconcile Returned Scripts Before Marking', labelAr: 'مطابقة الأوراق المستلمة قبل التصحيح', keywords: 'reconcile scripts missing duplicate unexpected codes مطابقة أوراق مفقود مكرر', categoryEn: 'Teaching', categoryAr: 'التدريس' },
  { drawerId: 'drawer-misleading-questions', parentTool: 'omr-bubble-reader', labelEn: 'Review Misleading Questions & Marking Change', labelAr: 'مراجعة الأسئلة المضللة ومعاينة قبول إجابة ثانية', keywords: 'misleading distractor second answer rescore correction مشتت مضلل إجابة ثانية تعديل', categoryEn: 'Teaching', categoryAr: 'التدريس' },
  { drawerId: 'drawer-moderation-sample', parentTool: 'moderate-rubric-grading', labelEn: 'Draw Blind Moderation Sample (Grade Bands)', labelAr: 'سحب عينة معايرة مجهولة عبر فئات الدرجات', keywords: 'moderate sample blind boundary seed bands عينة معايرة حدود التقدير', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-lab-report-audit', parentTool: 'tap-to-grade', labelEn: 'Audit a Lab Report (Units, Uncertainty, Calibration)', labelAr: 'تدقيق تقرير المختبر (الوحدات واللايقين والمعايرة)', keywords: 'lab report audit units uncertainty calibration تقرير مختبر وحدات معايرة', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-revised-submissions', parentTool: 'private-feedback-return', labelEn: 'Track Revised Submissions (Addressed / Unresolved)', labelAr: 'متابعة التسليمات المعدّلة (تمت المعالجة / لم يُحل)', keywords: 'revised submission feedback addressed unresolved تسليمات معدلة ملاحظات', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-assessment-load', parentTool: 'grade-report-pdf', labelEn: 'Check Cohort Assessment Load & Deadline Clusters', labelAr: 'فحص عبء التقييم وتكدّس المواعيد للدفعة', keywords: 'assessment load deadlines cohort cluster modules عبء التقييم مواعيد الدفعة', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-missing-glyphs', parentTool: 'font-inspector', labelEn: 'Map Missing Glyphs (/ToUnicode vs Printed)', labelAr: 'خريطة الحروف المفقودة (/ToUnicode مقابل الطباعة)', keywords: 'missing glyph tounicode tofu font map حروف مفقودة خط طباعة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-white-overprint', parentTool: 'rich-black-overprint', labelEn: 'Inspect White Overprint & Plate Context', labelAr: 'فحص العناصر البيضاء بالطباعة الفوقية وسياق الألواح', keywords: 'white overprint plate proof knockout أبيض طباعة فوقية ألواح', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-dieline-audit', parentTool: 'bleed-coverage-check', labelEn: 'Audit Dieline Cutting Paths (Closed & Continuous)', labelAr: 'تدقيق مسارات القص Dieline (الإغلاق والاستمرارية)', keywords: 'dieline cut contour open endpoints duplicate segments مسار قص دايلاين', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-finishing-clearance', parentTool: 'bleed-crop-marks', labelEn: 'Measure Finishing Clearance (Foil, Emboss, Trim)', labelAr: 'قياس خلوص التشطيبات (الفويل والبارز والقص)', keywords: 'finishing clearance foil emboss trim tolerance خلوص فويل بارز سماحية', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-barcode-geometry', parentTool: 'low-res-map', labelEn: 'Check Barcode Geometry at Final Scale', labelAr: 'فحص هندسة الباركود عند المقاس النهائي', keywords: 'barcode ean13 qr x-dimension quiet zone scale باركود هندسة منطقة هادئة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-transparency-edges', parentTool: 'transparency-report', labelEn: 'Compare Transparency Edges (Black/White/Checker)', labelAr: 'مقارنة حواف الشفافية (أسود/أبيض/شطرنجي)', keywords: 'transparency halo alpha smask checkerboard شفافية هالات حواف', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-tile-seams', parentTool: 'grid-guides-overlay', labelEn: 'Check Wide-Display Tile Seams & Shift Joins', labelAr: 'فحص فواصل ألواح العرض العريض وإزاحة الفاصل', keywords: 'tile seams banner wide display overlap shift فواصل ألواح بانر تداخل', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-paper-tint', parentTool: 'cmyk-soft-proof', labelEn: 'Simulate Paper Tint (Warm vs Bright Stock)', labelAr: 'محاكاة لون الورق (دافئ مقابل ناصع)', keywords: 'paper tint warm bright cream coated swatch لون الورق عاجي كريمي', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-jacket-spread', parentTool: 'export-spreads', labelEn: 'Plan a Book Jacket Spread & Spine Overlay', labelAr: 'تخطيط غلاف الكتاب الكامل Jacket Spread والكعب', keywords: 'book jacket spread spine hinge flap caliper غلاف كتاب كعب مفصل', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-repeated-artwork', parentTool: 'print-handoff-package', labelEn: 'Audit Repeated Artwork & Contact Sheet', labelAr: 'تدقيق الأعمال المكررة وورقة المعاينة', keywords: 'repeated artwork scale rotation contact sheet أعمال مكررة ورقة معاينة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-vdp-reconcile', parentTool: 'step-and-repeat', labelEn: 'Reconcile Variable Data Mailing List (VDP)', labelAr: 'مطابقة البيانات المتغيرة وقائمة المراسلة (VDP)', keywords: 'variable data vdp mailing list overset duplicate بيانات متغيرة مراسلة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-braille-overlay', parentTool: 'plate-separations', labelEn: 'Prepare a Braille Overlay (Trim & Fold Check)', labelAr: 'فحص طبقة برايل البارزة (تقاطع القص والطي)', keywords: 'braille overlay raised dot fold trim برايل نقاط بارزة طي قص', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-alt-languages', parentTool: 'translated-layout-check', labelEn: 'Preview Alternate Languages & Clipped Captions', labelAr: 'معاينة اللغات البديلة وكشف قص التسميات', keywords: 'alternate language sync image anchor caption clipped لغة بديلة تسمية مقصوصة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-press-corrections', parentTool: 'client-proof-sheet', labelEn: 'Collect Press Corrections (Numbered Pins PDF)', labelAr: 'جمع تصحيحات المطبعة بدبابيس مرقّمة', keywords: 'press corrections pins cropped evidence printer تصحيحات مطبعة دبابيس أدلة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-physical-signoff', parentTool: 'print-handoff-package', labelEn: 'Record Physical Print Sign-Off Folder', labelAr: 'توثيق الاعتماد الورقي الفعلي في مجلد منفصل', keywords: 'physical sign off paper reference sample photo اعتماد ورقي عينة مطبوعة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  // Phase 5 (v5.7.0) — 18 High-Value Role-Based Tools
  { drawerId: 'drawer-pdf-safety-check', parentTool: 'share-safe-preset', labelEn: 'Is This PDF Safe to Open? (Traffic-Light Audit)', labelAr: 'هل هذا الـ PDF آمن للفتح؟ (فحص الروابط والأكواد)', keywords: 'safe open phishing spoofed links scripts whatsapp email آمن فتح روابط مضللة', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-multi-pdf-arabic-search', parentTool: 'share-safe-preset', labelEn: 'Arabic-Aware Search Across Multiple PDFs', labelAr: 'بحث عربي ذكي داخل عدة ملفات PDF دفعة واحدة', keywords: 'search multiple pdfs arabic diacritics folder بحث متعدد ملفات عربي تشكيل', categoryEn: 'Everyday', categoryAr: 'أدوات يومية' },
  { drawerId: 'drawer-exam-timetable-ics', parentTool: 'lms-submission-check', labelEn: 'Exam Timetable to Phone Calendar (.ics)', labelAr: 'تحويل جدول الاختبارات إلى تقويم الهاتف (.ics)', keywords: 'exam timetable calendar ics reminder alarm جدول اختبارات تقويم تذكير', categoryEn: 'Study', categoryAr: 'الدراسة' },
  { drawerId: 'drawer-rubric-checklist', parentTool: 'lms-submission-check', labelEn: 'Teacher Rubric to Pre-Submission Checklist', labelAr: 'تحويل معايير التقييم Rubric إلى قائمة تحقق', keywords: 'rubric checklist criteria submission receipt معايير تقييم قائمة تحقق', categoryEn: 'Study', categoryAr: 'الدراسة' },
  { drawerId: 'drawer-arabic-handwriting-sheets', parentTool: 'practice-paper', labelEn: 'Arabic Handwriting Tracing Sheets (4 Forms · Naskh/Ruq’ah)', labelAr: 'أوراق تدريب الخط العربي بأشكال الحرف الأربعة (النسخ/الرقعة)', keywords: 'handwriting tracing naskh ruqah arabic letters خط عربي نسخ رقعة تنقيط حروف', categoryEn: 'Teaching', categoryAr: 'التدريس' },
  { drawerId: 'drawer-arabic-readability', parentTool: 'practice-paper', labelEn: 'Arabic Passage Reading-Level Meter', labelAr: 'قياس مستوى مقروئية نص عربي للصف الدراسي', keywords: 'readability arabic level grade sentence word مقروئية مستوى نص صعوبة صف', categoryEn: 'Teaching', categoryAr: 'التدريس' },
  { drawerId: 'drawer-double-blind-manuscript', parentTool: 'omr-bubble-reader', labelEn: 'Prepare Manuscript for Double-Blind Review', labelAr: 'تجهيز ورقة بحثية للتحكيم المزدوج المجهول', keywords: 'double blind manuscript peer review self citation anonymize تحكيم مجهول بحث علمي', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-omr-item-analysis', parentTool: 'omr-bubble-reader', labelEn: 'Post-OMR Psychometric Item Analysis (p, D & Distractors)', labelAr: 'تحليل بنود الاختبار بعد التصحيح الآلي OMR (الصعوبة والتمييز)', keywords: 'omr item analysis difficulty discrimination distractor psychometric تحليل بنود صعوبة تمييز', categoryEn: 'University', categoryAr: 'الجامعة' },
  { drawerId: 'drawer-arabic-punctuation-lint', parentTool: 'typography-audit', labelEn: 'Arabic Punctuation, Mixed Digits & Brackets Linter', labelAr: 'مدقّق الترقيم العربي وتوحيد الأرقام والتطويل والأقواس', keywords: 'arabic punctuation comma digits tatweel brackets lint ترقيم عربي فاصلة أرقام تطويل أقواس', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-spot-colour-merge', parentTool: 'typography-audit', labelEn: 'Spot Colour Inventory & Duplicate Merger (PANTONE C ↔ CV)', labelAr: 'جرد الألوان الخاصة (Spot/Pantone) ودمج التكرارات', keywords: 'spot colour pantone duplicate merge separation cv ألوان خاصة بانتون دمج', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-dieline-safe-zone', parentTool: 'typography-audit', labelEn: 'Dieline / CutContour Safe-Zone Proximity Check', labelAr: 'فحص هامش الأمان حول مسار القص (Dieline / CutContour)', keywords: 'dieline cutcontour safe zone proximity packaging label مسار قص هامش أمان ملصق', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-qr-barcode-print-check', parentTool: 'typography-audit', labelEn: 'QR & Barcode Printability Check (Module & Contrast)', labelAr: 'فحص قابلية مسح QR والباركود عند المقاس المطبوع', keywords: 'qr barcode print check quiet zone module contrast باركود مسح طباعة تباين', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-colour-blind-preview', parentTool: 'client-proof-sheet', labelEn: 'Colour-Blind Simulation Preview (Protanopia / Deuteranopia / Tritanopia)', labelAr: 'معاينة عمى الألوان (Protanopia / Deuteranopia / Tritanopia)', keywords: 'color blind protanopia deuteranopia tritanopia accessibility عمى ألوان محاكاة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-client-mockup-export', parentTool: 'client-proof-sheet', labelEn: 'Client Approval Mockup Exporter (Desk / Book / Poster / Phone)', labelAr: 'تصدير نموذج عرض للعميل (مكتب / كتاب / ملصق / هاتف)', keywords: 'mockup client approval desk book poster phone موك أب عرض عميل', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-social-media-presets', parentTool: 'client-proof-sheet', labelEn: 'Social Media Export Presets (Instagram Carousel / Story / LinkedIn)', labelAr: 'قوالب تصدير منصات التواصل (Instagram / Story / LinkedIn)', keywords: 'social media instagram carousel story linkedin 1080x1350 انستغرام ستوري لينكدإن', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-brochure-fold-check', parentTool: 'client-proof-sheet', labelEn: 'Brochure Fold Check (Tri-Fold & Z-Fold Panel Widths)', labelAr: 'فحص طي المطويات (Tri-Fold و Z-Fold وعرض اللسان)', keywords: 'brochure trifold zfold flap fold order مطوية طي ثلاثي', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-colour-page-quote', parentTool: 'client-proof-sheet', labelEn: 'True Colour vs. Grayscale Page Counter for Print Quotes', labelAr: 'عدّاد الصفحات الملونة مقابل الرمادية لتسعيرة المطبعة', keywords: 'colour page counter grayscale print quote cost صفحات ملونة تسعيرة مطبعة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
  { drawerId: 'drawer-spine-cover-template', parentTool: 'client-proof-sheet', labelEn: 'Book Spine Width & Cover Template Generator', labelAr: 'حاسبة عرض كعب الكتاب وتوليد قالب الغلاف الكامل', keywords: 'spine width book cover template thesis bleed كعب كتاب غلاف رسالة', categoryEn: 'Print & Design', categoryAr: 'التصميم والطباعة' },
];

export function openIndexedDrawerById(drawerId: string): boolean {
  if (typeof document === 'undefined') return false;
  const target = document.querySelector<HTMLDetailsElement>(`details[data-drawer-id="${drawerId}"]`);
  if (target === null) return false;
  // Also open any enclosing SecondaryToolsGroup <details>
  let parent: HTMLElement | null = target.parentElement;
  while (parent !== null) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  target.open = true;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

/* ============================================================================
 * #3: 3-Step Visual Progress Rail (1. Add File -> 2. Adjust -> 3. Save)
 * ============================================================================ */

export interface WorkspaceProgressStepState {
  readonly currentStep: 1 | 2 | 3;
  readonly steps: readonly { readonly num: 1 | 2 | 3; readonly labelEn: string; readonly labelAr: string; readonly state: 'done' | 'active' | 'pending' }[];
}

export function computeWorkspaceProgressStep(input: {
  readonly isGenerator: boolean;
  readonly hasRequiredFiles: boolean;
  readonly canRun: boolean;
  readonly hasResult: boolean;
}): WorkspaceProgressStepState {
  const step1Done = input.isGenerator || input.hasRequiredFiles;
  const currentStep: 1 | 2 | 3 = input.hasResult ? 3 : step1Done ? 2 : 1;
  return {
    currentStep,
    steps: [
      {
        num: 1,
        labelEn: input.isGenerator ? 'Enter details' : 'Add file',
        labelAr: input.isGenerator ? 'أدخل البيانات' : 'أضف الملف',
        state: step1Done ? 'done' : 'active',
      },
      {
        num: 2,
        labelEn: 'Adjust & run',
        labelAr: 'اضبط ونفّذ',
        state: input.hasResult ? 'done' : step1Done ? 'active' : 'pending',
      },
      {
        num: 3,
        labelEn: 'Save result',
        labelAr: 'احفظ النتيجة',
        state: input.hasResult ? 'active' : 'pending',
      },
    ],
  };
}

/* ============================================================================
 * #6: Zero-Jargon Plain-Language Replacement in Simple Mode
 * ============================================================================ */

const PLAIN_LANGUAGE_EN: readonly (readonly [RegExp, string])[] = [
  [/\bRasterize(?:d|s|ing)?\b/gi, 'Convert to flat image'],
  [/\bAcroForm(?:s)?\b/gi, 'Fillable PDF form'],
  [/\bXMP\s+Metadata\b/gi, 'Hidden file details'],
  [/\bOCG\s+Layers\b/gi, 'Document layers'],
  [/\bDPI\b/g, 'Print sharpness (DPI)'],
  [/\bOverprint\b/gi, 'Ink overprint'],
  [/\bFlatten(?:ed|ing)?\b/gi, 'Lock into fixed pages'],
];

const PLAIN_LANGUAGE_AR: readonly (readonly [RegExp, string])[] = [
  [/AcroForm/gi, 'نموذج قابل للتعبئة'],
  [/XMP/gi, 'البيانات المخفية'],
  [/OCG/gi, 'طبقات المستند'],
  [/\bDPI\b/g, 'دقة الطباعة'],
  [/Overprint/gi, 'تراكب الحبر'],
];

export function applyPlainLanguageText(raw: string, enabled: boolean, isAr: boolean): string {
  if (!enabled || raw.length === 0) return raw;
  let out = raw;
  const rules = isAr ? PLAIN_LANGUAGE_AR : PLAIN_LANGUAGE_EN;
  for (const [rx, repl] of rules) {
    out = out.replace(rx, repl);
  }
  return out;
}

/* ============================================================================
 * #8: Concrete 1-Line "What Will Happen" Summary Above Run Button
 * ============================================================================ */

export interface ConcreteJobSummaryInput {
  readonly activeTool: ActiveWorkspaceTool;
  readonly toolLabel: string;
  readonly docCount: number;
  readonly totalPages: number;
  readonly totalBytes: number;
  readonly targetSizeMb?: number;
  readonly splitKind?: string;
  readonly splitRangeExpr?: string;
  readonly splitInterval?: number;
  readonly isAr: boolean;
}

export function buildConcreteJobSummary(input: ConcreteJobSummaryInput): string {
  const { activeTool, toolLabel, docCount, totalPages, totalBytes, isAr } = input;
  if (docCount === 0) {
    return isAr
      ? `${toolLabel} — أضف ملفاً أولاً لبدء المعالجة المحلية على جهازك.`
      : `${toolLabel} — add a file first to process locally on your device.`;
  }
  const sizeTxt = formatBytes(totalBytes);
  if (activeTool === 'merge') {
    return isAr
      ? `سيتم دمج ${String(docCount)} ملفات (${String(totalPages)} صفحة · ${sizeTxt}) في ملف PDF واحد مرتّب مع حفظ الفهارس.`
      : `Merging ${String(docCount)} PDF(s) (${String(totalPages)} pages · ${sizeTxt}) → 1 ordered PDF · Bookmarks preserved.`;
  }
  if (activeTool === 'compress-target-size') {
    const cap = input.targetSizeMb ?? 2;
    return isAr
      ? `سيتم ضغط الملف (${sizeTxt}) للوصول إلى ≤ ${String(cap)} ميجابايت مع إزالة البيانات المخفية تلقائياً.`
      : `Compressing ${sizeTxt} → Target ≤ ${String(cap)} MB · Metadata stripped · Original stays untouched.`;
  }
  if (activeTool === 'split') {
    const detail =
      input.splitKind === 'every-n'
        ? (isAr ? `كل ${String(input.splitInterval ?? 1)} صفحة` : `every ${String(input.splitInterval ?? 1)} page(s)`)
        : (input.splitRangeExpr?.trim() || (isAr ? 'النطاق المحدد' : 'selected range'));
    return isAr
      ? `سيتم تقسيم ${String(totalPages)} صفحة (${detail}) إلى ملفات منفصلة دون تعديل الأصل.`
      : `Splitting ${String(totalPages)} page(s) (${detail}) → separate output file(s) · Original untouched.`;
  }
  return isAr
    ? `${toolLabel}: معالجة ${String(docCount)} ملف (${String(totalPages)} صفحة · ${sizeTxt}) محلياً بالكامل.`
    : `${toolLabel}: processing ${String(docCount)} file(s) (${String(totalPages)} pages · ${sizeTxt}) 100% locally.`;
}

/* ============================================================================
 * #10: Smart File-Type Drop Assistant
 * ============================================================================ */

export interface SmartDropSuggestion {
  readonly kind: 'images-on-pdf-tool' | 'multi-pdf-on-single-tool' | 'office-file-dropped';
  readonly messageEn: string;
  readonly messageAr: string;
  readonly actions: readonly { readonly tool: ActiveWorkspaceTool; readonly labelEn: string; readonly labelAr: string }[];
}

const IMAGE_ACCEPTING_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set([
  'images-to-pdf',
  'photo-to-text',
  'rescue-phone-photo',
  'passport-photo-sheet',
  'portfolio-builder',
  'receipts-binder',
  'id-card-merge',
]);

const MULTI_PDF_PRIMARY_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set([
  'merge',
  'browser-batch',
  'course-pack-builder',
  'application-packet',
  'visual-diff',
  'collate-duplex',
  'replace-page',
  'translated-layout-check',
  'anonymous-marking',
  'private-feedback-return',
  'report-card-merge',
  'find-duplicate-pages',
]);

export function detectSmartDropSuggestion(
  activeTool: ActiveWorkspaceTool,
  droppedFiles: readonly { readonly name: string; readonly type: string }[],
): SmartDropSuggestion | null {
  if (droppedFiles.length === 0) return null;
  const imgCount = droppedFiles.filter(
    (f) => f.type.startsWith('image/') || /\.(?:jpe?g|png|webp)$/i.test(f.name),
  ).length;
  const officeCount = droppedFiles.filter((f) => /\.(?:docx|pptx|xlsx)$/i.test(f.name)).length;
  const pdfCount = droppedFiles.filter(
    (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name),
  ).length;

  if (officeCount > 0 && activeTool !== 'office-to-pdf') {
    return {
      kind: 'office-file-dropped',
      messageEn: `${String(officeCount)} Office file(s) detected — open in Office → PDF Converter?`,
      messageAr: `تم اكتشاف ${String(officeCount)} ملف أوفيس — هل تريد فتحه في محوّل Office إلى PDF؟`,
      actions: [{ tool: 'office-to-pdf', labelEn: 'Open Office → PDF', labelAr: 'فتح محوّل Office → PDF' }],
    };
  }
  if (imgCount > 0 && pdfCount === 0 && !IMAGE_ACCEPTING_TOOLS.has(activeTool)) {
    return {
      kind: 'images-on-pdf-tool',
      messageEn: `${String(imgCount)} photo(s) detected — convert them to a PDF or extract text?`,
      messageAr: `تم اكتشاف ${String(imgCount)} صورة — هل تريد تحويلها إلى PDF أو استخراج النص منها؟`,
      actions: [
        { tool: 'images-to-pdf', labelEn: 'Images → PDF', labelAr: 'تحويل الصور إلى PDF' },
        { tool: 'photo-to-text', labelEn: 'Photo → Text (OCR)', labelAr: 'قراءة النص من الصورة' },
      ],
    };
  }
  if (pdfCount >= 2 && !MULTI_PDF_PRIMARY_TOOLS.has(activeTool)) {
    return {
      kind: 'multi-pdf-on-single-tool',
      messageEn: `${String(pdfCount)} PDFs dropped — switch to Merge or Visual Diff?`,
      messageAr: `تم إسقاط ${String(pdfCount)} ملفات PDF — هل تريد الانتقال إلى الدمج أو المقارنة البصرية؟`,
      actions: [
        { tool: 'merge', labelEn: 'Switch to Merge', labelAr: 'الانتقال إلى الدمج' },
        { tool: 'visual-diff', labelEn: 'Compare (Visual Diff)', labelAr: 'مقارنة النسختين' },
      ],
    };
  }
  return null;
}

/* ============================================================================
 * #11: One-Click Multi-Step Errand Recipes
 * ============================================================================ */

export interface ErrandRecipeSpec {
  readonly id: 'portal-upload-ready' | 'clean-sign-phone-scan' | 'print-ready-study-pack' | 'private-share-cleanroom';
  readonly titleEn: string;
  readonly titleAr: string;
  readonly summaryEn: string;
  readonly summaryAr: string;
  readonly steps: readonly { readonly tool: ActiveWorkspaceTool; readonly labelEn: string; readonly labelAr: string }[];
}

export const ERRAND_RECIPES: readonly ErrandRecipeSpec[] = [
  {
    id: 'portal-upload-ready',
    titleEn: 'Portal Upload Ready',
    titleAr: 'تجهيز ملف لبوابة رسمية',
    summaryEn: 'Merge → Uniform A4 → Shrink < 2 MB → Strip metadata',
    summaryAr: 'دمج ← توحيد A4 ← ضغط تحت 2 ميجا ← مسح البيانات المخفية',
    steps: [
      { tool: 'merge', labelEn: '1. Merge', labelAr: '١. دمج' },
      { tool: 'normalize-pages', labelEn: '2. Uniform A4', labelAr: '٢. توحيد A4' },
      { tool: 'compress-target-size', labelEn: '3. Shrink < 2 MB', labelAr: '٣. ضغط تحت 2 ميجا' },
      { tool: 'share-safe-preset', labelEn: '4. Clean Copy', labelAr: '٤. نسخة نظيفة' },
    ],
  },
  {
    id: 'clean-sign-phone-scan',
    titleEn: 'Clean & Sign Phone Scan',
    titleAr: 'تنظيف وتوقيع صورة مستند',
    summaryEn: 'Perspective Rescue → Sign & Date → Flatten',
    summaryAr: 'تعديل المنظور ← توقيع وتاريخ ← تثبيت الصفحات',
    steps: [
      { tool: 'rescue-phone-photo', labelEn: '1. Rescue Photo', labelAr: '١. تصحيح الصورة' },
      { tool: 'sign-handwritten', labelEn: '2. Sign & Date', labelAr: '٢. توقيع وتاريخ' },
      { tool: 'flatten', labelEn: '3. Lock Copy', labelAr: '٣. تثبيت النسخة' },
    ],
  },
  {
    id: 'print-ready-study-pack',
    titleEn: 'Print-Ready Study Pack',
    titleAr: 'حزمة مذاكرة جاهزة للطباعة',
    summaryEn: 'Invert Dark Slides → 4-Up Handout → Grayscale Ink Saver',
    summaryAr: 'عكس الشرائح الداكنة ← 4 شرائح/صفحة ← أبيض وأسود',
    steps: [
      { tool: 'invert-dark-slides', labelEn: '1. Lighten Slides', labelAr: '١. تفتيح الشرائح' },
      { tool: 'nup-handout', labelEn: '2. 4-Up Handout', labelAr: '٢. تجميع 4/صفحة' },
      { tool: 'grayscale-pdf', labelEn: '3. Save Ink', labelAr: '٣. توفير الحبر' },
    ],
  },
  {
    id: 'private-share-cleanroom',
    titleEn: 'Private Share Cleanroom',
    titleAr: 'تنظيف وحماية قبل المشاركة',
    summaryEn: 'Redact Sensitive Info → Wipe Metadata & Attachments → Protect',
    summaryAr: 'طمس البيانات الحساسة ← مسح البيانات والمرفقات ← حماية',
    steps: [
      { tool: 'true-redaction', labelEn: '1. Redact', labelAr: '١. طمس دائم' },
      { tool: 'share-safe-preset', labelEn: '2. Scrub Metadata', labelAr: '٢. مسح البيانات' },
      { tool: 'encrypt', labelEn: '3. Password Lock', labelAr: '٣. قفل بكلمة مرور' },
    ],
  },
];

/* ============================================================================
 * #12: Actionable 2-Part Error Rescue Card
 * ============================================================================ */

export interface ErrorRescueCard {
  readonly causeEn: string;
  readonly causeAr: string;
  readonly fixTool: ActiveWorkspaceTool | null;
  readonly fixLabelEn: string;
  readonly fixLabelAr: string;
}

export function buildErrorRescueCard(errorMessage: string): ErrorRescueCard {
  const low = errorMessage.toLowerCase();
  if (low.includes('password') || low.includes('encrypt') || low.includes('locked') || errorMessage.includes('كلمة المرور') || errorMessage.includes('محمي')) {
    return {
      causeEn: 'This PDF is password-locked, so it cannot be modified until unlocked.',
      causeAr: 'هذا الملف محمي بكلمة مرور ولا يمكن تعديله قبل فك القفل.',
      fixTool: 'unlock',
      fixLabelEn: 'Unlock PDF First',
      fixLabelAr: 'فك قفل الملف أولاً',
    };
  }
  if (low.includes('no text') || low.includes('scanned') || low.includes('image-only') || errorMessage.includes('طبقة نص') || errorMessage.includes('مصوّر')) {
    return {
      causeEn: 'This document appears to be scanned images without a searchable text layer.',
      causeAr: 'يبدو أن هذا المستند ممسوح ضوئياً كصور بدون طبقة نص قابلة للبحث.',
      fixTool: 'offline-ocr',
      fixLabelEn: 'Run Offline OCR First',
      fixLabelAr: 'تشغيل OCR محلي أولاً',
    };
  }
  if (low.includes('target') || low.includes('too large') || low.includes('size') || errorMessage.includes('الحجم') || errorMessage.includes('الحد المطلوب')) {
    return {
      causeEn: 'The PDF is still larger than your target size limit after compression.',
      causeAr: 'لا يزال حجم الملف أكبر من الحد المطلوب حتى بعد أقصى ضغط.',
      fixTool: 'split-by-size',
      fixLabelEn: 'Split Into Parts Under Limit',
      fixLabelAr: 'تقسيم تلقائي لأجزاء تحت الحد',
    };
  }
  if (low.includes('font') || low.includes('arabic') || errorMessage.includes('خط عربي')) {
    return {
      causeEn: 'An Arabic TrueType/OpenType font is needed for crisp vector Arabic output.',
      causeAr: 'يلزم خط عربي (TTF/OTF) لإنتاج نص عربي واضح وقابل للبحث.',
      fixTool: 'bayan-arabic-studio',
      fixLabelEn: 'Open Arabic Repair Studio',
      fixLabelAr: 'فتح استوديو إصلاح العربية',
    };
  }
  return {
    causeEn: errorMessage,
    causeAr: errorMessage,
    fixTool: null,
    fixLabelEn: '',
    fixLabelAr: '',
  };
}

/* ============================================================================
 * #18: Instant 3-Chip File Health Readout Right After Upload
 * ============================================================================ */

export interface FileHealthChip {
  readonly id: 'text' | 'geometry' | 'security';
  readonly tone: 'ok' | 'warn';
  readonly labelEn: string;
  readonly labelAr: string;
}

export function buildFileHealthChips(report: PdfInspectionReport): readonly FileHealthChip[] {
  const hasText = report.estimatedHasTextLayer !== false;
  const mixed = report.firstPageGeometryMm?.mixedSizes === true;

  return [
    {
      id: 'text',
      tone: hasText ? 'ok' : 'warn',
      labelEn: hasText ? 'Selectable text' : 'Scanned image',
      labelAr: hasText ? 'نص قابل للبحث' : 'صورة ممسوحة',
    },
    {
      id: 'geometry',
      tone: mixed ? 'warn' : 'ok',
      labelEn: mixed ? 'Mixed page sizes' : 'Uniform pages',
      labelAr: mixed ? 'مقاسات مختلطة' : 'مقاسات موحّدة',
    },
    {
      id: 'security',
      tone: report.isEncrypted ? 'warn' : 'ok',
      labelEn: report.isEncrypted ? 'Locked' : report.hasFormFields ? 'Fillable form' : 'Unlocked',
      labelAr: report.isEncrypted ? 'محمي بقفل' : report.hasFormFields ? 'نموذج قابل للتعبئة' : 'غير مقفل',
    },
  ];
}

/* ============================================================================
 * #21: "Original Stays Safe" Reassurance + Compact Before/After Outcome Pill
 * ============================================================================ */

const RISKY_FEELING_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set<ActiveWorkspaceTool>([
  'split',
  'split-by-size',
  'split-by-bookmarks',
  'organize',
  'true-redaction',
  'compress',
  'compress-target-size',
  'flatten',
  'grayscale-pdf',
  'auto-crop',
  'metadata',
  'share-safe-preset',
  'unlock',
  'encrypt',
]);

export function shouldShowOriginalSafeNote(tool: ActiveWorkspaceTool): boolean {
  return RISKY_FEELING_TOOLS.has(tool);
}

export function buildCompactOutcomePill(input: {
  readonly originalBytes?: number;
  readonly resultBytes: number;
  readonly isAr: boolean;
}): string | null {
  if (input.originalBytes === undefined || input.originalBytes <= 0) return null;
  const deltaPct = Math.round(((input.resultBytes - input.originalBytes) / input.originalBytes) * 100);
  const sign = deltaPct > 0 ? '+' : '';
  return `${formatBytes(input.originalBytes)} → ${formatBytes(input.resultBytes)} (${sign}${String(deltaPct)}%)`;
}
