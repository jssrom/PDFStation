import { isUniversityLabModeActive } from './preferencesStore';
import { parseRangeExpression } from '../engines/structural/pageRangeParser';
import type { ActiveWorkspaceTool } from '../types.unified';
import { normalizeLocalizedDigits } from './csvUtils';

/* ============================================================================
 * Suggestion 32: Unified Tool Card Status (Icon + Text outside color)
 * ============================================================================ */

export type ToolCardStatusKind = 'available' | 'selected' | 'needs-input' | 'running';

export interface ToolCardStatusBadge {
  readonly status: ToolCardStatusKind;
  readonly icon: string;
  readonly labelAr: string;
  readonly labelEn: string;
}

export function resolveToolCardStatus(
  isSelected: boolean,
  isRunning: boolean,
  needsInput: boolean,
): ToolCardStatusBadge {
  if (isSelected && isRunning) {
    return { status: 'running', icon: '⏳', labelAr: 'قيد التنفيذ', labelEn: 'Running' };
  }
  if (isSelected && needsInput) {
    return { status: 'needs-input', icon: '!', labelAr: 'يحتاج مدخلاً', labelEn: 'Needs input' };
  }
  if (isSelected) {
    return { status: 'selected', icon: '✓', labelAr: 'محدد', labelEn: 'Selected' };
  }
  return { status: 'available', icon: '○', labelAr: 'متاح', labelEn: 'Available' };
}

/* ============================================================================
 * Suggestion 34: Unified Measurement Unit Converter (mm <-> pt)
 * ============================================================================ */

export type MeasurementUnit = 'mm' | 'pt';
const PT_PER_MM = 72 / 25.4;

export function convertMeasurementUnit(
  value: number,
  from: MeasurementUnit,
  to: MeasurementUnit,
): number {
  if (from === to) return Number(value.toFixed(2));
  if (from === 'mm' && to === 'pt') return Number((value * PT_PER_MM).toFixed(2));
  return Number((value / PT_PER_MM).toFixed(2));
}

/* ============================================================================
 * Suggestion 35: Live Batch File Summary Bar
 * ============================================================================ */

export interface BatchSummaryInfo {
  readonly docCount: number;
  readonly totalPages: number;
  readonly totalBytes: number;
  readonly labelAr: string;
  readonly labelEn: string;
}

export function formatCompactSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1000) return `${String(Math.round(bytes / 1000))} KB`;
  return `${String(Math.max(0, Math.round(bytes)))} B`;
}

export function computeBatchSummary(
  docs: readonly { readonly pageCount: number; readonly fileSizeBytes: number }[],
  overridePageCount?: number,
): BatchSummaryInfo {
  const docCount = docs.length;
  const totalPages =
    overridePageCount !== undefined
      ? overridePageCount
      : docs.reduce((s, d) => s + Math.max(0, d.pageCount), 0);
  const totalBytes = docs.reduce((s, d) => s + Math.max(0, d.fileSizeBytes), 0);
  const sizeStr = formatCompactSize(totalBytes);
  return {
    docCount,
    totalPages,
    totalBytes,
    labelAr: `${String(docCount)} ملف · ${String(totalPages)} صفحة · ${sizeStr}`,
    labelEn: `${String(docCount)} file(s) · ${String(totalPages)} page(s) · ${sizeStr}`,
  };
}

/* ============================================================================
 * Suggestion 36: Searchable Bilingual Keyboard Shortcuts
 * ============================================================================ */

export interface KeyboardShortcutEntry {
  readonly keys: string;
  readonly ar: string;
  readonly en: string;
  readonly keywords: string;
}

export const KEYBOARD_SHORTCUTS: readonly KeyboardShortcutEntry[] = [
  { keys: 'Ctrl / ⌘ + K', ar: 'فتح البحث السريع عن الأدوات والمهام', en: 'Open quick tool & task search', keywords: 'search find بحث أداة مهمة' },
  { keys: '?', ar: 'عرض قائمة اختصارات لوحة المفاتيح', en: 'Show keyboard shortcuts', keywords: 'help shortcuts اختصارات مساعدة' },
  { keys: 'R', ar: 'تدوير الصفحة المحددة 90° في الشبكة', en: 'Rotate focused page 90° in page grid', keywords: 'rotate turn تدوير لف صفحة' },
  { keys: 'Delete / Backspace', ar: 'حذف الصفحة المحددة من الشبكة', en: 'Delete focused page from grid', keywords: 'delete remove حذف مسح صفحة' },
  { keys: 'Alt + ← / →', ar: 'نقل الصفحة يميناً أو يساراً (ترتيب)', en: 'Move focused page earlier or later', keywords: 'move reorder نقل ترتيب صفحة' },
  { keys: 'Shift + Click', ar: 'تحديد نطاق متواصل من الصفحات', en: 'Select a contiguous range of pages', keywords: 'select range تحديد نطاق صفحات' },
  { keys: 'Ctrl / ⌘ + Z', ar: 'التراجع عن آخر تعديل في ترتيب الصفحات', en: 'Undo last page grid change', keywords: 'undo تراجع استعادة' },
  { keys: 'Right-Click', ar: 'فتح قائمة السياق على أي صفحة مصغّرة', en: 'Open context menu on any page thumbnail', keywords: 'menu context extract share قائمة مشاركة استخراج' },
];

export function filterKeyboardShortcuts(query: string): readonly KeyboardShortcutEntry[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return KEYBOARD_SHORTCUTS;
  return KEYBOARD_SHORTCUTS.filter(
    (s) =>
      s.ar.toLowerCase().includes(q) ||
      s.en.toLowerCase().includes(q) ||
      s.keys.toLowerCase().includes(q) ||
      s.keywords.toLowerCase().includes(q),
  );
}

/* ============================================================================
 * Suggestion 37: File-Guided OCR Recommendation Before Text Tools
 * ============================================================================ */

export const TEXT_DEPENDENT_TOOLS: ReadonlySet<ActiveWorkspaceTool> = new Set([
  'arabic-text-fixer',
  'bayan-arabic-studio',
  'redact-by-search',
  'highlights-to-notes',
  'highlights-to-quiz',
  'source-linked-citations',
  'citation-crosscheck',
  'thesis-format-check',
  'thesis-consistency-check',
  'chapter-word-count',
  'arabic-tech-glossary',
  'extract-tables-csv',
]);

export function shouldRecommendOcrBeforeTextTool(
  activeTool: ActiveWorkspaceTool,
  hasTextLayer: boolean | undefined,
): boolean {
  return TEXT_DEPENDENT_TOOLS.has(activeTool) && hasTextLayer === false;
}

/* ============================================================================
 * Suggestion 39: Failure Recovery State (Options Retention + Single-Page Retry)
 * ============================================================================ */

export interface FailedJobRecoveryContext {
  readonly tool: ActiveWorkspaceTool;
  readonly errorMessage: string;
  readonly failingPage1: number | null;
  readonly failedAtMs: number;
}

export function extractFailingPageNumber(errorMessage: string): number | null {
  const m = /(?:page|ص|صفحة)\s*#?\s*(\d{1,4})/i.exec(normalizeLocalizedDigits(errorMessage));
  if (m === null) return null;
  const n = Number.parseInt(m[1] ?? '', 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

export function createFailureRecoveryContext(
  tool: ActiveWorkspaceTool,
  errorMessage: string,
): FailedJobRecoveryContext {
  return {
    tool,
    errorMessage,
    failingPage1: extractFailingPageNumber(errorMessage),
    failedAtMs: Date.now(),
  };
}

/* ============================================================================
 * Suggestion 41: Opt-In Local 5-User First-Use Usability Test Tracker
 * ============================================================================ */

const USABILITY_KEY = 'pdfstation.usability.trials.v1';

export interface FirstUseTrialRecord {
  readonly participantLabel: string; // e.g. "User 1"
  readonly completedFirstTry: boolean;
  readonly toolBacktrackCount: number;
  readonly foundSavedOutput: boolean;
  readonly stopPointNote: string;
  readonly recordedAtIso: string;
}

export interface UsabilityMetricsSummary {
  readonly trialCount: number;
  readonly firstTrySuccessRatePct: number;
  readonly avgBacktracks: number;
  readonly foundOutputRatePct: number;
}

export function loadUsabilityTrials(): readonly FirstUseTrialRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(USABILITY_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as FirstUseTrialRecord[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveUsabilityTrials(trials: readonly FirstUseTrialRecord[]): void {
  if (typeof window === 'undefined' || isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(USABILITY_KEY, JSON.stringify(trials.slice(0, 20)));
  } catch {
    // Ignore restricted storage
  }
}

export function summarizeUsabilityTrials(trials: readonly FirstUseTrialRecord[]): UsabilityMetricsSummary {
  if (trials.length === 0) {
    return { trialCount: 0, firstTrySuccessRatePct: 0, avgBacktracks: 0, foundOutputRatePct: 0 };
  }
  const firstTry = trials.filter((t) => t.completedFirstTry).length;
  const found = trials.filter((t) => t.foundSavedOutput).length;
  const totalBacktracks = trials.reduce((s, t) => s + Math.max(0, t.toolBacktrackCount), 0);
  return {
    trialCount: trials.length,
    firstTrySuccessRatePct: Math.round((firstTry / trials.length) * 100),
    avgBacktracks: Number((totalBacktracks / trials.length).toFixed(2)),
    foundOutputRatePct: Math.round((found / trials.length) * 100),
  };
}

/* ============================================================================
 * Suggestion 45: Live 4-Thumbnail Preview for Arabic & Western Page Ranges
 * ============================================================================ */

export interface RangeThumbnailPreviewResult {
  readonly valid: boolean;
  readonly totalMatchedPages: number;
  readonly previewPages1: readonly number[]; // up to 4 representative 1-based page indices
  readonly hasMore: boolean;
}

export function buildArabicRangeThumbnailPreview(
  expr: string,
  totalPages: number,
  maxThumbs = 4,
): RangeThumbnailPreviewResult {
  if (totalPages <= 0 || expr.trim().length === 0) {
    return { valid: false, totalMatchedPages: 0, previewPages1: [], hasMore: false };
  }
  try {
    const groups = parseRangeExpression(expr, totalPages);
    const flat1 = Array.from(new Set(groups.flat().map((i) => i + 1)));
    return {
      valid: true,
      totalMatchedPages: flat1.length,
      previewPages1: flat1.slice(0, maxThumbs),
      hasMore: flat1.length > maxThumbs,
    };
  } catch {
    return { valid: false, totalMatchedPages: 0, previewPages1: [], hasMore: false };
  }
}

/* ============================================================================
 * Suggestion 46: Smart Distinct Filename Display for Long Shared Prefixes
 * ============================================================================ */

export interface DistinctFilenameDisplay {
  readonly fullName: string;
  readonly shortLabel: string;
  readonly hasHiddenPrefix: boolean;
}

export function formatDistinctFilenames(
  fileNames: readonly string[],
  maxLength = 30,
): readonly DistinctFilenameDisplay[] {
  if (fileNames.length === 0) return [];
  if (fileNames.length === 1) {
    const only = fileNames[0] ?? '';
    return [{ fullName: only, shortLabel: only, hasHiddenPrefix: false }];
  }

  // Compute longest common prefix across all filenames
  let prefix = fileNames[0] ?? '';
  for (let i = 1; i < fileNames.length; i += 1) {
    const cur = fileNames[i] ?? '';
    let j = 0;
    while (j < prefix.length && j < cur.length && prefix[j] === cur[j]) j += 1;
    prefix = prefix.slice(0, j);
  }

  // Only collapse shared prefix if it is meaningfully long (>= 10 chars) and files exceed maxLength
  const shouldCollapse = prefix.length >= 10 && fileNames.some((f) => f.length > maxLength);
  if (!shouldCollapse) {
    return fileNames.map((f) => ({ fullName: f, shortLabel: f, hasHiddenPrefix: false }));
  }

  // Snap prefix back to the start of a word/number token so e.g. Lecture_01 vs Lecture_02 keeps "01" intact
  let snappedPrefixLen = prefix.length;
  const splitsToken = fileNames.some((f) => /[A-Za-z0-9\u0600-\u06FF]/.test(f[snappedPrefixLen] ?? ''));
  if (splitsToken) {
    while (snappedPrefixLen > 0 && /[A-Za-z0-9\u0600-\u06FF]/.test(prefix[snappedPrefixLen - 1] ?? '')) {
      snappedPrefixLen -= 1;
    }
  }

  const headKeep = Math.min(8, snappedPrefixLen || prefix.length);
  return fileNames.map((full) => {
    const dotIdx = full.lastIndexOf('.');
    const ext = dotIdx > 0 ? full.slice(dotIdx) : '';
    const stem = dotIdx > 0 ? full.slice(0, dotIdx) : full;
    const diffStart = Math.max(0, Math.min(snappedPrefixLen, stem.length - 4));
    const distinctPart = stem.slice(diffStart).replace(/^[\s_-]+/, '') || stem.slice(-8);
    const shortLabel = `${full.slice(0, headKeep)}…${distinctPart}${ext}`;
    return { fullName: full, shortLabel, hasHiddenPrefix: true };
  });
}

/* ============================================================================
 * Suggestion 51: Dynamic Processing ETA & Remaining Page Estimator
 * ============================================================================ */

export interface LiveEtaEstimate {
  readonly completedPages: number;
  readonly remainingPages: number;
  readonly etaSeconds: number;
  readonly labelAr: string;
  readonly labelEn: string;
}

export function estimateRemainingProcessing(
  elapsedMs: number,
  progressPercent: number,
  totalPages: number,
): LiveEtaEstimate | null {
  if (elapsedMs < 350 || progressPercent <= 2 || progressPercent >= 100) return null;
  const safeTotal = Math.max(1, totalPages);
  const completedPages = Math.min(safeTotal, Math.max(1, Math.round((progressPercent / 100) * safeTotal)));
  const remainingPages = Math.max(0, safeTotal - completedPages);
  const totalEstimatedMs = elapsedMs / (progressPercent / 100);
  const etaSeconds = Math.max(1, Math.round((totalEstimatedMs - elapsedMs) / 1000));

  return {
    completedPages,
    remainingPages,
    etaSeconds,
    labelAr: `متبقي ~${String(etaSeconds)} ثانية (${String(remainingPages)} صفحة متبقية)`,
    labelEn: `~${String(etaSeconds)}s remaining (${String(remainingPages)} page(s) left)`,
  };
}

/* ============================================================================
 * Suggestion 52: Low-Memory 10-Page Batch & DPI RAM-Savings Advisor
 * ============================================================================ */

export interface LowMemoryBatchAdvice {
  readonly shouldAdvise: boolean;
  readonly recommendedBatchSizePages: number;
  readonly estimatedBatchCount: number;
  readonly ramAt200DpiMb: number;
  readonly ramAt110DpiMb: number;
  readonly ramSavingsPercent: number;
  readonly adviceAr: string;
  readonly adviceEn: string;
}

export function adviseLowMemoryBatching(
  pageCount: number,
  fileSizeBytes: number,
  deviceMemoryGb: number | undefined,
): LowMemoryBatchAdvice {
  const lowRam = (deviceMemoryGb ?? 8) <= 4;
  const shouldAdvise = pageCount >= 20 || fileSizeBytes >= 15_000_000 || (lowRam && pageCount >= 12);
  const batchSize = 10;
  const batchCount = Math.max(1, Math.ceil(pageCount / batchSize));
  // Uncompressed RGBA A4 frame at 200 DPI (~1654x2339x4 = 15.5 MB) vs 110 DPI (~910x1286x4 = 4.7 MB)
  const ramAt200DpiMb = Number((15.5 * Math.min(pageCount, batchSize)).toFixed(1));
  const ramAt110DpiMb = Number((4.7 * Math.min(pageCount, batchSize)).toFixed(1));
  const ramSavingsPercent = Math.round(((15.5 - 4.7) / 15.5) * 100); // ~70%

  return {
    shouldAdvise,
    recommendedBatchSizePages: batchSize,
    estimatedBatchCount: batchCount,
    ramAt200DpiMb,
    ramAt110DpiMb,
    ramSavingsPercent,
    adviceAr: `لتفادي امتلاء الذاكرة، يُنصح بمعالجة ${String(batchSize)} صفحات في كل دفعة (${String(batchCount)} دفعات). خفض الدقة من 200 إلى 110 DPI يوفّر نحو ${String(ramSavingsPercent)}% من ذاكرة RAM (~${String(ramAt200DpiMb)} MB ← ~${String(ramAt110DpiMb)} MB).`,
    adviceEn: `To stay safely within device memory, process ${String(batchSize)} pages per batch (${String(batchCount)} batch(es)). Lowering DPI from 200 to 110 saves ~${String(ramSavingsPercent)}% RAM (~${String(ramAt200DpiMb)} MB → ~${String(ramAt110DpiMb)} MB).`,
  };
}

/* ============================================================================
 * Suggestion 55: Honest OS-Specific Post-Save File Location Guide
 * ============================================================================ */

export function getPostSaveLocationHint(
  fileName: string,
  userAgent: string,
): { readonly hintAr: string; readonly hintEn: string } {
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) {
    return {
      hintAr: `تم إرسال «${fileName}» للتنزيل. افتح تطبيق «الملفات» (Files) ← «التنزيلات» (Downloads) للتحقق من وجوده؛ لا يؤكد المتصفح اكتمال الحفظ تلقائياً.`,
      hintEn: `Download triggered for "${fileName}". Check the iPhone/iPad Files app → Downloads to confirm it saved (Safari does not report save completion back to web apps).`,
    };
  }
  if (/android/.test(ua)) {
    return {
      hintAr: `تم إرسال «${fileName}» للتنزيل. ستجده عادة في تطبيق «التنزيلات» (Downloads) أو مدير الملفات؛ تحقق من ظهوره قبل إغلاق الصفحة.`,
      hintEn: `Download triggered for "${fileName}". Look in your Android Downloads / Files app to confirm saving (browsers do not confirm OS write completion automatically).`,
    };
  }
  return {
    hintAr: `تم طلب تنزيل «${fileName}» إلى مجلد التنزيلات (Downloads) في جهازك. إذا ألغيت نافذة الحفظ تبقى النتيجة جاهزة أعلاه.`,
    hintEn: `Download requested for "${fileName}" into your browser’s Downloads folder. If you cancelled the save prompt, your output stays ready above.`,
  };
}

/* ============================================================================
 * Suggestion 56: Approximate Size Bucket (Zero Exact Filenames or Sizes)
 * ============================================================================ */

export function formatApproxSizeBucket(bytes: number): string {
  if (bytes <= 0) return 'none';
  if (bytes < 1_000_000) return '< 1 MB';
  if (bytes < 5_000_000) return '1–5 MB';
  if (bytes < 25_000_000) return '5–25 MB';
  return '> 25 MB';
}
