import type { ActiveWorkspaceTool } from '../types.unified';
import { normalizeLocalizedDigits } from './csvUtils';
import { isUniversityLabModeActive } from './preferencesStore';

/* ============================================================================
 * Roadmap #32 (UI): Anchor the Selection Count (Persistent + Filter-Aware)
 * ============================================================================ */

export interface SelectionCountSummary {
  readonly totalPages: number;
  readonly visiblePages: number;
  readonly selectedTotal: number;
  readonly selectedVisible: number;
  readonly hiddenSelected: number;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function computeFilteredSelectionSummary(
  totalPages: number,
  visibleIndices0: readonly number[],
  selectedIndices0: ReadonlySet<number>,
): SelectionCountSummary {
  const visibleSet = new Set(visibleIndices0);
  let selectedVisible = 0;
  for (const idx of selectedIndices0) {
    if (visibleSet.has(idx)) selectedVisible += 1;
  }
  const hiddenSelected = Math.max(0, selectedIndices0.size - selectedVisible);
  const filtered = visibleIndices0.length < totalPages;
  const labelEn = filtered
    ? `${String(selectedVisible)} selected of ${String(visibleIndices0.length)} shown (${String(totalPages)} total${hiddenSelected > 0 ? `, ${String(hiddenSelected)} hidden selected` : ''})`
    : `${String(selectedIndices0.size)} selected / ${String(totalPages)} pages`;
  const labelAr = filtered
    ? `محدد ${String(selectedVisible)} من ${String(visibleIndices0.length)} معروضة (${String(totalPages)} إجمالي${hiddenSelected > 0 ? ` · ${String(hiddenSelected)} مخفية محددة` : ''})`
    : `محدد ${String(selectedIndices0.size)} من ${String(totalPages)} صفحة`;

  return {
    totalPages,
    visiblePages: visibleIndices0.length,
    selectedTotal: selectedIndices0.size,
    selectedVisible,
    hiddenSelected,
    labelEn,
    labelAr,
  };
}

/* ============================================================================
 * Roadmap #33 (UI): Expose Override Sources (Inherited / Suggested / Manual)
 * ============================================================================ */

export type SettingOverrideSource = 'inherited' | 'suggested' | 'manual';

export interface SettingOverrideBadge {
  readonly source: SettingOverrideSource;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly canResetSingle: boolean;
}

export function classifySettingOverrideSource<T>(
  currentValue: T,
  defaultValue: T,
  suggestedValue?: T,
): SettingOverrideBadge {
  if (Object.is(currentValue, defaultValue)) {
    return { source: 'inherited', labelEn: 'Inherited', labelAr: 'افتراضي', canResetSingle: false };
  }
  if (suggestedValue !== undefined && Object.is(currentValue, suggestedValue)) {
    return { source: 'suggested', labelEn: 'Suggested', labelAr: 'مقترح', canResetSingle: true };
  }
  return { source: 'manual', labelEn: 'Manual', labelAr: 'معدّل يدوياً', canResetSingle: true };
}

/* ============================================================================
 * Roadmap #34 (UI): Paired Dimension Fields with Ratio Lock & Dependent Preview
 * ============================================================================ */

export interface PairedDimensionPreview {
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly ratioLocked: boolean;
  readonly dependentChanged: 'width' | 'height' | 'none';
}

export function previewPairedDimensions(
  currentWidth: number,
  currentHeight: number,
  editedAxis: 'width' | 'height',
  proposedValue: number,
  ratioLocked: boolean,
): PairedDimensionPreview {
  const safeW = Math.max(1, currentWidth);
  const safeH = Math.max(1, currentHeight);
  const ratio = safeW / safeH;
  const val = Math.max(1, Number(proposedValue.toFixed(2)));

  if (!ratioLocked) {
    const nextW = editedAxis === 'width' ? val : safeW;
    const nextH = editedAxis === 'height' ? val : safeH;
    return {
      width: nextW,
      height: nextH,
      aspectRatio: Number((nextW / nextH).toFixed(4)),
      ratioLocked: false,
      dependentChanged: 'none',
    };
  }

  if (editedAxis === 'width') {
    const depH = Math.max(1, Number((val / ratio).toFixed(2)));
    return { width: val, height: depH, aspectRatio: Number(ratio.toFixed(4)), ratioLocked: true, dependentChanged: 'height' };
  }
  const depW = Math.max(1, Number((val * ratio).toFixed(2)));
  return { width: depW, height: val, aspectRatio: Number(ratio.toFixed(4)), ratioLocked: true, dependentChanged: 'width' };
}

/* ============================================================================
 * Roadmap #35 (UI): Separate Estimates from Measurements (Measured / Entered / Estimated)
 * ============================================================================ */

export type NumericProvenanceKind = 'Measured' | 'Entered' | 'Estimated';

export interface ProvenanceTaggedMetric {
  readonly kind: NumericProvenanceKind;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly valueText: string;
  readonly sourceDetailEn: string;
  readonly sourceDetailAr: string;
}

export function tagNumericProvenance(
  kind: NumericProvenanceKind,
  valueText: string,
  sourceDetailEn: string,
  sourceDetailAr: string,
): ProvenanceTaggedMetric {
  const labelAr = kind === 'Measured' ? 'مقاس فعلياً' : kind === 'Entered' ? 'مُدخل يدوياً' : 'تقديري';
  return { kind, labelEn: kind, labelAr, valueText, sourceDetailEn, sourceDetailAr };
}

/* ============================================================================
 * Roadmap #37 (UX): Start From a Portal Constraint (Rejection -> Sequence)
 * ============================================================================ */

export type PortalRejectionConstraint =
  | 'file-size-limit'
  | 'page-dimensions-a4'
  | 'password-or-signed'
  | 'missing-text-layer'
  | 'too-many-files';

export interface ConstraintWorkflowStep {
  readonly tool: ActiveWorkspaceTool;
  readonly stepEn: string;
  readonly stepAr: string;
}

export interface ConstraintResolutionPlan {
  readonly constraint: PortalRejectionConstraint;
  readonly targetCapMb?: number;
  readonly steps: readonly ConstraintWorkflowStep[];
  readonly verifyAgainstLimit: (actualSizeBytes: number, allPagesA4: boolean, hasTextLayer: boolean) => {
    readonly passed: boolean;
    readonly verdictEn: string;
    readonly verdictAr: string;
  };
}

export function proposeWorkflowFromConstraint(
  constraint: PortalRejectionConstraint,
  targetCapMb = 2,
): ConstraintResolutionPlan {
  if (constraint === 'file-size-limit') {
    const capBytes = Math.max(100_000, Math.round(targetCapMb * 1_000_000));
    return {
      constraint,
      targetCapMb,
      steps: [
        { tool: 'compress-target-size', stepEn: `1. Compress under ${String(targetCapMb)} MB (with metadata strip)`, stepAr: `١. ضغط الملف تحت ${String(targetCapMb)} ميجابايت مع إزالة البيانات الوصفية` },
        { tool: 'split-by-size', stepEn: `2. If still over ${String(targetCapMb)} MB, auto-split into parts under cap`, stepAr: `٢. إذا بقي أكبر من ${String(targetCapMb)} ميجابايت، تقسيمه تلقائياً إلى أجزاء تحت الحد` },
      ],
      verifyAgainstLimit: (actualSizeBytes) => {
        const passed = actualSizeBytes <= capBytes;
        return {
          passed,
          verdictEn: passed ? `Meets ${String(targetCapMb)} MB portal limit.` : `Exceeds ${String(targetCapMb)} MB limit by ${String(actualSizeBytes - capBytes)} bytes.`,
          verdictAr: passed ? `يطابق حد البوابة (${String(targetCapMb)} ميجابايت).` : `يتجاوز حد ${String(targetCapMb)} ميجابايت بـ ${String(actualSizeBytes - capBytes)} بايت.`,
        };
      },
    };
  }
  if (constraint === 'page-dimensions-a4') {
    return {
      constraint,
      steps: [
        { tool: 'normalize-pages', stepEn: '1. Normalize all pages to uniform A4', stepAr: '١. توحيد مقاسات جميع الصفحات إلى A4' },
        { tool: 'lms-submission-check', stepEn: '2. Verify A4 compliance before upload', stepAr: '٢. التحقق من مطابقة A4 قبل الرفع' },
      ],
      verifyAgainstLimit: (_bytes, allPagesA4) => ({
        passed: allPagesA4,
        verdictEn: allPagesA4 ? 'All pages match A4.' : 'Mixed or non-A4 page sizes remain.',
        verdictAr: allPagesA4 ? 'جميع الصفحات بمقاس A4.' : 'لا تزال توجد صفحات بمقاس مختلف عن A4.',
      }),
    };
  }
  if (constraint === 'password-or-signed') {
    return {
      constraint,
      steps: [
        { tool: 'unlock', stepEn: '1. Unlock password-protected PDF', stepAr: '١. فك حماية كلمة المرور للملف' },
        { tool: 'share-safe-preset', stepEn: '2. Export clean unlocked share copy', stepAr: '٢. تصدير نسخة نظيفة غير محمية للمشاركة' },
      ],
      verifyAgainstLimit: () => ({ passed: true, verdictEn: 'Unlocked & sanitized.', verdictAr: 'تم فك القفل والتنظيف.' }),
    };
  }
  if (constraint === 'missing-text-layer') {
    return {
      constraint,
      steps: [
        { tool: 'offline-ocr', stepEn: '1. Run Offline OCR to add a searchable text layer', stepAr: '١. تشغيل OCR دون اتصال لإضافة طبقة نص قابلة للبحث' },
      ],
      verifyAgainstLimit: (_b, _a4, hasTextLayer) => ({
        passed: hasTextLayer,
        verdictEn: hasTextLayer ? 'Searchable text layer present.' : 'Still image-only; run OCR.',
        verdictAr: hasTextLayer ? 'طبقة النص القابلة للبحث موجودة.' : 'لا يزال صوراً فقط؛ شغّل OCR.',
      }),
    };
  }
  return {
    constraint: 'too-many-files',
    steps: [
      { tool: 'merge', stepEn: '1. Merge all documents into one ordered PDF', stepAr: '١. دمج جميع المستندات في ملف PDF واحد مرتّب' },
      { tool: 'compress-target-size', stepEn: `2. Fit merged file under ${String(targetCapMb)} MB`, stepAr: `٢. ضبط الملف المدمج تحت ${String(targetCapMb)} ميجابايت` },
    ],
    verifyAgainstLimit: (actualSizeBytes) => {
      const capBytes = Math.round(targetCapMb * 1_000_000);
      const passed = actualSizeBytes <= capBytes;
      return {
        passed,
        verdictEn: passed ? 'Single merged PDF fits cap.' : 'Merged file exceeds cap — compress next.',
        verdictAr: passed ? 'ملف واحد مدمج يطابق الحد.' : 'الملف المدمج يتجاوز الحد — اضغطه الآن.',
      };
    },
  };
}

/* ============================================================================
 * Roadmap #38 (UX): Predict Lost Capabilities Before Rasterizing
 * ============================================================================ */

export interface CapabilityLossPrediction {
  readonly willRasterize: boolean;
  readonly searchablePagesAffected: number;
  readonly activeLinksAffected: number;
  readonly fillableFieldsAffected: number;
  readonly bulletsEn: readonly string[];
  readonly bulletsAr: readonly string[];
}

const RASTERIZING_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set<ActiveWorkspaceTool>([
  'grayscale-pdf',
  'flatten',
  'invert-dark-slides',
  'true-redaction',
  'auto-crop',
  'clean-notebook-scans',
  'cmyk-soft-proof',
]);

export function predictLostCapabilitiesBeforeRasterizing(
  tool: ActiveWorkspaceTool,
  docInfo: {
    readonly pageCount: number;
    readonly estimatedHasTextLayer?: boolean;
    readonly hasFormFields: boolean;
    readonly estimatedLinkCount?: number;
  },
): CapabilityLossPrediction | null {
  if (!RASTERIZING_TOOLS.has(tool)) return null;
  const searchablePagesAffected = docInfo.estimatedHasTextLayer === false ? 0 : docInfo.pageCount;
  const activeLinksAffected = docInfo.estimatedLinkCount ?? (docInfo.pageCount > 0 ? 1 : 0);
  const fillableFieldsAffected = docInfo.hasFormFields ? 1 : 0;

  const bulletsEn: string[] = [];
  const bulletsAr: string[] = [];
  if (searchablePagesAffected > 0) {
    bulletsEn.push(`${String(searchablePagesAffected)} searchable page(s) will become flattened images (text copy/search removed).`);
    bulletsAr.push(`ستتحول ${String(searchablePagesAffected)} صفحة نصية إلى صور مسطحة (يُفقد البحث والنسخ).`);
  }
  if (activeLinksAffected > 0) {
    bulletsEn.push('Clickable hyperlinks & annotations on rasterized pages will become non-interactive.');
    bulletsAr.push('الروابط القابلة للنقر والتعليقات على الصفحات المحوّلة ستصبح غير تفاعلية.');
  }
  if (fillableFieldsAffected > 0) {
    bulletsEn.push('Fillable AcroForm fields will be baked permanently into page pixels.');
    bulletsAr.push('حقول النماذج التفاعلية ستُدمج نهائياً كصورة غير قابلة للتعديل.');
  }
  if (bulletsEn.length === 0) return null;

  return {
    willRasterize: true,
    searchablePagesAffected,
    activeLinksAffected,
    fillableFieldsAffected,
    bulletsEn,
    bulletsAr,
  };
}

/* ============================================================================
 * Roadmap #39 (UX): Branch an Experiment (In-Memory Only — Discarded on Tab Close)
 * ============================================================================ */

export interface ExperimentBranchSnapshot {
  readonly branchId: string;
  readonly label: string;
  readonly tool: ActiveWorkspaceTool;
  readonly settingsSummary: string;
  readonly createdAtIso: string;
  readonly outputSizeBytes?: number;
  readonly outputPageCount?: number;
}

export function createExperimentBranch(
  label: string,
  tool: ActiveWorkspaceTool,
  settingsSummary: string,
  existingCount: number,
): ExperimentBranchSnapshot {
  return {
    branchId: `br-${String(Date.now())}-${String(existingCount + 1)}`,
    label: label.trim() || `Branch ${String.fromCharCode(65 + (existingCount % 26))}`,
    tool,
    settingsSummary,
    createdAtIso: new Date().toISOString(),
  };
}

/* ============================================================================
 * Roadmap #41 (UX): Settings-Only Job Ticket Handoff (Zero Document Content!)
 * ============================================================================ */

export interface SettingsOnlyJobTicket {
  readonly schemaVersion: 1;
  readonly tool: ActiveWorkspaceTool;
  readonly createdAtIso: string;
  readonly expectedFileCount: number;
  readonly expectedPageCounts: readonly number[];
  readonly settings: Readonly<Record<string, string | number | boolean>>;
}

export interface JobTicketVerificationResult {
  readonly matches: boolean;
  readonly mismatchesEn: readonly string[];
  readonly mismatchesAr: readonly string[];
}

export function serializeSettingsOnlyJobTicket(
  tool: ActiveWorkspaceTool,
  expectedPageCounts: readonly number[],
  settings: Readonly<Record<string, string | number | boolean>>,
): string {
  const ticket: SettingsOnlyJobTicket = {
    schemaVersion: 1,
    tool,
    createdAtIso: new Date().toISOString(),
    expectedFileCount: expectedPageCounts.length,
    expectedPageCounts: [...expectedPageCounts],
    settings,
  };
  return JSON.stringify(ticket, null, 2);
}

export function parseSettingsOnlyJobTicket(rawJson: string): SettingsOnlyJobTicket | null {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.schemaVersion !== 1 || typeof obj.tool !== 'string' || !Array.isArray(obj.expectedPageCounts)) {
      return null;
    }
    const counts = obj.expectedPageCounts.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0);
    const settings: Record<string, string | number | boolean> = {};
    if (typeof obj.settings === 'object' && obj.settings !== null) {
      for (const [k, v] of Object.entries(obj.settings as Record<string, unknown>)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') settings[k] = v;
      }
    }
    return {
      schemaVersion: 1,
      tool: obj.tool as ActiveWorkspaceTool,
      createdAtIso: typeof obj.createdAtIso === 'string' ? obj.createdAtIso : new Date().toISOString(),
      expectedFileCount: counts.length,
      expectedPageCounts: counts,
      settings,
    };
  } catch {
    return null;
  }
}

export function verifyJobTicketAgainstLoadedDocs(
  ticket: SettingsOnlyJobTicket,
  loadedPageCounts: readonly number[],
): JobTicketVerificationResult {
  const mismatchesEn: string[] = [];
  const mismatchesAr: string[] = [];
  if (loadedPageCounts.length !== ticket.expectedFileCount) {
    mismatchesEn.push(`Expected ${String(ticket.expectedFileCount)} file(s), but ${String(loadedPageCounts.length)} loaded.`);
    mismatchesAr.push(`المتوقع ${String(ticket.expectedFileCount)} ملف، لكن المحمّل حالياً ${String(loadedPageCounts.length)}.`);
  }
  const minLen = Math.min(ticket.expectedPageCounts.length, loadedPageCounts.length);
  for (let i = 0; i < minLen; i += 1) {
    const exp = ticket.expectedPageCounts[i] ?? 0;
    const act = loadedPageCounts[i] ?? 0;
    if (exp !== act) {
      mismatchesEn.push(`File #${String(i + 1)}: expected ${String(exp)} pages, found ${String(act)}.`);
      mismatchesAr.push(`الملف #${String(i + 1)}: المتوقع ${String(exp)} صفحة، والفعلي ${String(act)}.`);
    }
  }
  return { matches: mismatchesEn.length === 0, mismatchesEn, mismatchesAr };
}

/* ============================================================================
 * Roadmap #42 (Ease of Use): Accept Spoken Arabic & English Page Ranges
 * ============================================================================ */

export interface SpokenRangeResolution {
  readonly matched: boolean;
  readonly rangeExpression: string;
  readonly pages1: readonly number[];
  readonly isDestructiveRemoval: boolean;
  readonly confirmationPromptEn: string;
  readonly confirmationPromptAr: string;
}

const ARABIC_WORD_NUMBERS: Readonly<Record<string, number>> = {
  عشرة: 10, عشر: 10,
  تسعة: 9, تسع: 9,
  ثمانية: 8, ثمان: 8,
  سبعة: 7, سبع: 7,
  ستة: 6, ست: 6,
  خمسة: 5, خمس: 5,
  اربعة: 4, اربع: 4,
  ثلاثة: 3, ثلاث: 3,
  صفحتين: 2, اثنتين: 2, اثنين: 2, ثانية: 2,
  واحدة: 1, واحد: 1, اولى: 1,
  ten: 10, nine: 9, eight: 8, seven: 7, six: 6, five: 5, four: 4, three: 3, two: 2, one: 1,
};

function parseSpokenCount(raw: string): number | null {
  const norm = normalizeLocalizedDigits(raw.normalize('NFKC'))
    .replace(/[أإآ]/g, 'ا')
    .replace(/(?:^|\s)(?:اول|اخر|first|last)(?=$|\s)/gi, ' ')
    .trim()
    .toLowerCase();
  const numM = /(\d{1,3})/.exec(norm);
  if (numM !== null) return Number.parseInt(numM[1] ?? '0', 10);
  for (const [word, val] of Object.entries(ARABIC_WORD_NUMBERS)) {
    if (norm.includes(word)) return val;
  }
  return null;
}

export function parseSpokenPageRangePhrase(
  phrase: string,
  totalPages: number,
): SpokenRangeResolution | null {
  if (totalPages <= 0) return null;
  const clean = normalizeLocalizedDigits(phrase.normalize('NFKC'))
    .replace(/[أإآ]/g, 'ا')
    .trim()
    .toLowerCase();
  if (clean.length === 0) return null;

  const isDestructive = /(?:حذف|احذف|ازالة|امسح|remove|delete|drop|exclude)/.test(clean);

  if (/(?:^|\s)(?:اول|first)(?=$|\s)/.test(clean)) {
    const n = Math.min(totalPages, Math.max(1, parseSpokenCount(clean) ?? 1));
    const pages1 = Array.from({ length: n }, (_, i) => i + 1);
    const expr = n === 1 ? '1' : `1-${String(n)}`;
    return {
      matched: true,
      rangeExpression: expr,
      pages1,
      isDestructiveRemoval: isDestructive,
      confirmationPromptEn: isDestructive ? `Confirm removing pages ${expr} (${String(n)} page(s))?` : `Selected first ${String(n)} page(s): ${expr}`,
      confirmationPromptAr: isDestructive ? `هل تؤكد حذف الصفحات ${expr} (${String(n)} صفحات)؟` : `تم تحديد أول ${String(n)} صفحة: ${expr}`,
    };
  }

  if (/(?:^|\s)(?:اخر|last)(?=$|\s)/.test(clean)) {
    const n = Math.min(totalPages, Math.max(1, parseSpokenCount(clean) ?? 1));
    const start = Math.max(1, totalPages - n + 1);
    const pages1 = Array.from({ length: totalPages - start + 1 }, (_, i) => start + i);
    const expr = start === totalPages ? String(totalPages) : `${String(start)}-${String(totalPages)}`;
    return {
      matched: true,
      rangeExpression: expr,
      pages1,
      isDestructiveRemoval: isDestructive,
      confirmationPromptEn: isDestructive ? `Confirm removing last ${String(n)} page(s) (${expr})?` : `Selected last ${String(n)} page(s): ${expr}`,
      confirmationPromptAr: isDestructive ? `هل تؤكد حذف آخر ${String(n)} صفحة (${expr})؟` : `تم تحديد آخر ${String(n)} صفحة: ${expr}`,
    };
  }

  if (/(?:فردي|فردية|odd)/.test(clean)) {
    const pages1: number[] = [];
    for (let p = 1; p <= totalPages; p += 2) pages1.push(p);
    const expr = pages1.join(', ');
    return {
      matched: true,
      rangeExpression: expr,
      pages1,
      isDestructiveRemoval: isDestructive,
      confirmationPromptEn: isDestructive ? `Confirm removing ${String(pages1.length)} odd page(s)?` : `Selected ${String(pages1.length)} odd page(s).`,
      confirmationPromptAr: isDestructive ? `هل تؤكد حذف ${String(pages1.length)} صفحة فردية؟` : `تم تحديد ${String(pages1.length)} صفحة فردية.`,
    };
  }

  if (/(?:زوجي|زوجية|even)/.test(clean)) {
    const pages1: number[] = [];
    for (let p = 2; p <= totalPages; p += 2) pages1.push(p);
    const expr = pages1.join(', ');
    return {
      matched: true,
      rangeExpression: expr,
      pages1,
      isDestructiveRemoval: isDestructive,
      confirmationPromptEn: isDestructive ? `Confirm removing ${String(pages1.length)} even page(s)?` : `Selected ${String(pages1.length)} even page(s).`,
      confirmationPromptAr: isDestructive ? `هل تؤكد حذف ${String(pages1.length)} صفحة زوجية؟` : `تم تحديد ${String(pages1.length)} صفحة زوجية.`,
    };
  }

  return null;
}

/* ============================================================================
 * Roadmap #43 (Ease of Use): Explain Page Labels (Printed vs Physical Position)
 * ============================================================================ */

export interface ExplainedPageLabel {
  readonly physicalPage1: number;
  readonly printedLabel: string;
}

function toLowerRoman(num: number): string {
  const vals: readonly (readonly [number, string])[] = [
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let rem = Math.max(1, num);
  let out = '';
  for (const [v, sym] of vals) {
    while (rem >= v) {
      out += sym;
      rem -= v;
    }
  }
  return out;
}

export function buildExplainedPageLabels(
  totalPages: number,
  romanIntroPageCount: number,
): readonly ExplainedPageLabel[] {
  const romanCount = Math.max(0, Math.min(totalPages, Math.round(romanIntroPageCount)));
  const out: ExplainedPageLabel[] = [];
  for (let p = 1; p <= totalPages; p += 1) {
    out.push({
      physicalPage1: p,
      printedLabel: p <= romanCount ? toLowerRoman(p) : String(p - romanCount),
    });
  }
  return out;
}

export function resolvePhysicalPageByPrintedLabel(
  labels: readonly ExplainedPageLabel[],
  printedQuery: string,
): number | null {
  const q = normalizeLocalizedDigits(printedQuery.trim()).toLowerCase();
  if (q.length === 0) return null;
  const hit = labels.find((l) => l.printedLabel.toLowerCase() === q);
  return hit?.physicalPage1 ?? null;
}

/* ============================================================================
 * Roadmap #44 (Ease of Use): Detect Arabic <-> Latin Keyboard Layout Mismatch
 * ============================================================================ */

const EN_TO_AR_KEYMAP: Readonly<Record<string, string>> = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح', '[': 'ج', ']': 'د',
  a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م', ';': 'ك', "'": 'ط',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة', ',': 'و', '.': 'ز', '/': 'ظ',
};

const AR_TO_EN_KEYMAP: Readonly<Record<string, string>> = {
  ض: 'q', ص: 'w', ث: 'e', ق: 'r', ف: 't', غ: 'y', ع: 'u', ه: 'i', خ: 'o', ح: 'p', ج: '[', د: ']',
  ش: 'a', س: 's', ي: 'd', ب: 'f', ل: 'g', ا: 'h', أ: 'h', إ: 'h', ت: 'j', ن: 'k', م: 'l', ك: ';', ط: "'",
  ئ: 'z', ء: 'x', ؤ: 'c', ر: 'v', ى: 'n', ة: 'm', و: ',', ز: '.', ظ: '/',
};

export function remapKeyboardLayoutQuery(rawQuery: string): { readonly direction: 'en-to-ar' | 'ar-to-en' | 'none'; readonly remapped: string } {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 2) return { direction: 'none', remapped: '' };
  const hasArabic = /[\u0600-\u06FF]/.test(trimmed);
  const hasLatin = /[A-Za-z[\];',./]/.test(trimmed);

  if (hasLatin && !hasArabic) {
    const mapped = Array.from(trimmed.toLowerCase())
      .map((ch) => EN_TO_AR_KEYMAP[ch] ?? ch)
      .join('');
    return mapped !== trimmed.toLowerCase() ? { direction: 'en-to-ar', remapped: mapped } : { direction: 'none', remapped: '' };
  }
  if (hasArabic && !hasLatin) {
    const mapped = Array.from(trimmed)
      .map((ch) => AR_TO_EN_KEYMAP[ch] ?? ch)
      .join('');
    return mapped !== trimmed ? { direction: 'ar-to-en', remapped: mapped } : { direction: 'none', remapped: '' };
  }
  return { direction: 'none', remapped: '' };
}

/* ============================================================================
 * Roadmap #48 (Ease of Use): Per-Document Viewing / Swipe Direction Memory
 * ============================================================================ */

const VIEWING_DIR_KEY = 'pdfstation.viewer.direction.v1';
export type DocumentViewingDirection = 'rtl' | 'ltr';

export function loadDocumentViewingDirection(docKey: string, fallback: DocumentViewingDirection): DocumentViewingDirection {
  try {
    const raw = window.localStorage.getItem(VIEWING_DIR_KEY);
    if (raw === null) return fallback;
    const map = JSON.parse(raw) as Record<string, string>;
    const v = map[docKey];
    return v === 'rtl' || v === 'ltr' ? v : fallback;
  } catch {
    return fallback;
  }
}

export function saveDocumentViewingDirection(docKey: string, dir: DocumentViewingDirection): void {
  if (isUniversityLabModeActive()) return;
  try {
    const raw = window.localStorage.getItem(VIEWING_DIR_KEY);
    const map: Record<string, string> = raw !== null ? (JSON.parse(raw) as Record<string, string>) : {};
    map[docKey] = dir;
    window.localStorage.setItem(VIEWING_DIR_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/* ============================================================================
 * Roadmap #49 (Ease of Use): Local Offline Speech Voices Filter
 * ============================================================================ */

export interface OfflineVoiceInfo {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

export function filterInstalledOfflineVoices(
  voices: readonly OfflineVoiceInfo[],
  targetLangPrefix: 'ar' | 'en',
): {
  readonly available: boolean;
  readonly voices: readonly OfflineVoiceInfo[];
  readonly noticeEn: string;
  readonly noticeAr: string;
} {
  const localMatches = voices.filter(
    (v) => v.localService && v.lang.toLowerCase().startsWith(targetLangPrefix),
  );
  return {
    available: localMatches.length > 0,
    voices: localMatches,
    noticeEn:
      localMatches.length > 0
        ? `${String(localMatches.length)} installed offline ${targetLangPrefix.toUpperCase()} voice(s) ready.`
        : `No local offline ${targetLangPrefix.toUpperCase()} voice is installed on this device.`,
    noticeAr:
      localMatches.length > 0
        ? `تتوفر ${String(localMatches.length)} أصوات محلية دون اتصال (${targetLangPrefix.toUpperCase()}).`
        : `لا يوجد صوت محلي مثبّت دون اتصال للغة (${targetLangPrefix.toUpperCase()}) على هذا الجهاز.`,
  };
}

/* ============================================================================
 * Roadmap #50 & #52 (Ease of Use): Recover Bad Scan & Check Missing Reverse Sides
 * ============================================================================ */

export interface ScanPageHealthInput {
  readonly pageNumber1: number;
  readonly inkCoveragePercent: number;
}

export interface ScanBatchRecoveryReport {
  readonly almostEmptyPages1: readonly number[];
  readonly possibleMissingReverse: boolean;
  readonly suggestedInsertAfterPage1: number | null;
  readonly guidanceEn: string;
  readonly guidanceAr: string;
}

export function auditScannedBatchHealth(
  pages: readonly ScanPageHealthInput[],
  expectedDuplex: boolean,
  emptyThresholdPercent = 0.6,
): ScanBatchRecoveryReport {
  const almostEmptyPages1 = pages
    .filter((p) => p.inkCoveragePercent <= emptyThresholdPercent)
    .map((p) => p.pageNumber1);

  const isOddCount = pages.length > 1 && pages.length % 2 === 1;
  const possibleMissingReverse = expectedDuplex && isOddCount;
  const suggestedInsertAfterPage1 = possibleMissingReverse ? pages.length : null;

  let guidanceEn = 'All scanned pages look populated and balanced.';
  let guidanceAr = 'جميع الصفحات الممسوحة تبدو واضحة ومتوازنة.';

  if (almostEmptyPages1.length > 0 && possibleMissingReverse) {
    guidanceEn = `Page(s) ${almostEmptyPages1.join(', ')} look almost empty (check reverse side before discarding) and odd page count (${String(pages.length)}) suggests a missing duplex reverse side.`;
    guidanceAr = `الصفحة/الصفحات (${almostEmptyPages1.join('، ')}) تبدو شبه فارغة (تحقق من الوجه الخلفي قبل حذفها)، كما أن العدد الفردي (${String(pages.length)}) يشير لاحتمال نقص وجه خلفي.`;
  } else if (almostEmptyPages1.length > 0) {
    guidanceEn = `Page(s) ${almostEmptyPages1.join(', ')} look almost empty — inspect the reverse side before discarding.`;
    guidanceAr = `الصفحة/الصفحات (${almostEmptyPages1.join('، ')}) تبدو شبه فارغة — راجع الوجه الخلفي قبل الحذف.`;
  } else if (possibleMissingReverse) {
    guidanceEn = `Odd page count (${String(pages.length)}) in duplex scan — check for a missing reverse side and insert in place.`;
    guidanceAr = `عدد الصفحات فردي (${String(pages.length)}) في مسح على الوجهين — تحقق من وجود وجه خلفي مفقود وأدرجه في موضعه.`;
  }

  return {
    almostEmptyPages1,
    possibleMissingReverse,
    suggestedInsertAfterPage1,
    guidanceEn,
    guidanceAr,
  };
}

/* ============================================================================
 * Roadmap #51 (Ease of Use): Per-Page Reversible Auto-Crop State
 * ============================================================================ */

export function togglePerPageCropRestore(
  restoredPages1: readonly number[],
  pageNumber1: number,
): readonly number[] {
  return restoredPages1.includes(pageNumber1)
    ? restoredPages1.filter((p) => p !== pageNumber1)
    : [...restoredPages1, pageNumber1].sort((a, b) => a - b);
}

/* ============================================================================
 * Roadmap #53 (Ease of Use): Presentation Mode Privacy Masking
 * ============================================================================ */

export function maskFilenameForPresentationMode(
  fileName: string,
  index0: number,
  presentationMode: boolean,
  isAr: boolean,
): string {
  if (!presentationMode) return fileName;
  return isAr ? `مستند #${String(index0 + 1)}` : `Document #${String(index0 + 1)}`;
}

/* ============================================================================
 * Roadmap #55 (Ease of Use): Reopen & Verify Saved Export Copy
 * ============================================================================ */

export interface ExportVerificationResult {
  readonly sizeMatches: boolean;
  readonly pageCountMatches: boolean;
  readonly expectedBytes: number;
  readonly actualBytes: number;
  readonly expectedPages: number;
  readonly actualPages: number;
  readonly verifiedSafeToCleanOriginals: boolean;
  readonly summaryEn: string;
  readonly summaryAr: string;
}

export function compareReopenedExportCopy(
  expectedBytes: number,
  actualBytes: number,
  expectedPages: number,
  actualPages: number,
): ExportVerificationResult {
  const sizeMatches = Math.abs(expectedBytes - actualBytes) <= 1024;
  const pageCountMatches = expectedPages <= 0 || expectedPages === actualPages;
  const verifiedSafeToCleanOriginals = sizeMatches && pageCountMatches;

  return {
    sizeMatches,
    pageCountMatches,
    expectedBytes,
    actualBytes,
    expectedPages,
    actualPages,
    verifiedSafeToCleanOriginals,
    summaryEn: verifiedSafeToCleanOriginals
      ? `Verified saved copy (${String(actualPages)} page(s), ${String(actualBytes)} B) matches expected output — safe to archive or clean originals.`
      : `Mismatch detected: expected ${String(expectedPages)}p / ${String(expectedBytes)} B, reopened ${String(actualPages)}p / ${String(actualBytes)} B — keep your original file.`,
    summaryAr: verifiedSafeToCleanOriginals
      ? `تم التحقق من النسخة المحفوظة (${String(actualPages)} صفحة · ${String(actualBytes)} بايت) وهي مطابقة تماماً للمتوقع.`
      : `اختلاف في النسخة المحفوظة: المتوقع ${String(expectedPages)} صفحة / ${String(expectedBytes)} بايت، والمفتوح ${String(actualPages)} صفحة / ${String(actualBytes)} بايت — احتفظ بالأصل.`,
  };
}
