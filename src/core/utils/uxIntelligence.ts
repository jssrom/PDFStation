import { parseRangeExpression } from '../engines/structural/pageRangeParser';
import type { PipelineStepKind } from '../types.campus';
import type { ActiveWorkspaceTool } from '../types.unified';
import { normalizeLocalizedDigits } from './csvUtils';
import { normalizeForSearch } from './i18nHelpers';
import type { PreferredDigitStyle } from './preferencesStore';

export interface DestructiveCostNotice {
  readonly losesSearch: boolean;
  readonly losesForms: boolean;
  readonly losesLinks: boolean;
  readonly losesSignatures: boolean;
  readonly summaryEn: string;
  readonly summaryAr: string;
  readonly preserveTipEn: string;
  readonly preserveTipAr: string;
}

/**
 * UX 39: Previews exactly what document capabilities will be lost before rasterizing or flattening.
 */
export function getDestructiveCostPreview(tool: ActiveWorkspaceTool): DestructiveCostNotice | null {
  if (tool === 'flatten') {
    return {
      losesSearch: false,
      losesForms: true,
      losesLinks: false,
      losesSignatures: true,
      summaryEn: 'Locks editable form fields and annotations permanently; existing digital signatures will be invalidated.',
      summaryAr: 'يقفل حقول النماذج والتعليقات بشكل دائم، ويبطل التوقيعات الرقمية السابقة.',
      preserveTipEn: 'Keep your original file if you may need to edit answers later.',
      preserveTipAr: 'احتفظ بنسخة من الملف الأصلي إن كنت ستحتاج لتعديل الإجابات لاحقاً.',
    };
  }
  if (
    tool === 'grayscale-pdf' ||
    tool === 'invert-dark-slides' ||
    tool === 'clean-notebook-scans' ||
    tool === 'cmyk-soft-proof'
  ) {
    return {
      losesSearch: true,
      losesForms: true,
      losesLinks: true,
      losesSignatures: true,
      summaryEn: 'Pages are rasterized into print images — text selection, links, editable forms, and signatures are not kept.',
      summaryAr: 'تُحوَّل الصفحات إلى صور للطباعة، لذا لن يبقى النص قابلاً للنسخ أو الروابط والنماذج تفاعلية.',
      preserveTipEn: 'Run OCR afterward if you need searchable text again, or keep the original PDF alongside it.',
      preserveTipAr: 'يمكنك تشغيل OCR لاحقاً لاستعادة البحث، مع إبقاء الملف الأصلي محفوظاً لديك.',
    };
  }
  if (tool === 'true-redaction' || tool === 'redact-by-search') {
    return {
      losesSearch: false,
      losesForms: false,
      losesLinks: false,
      losesSignatures: true,
      summaryEn: 'What is under the boxes is deleted for good and cannot be brought back. The rest of the page stays text, unless you chose pictures or the page is a scan.',
      summaryAr: 'يُحذف ما تحت المربعات نهائياً ولا يمكن استرجاعه. ويبقى باقي الصفحة نصاً، إلا إذا اخترت الصور أو كانت الصفحة ممسوحة ضوئياً.',
      preserveTipEn: 'Export saves a new redacted copy; your source file on disk is never modified.',
      preserveTipAr: 'يُحفظ الناتج كملف جديد مستقل دون تعديل ملفك الأصلي على جهازك.',
    };
  }
  if (tool === 'anonymous-marking') {
    return {
      losesSearch: true,
      losesForms: true,
      losesLinks: true,
      losesSignatures: true,
      summaryEn: 'Redacted pages are burned into flat images so hidden text cannot be copied or recovered.',
      summaryAr: 'تُحرق الصفحات المطموسة في صور مسطّحة لضمان استحالة استرجاع النص المخفي.',
      preserveTipEn: 'Export saves a new redacted copy; your source file on disk is never modified.',
      preserveTipAr: 'يُحفظ الناتج كملف جديد مستقل دون تعديل ملفك الأصلي على جهازك.',
    };
  }
  return null;
}

export interface PipelineDryRunItem {
  readonly step: PipelineStepKind;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly irreversible: boolean;
  readonly warningEn?: string;
  readonly warningAr?: string;
}

export interface PipelineDryRunReport {
  readonly items: readonly PipelineDryRunItem[];
  readonly blockingErrors: readonly string[];
  readonly warnings: readonly string[];
}

const STEP_META: Readonly<Record<PipelineStepKind, { readonly en: string; readonly ar: string; readonly irreversible: boolean }>> = {
  'normalize-a4': { en: 'Normalize all pages to uniform A4', ar: 'توحيد جميع الصفحات إلى مقاس A4', irreversible: false },
  'auto-crop': { en: 'Trim white margins (adjusts CropBox)', ar: 'قص الهوامش البيضاء (تعديل CropBox)', irreversible: false },
  'remove-blank-pages': { en: 'Remove blank pages (reduces page count)', ar: 'حذف الصفحات الفارغة (يقلل عدد الصفحات)', irreversible: false },
  'mixed-numbering': { en: 'Add mixed Roman/Arabic page numbering', ar: 'إضافة ترقيم مختلط للصفحات', irreversible: false },
  'wipe-metadata': { en: 'Wipe title, author & XMP metadata', ar: 'مسح بيانات المؤلف والعنوان و XMP', irreversible: false },
  'compress-balanced': { en: 'Balanced compression (150 DPI images)', ar: 'ضغط متوازن للصور (150 DPI)', irreversible: true },
  'compress-target-5mb': { en: 'Compress under 5 MB (may downsample images)', ar: 'ضغط تحت 5 MB (قد يقلل دقة الصور)', irreversible: true },
  'flatten-sanitize': { en: 'Flatten forms, annotations & remove scripts', ar: 'تسطيح النماذج وحذف الأكواد المضمّنة', irreversible: true },
};

/**
 * UX 42: Dry-run validator for saved pipelines — shows expected impact, irreversible steps,
 * and flags redundant/conflicting sequences before processing starts.
 */
export function dryRunPipelineSteps(steps: readonly PipelineStepKind[]): PipelineDryRunReport {
  const blockingErrors: string[] = [];
  const warnings: string[] = [];
  if (steps.length === 0) {
    blockingErrors.push('Pipeline has no steps selected.');
  }

  const seen = new Set<PipelineStepKind>();
  const items: PipelineDryRunItem[] = steps.map((step, idx) => {
    const meta = STEP_META[step];
    let warningEn: string | undefined;
    let warningAr: string | undefined;

    if (seen.has(step)) {
      warningEn = 'Duplicate step — already runs earlier in this pipeline.';
      warningAr = 'خطوة مكررة — تم تنفيذها مسبقاً في نفس المسار.';
      warnings.push(`Step ${String(idx + 1)} (${step}): ${warningEn}`);
    }
    if ((step === 'compress-target-5mb' && seen.has('compress-balanced')) || (step === 'compress-balanced' && seen.has('compress-target-5mb'))) {
      warningEn = 'Two compression targets stacked; keep only the stricter limit (2 MB).';
      warningAr = 'هدفا ضغط معاً؛ يُفضّل الاكتفاء بالحد الأصغر (2 MB) فقط.';
      warnings.push(warningEn);
    }
    if (step === 'auto-crop' && seen.has('normalize-a4')) {
      warningEn = 'Auto-crop after Normalize A4 changes page size back — place Auto-crop before Normalize A4.';
      warningAr = 'قص الهوامش بعد توحيد A4 يغيّر المقاس — ضع قص الهوامش قبل توحيد A4.';
      warnings.push(warningEn);
    }
    seen.add(step);
    return {
      step,
      labelEn: meta.en,
      labelAr: meta.ar,
      irreversible: meta.irreversible,
      ...(warningEn !== undefined ? { warningEn } : {}),
      ...(warningAr !== undefined ? { warningAr } : {}),
    };
  });

  return { items, blockingErrors, warnings };
}

export interface EverydayQuestionMatch {
  readonly toolId: ActiveWorkspaceTool;
  readonly questionEn: string;
  readonly questionAr: string;
  readonly proposedActionEn: string;
  readonly proposedActionAr: string;
  readonly triggers: readonly string[];
}

const QUESTION_MAP: readonly EverydayQuestionMatch[] = [
  {
    toolId: 'compress-target-size',
    questionEn: 'My file is too big to upload / send on WhatsApp',
    questionAr: 'الملف كبير جداً وما ينرفع على البوابة أو الواتساب',
    proposedActionEn: 'Open Target Size Compress (fit under 2 MB or 5 MB)',
    proposedActionAr: 'فتح الضغط لحجم محدد (تحت 2 MB أو 5 MB)',
    triggers: ['too big', 'make it smaller', 'smaller', 'large', 'whatsapp', 'portal', 'upload', 'shrink', 'كبير', 'ما ينرفع', 'واتساب', 'بوابة', 'ابي اصغر الملف', 'ابي اصفر الملف', 'أبي أصغّر الملف', 'أبي أصفّر الملف', 'صغر الملف', 'صغر', 'تصغير', 'اصغر', 'حجم'],
  },
  {
    toolId: 'id-card-merge',
    questionEn: 'Put front and back of my ID card on one page',
    questionAr: 'أبي أدمج وجهي البطاقة الشخصية في صفحة واحدة',
    proposedActionEn: 'Open ID Card Front & Back on A4',
    proposedActionAr: 'فتح دمج وجهي البطاقة على A4',
    triggers: ['id card', 'passport', 'front and back', 'license', 'بطاقة', 'هوية', 'وجهين', 'شخصية', 'جواز'],
  },
  {
    toolId: 'sign-handwritten',
    questionEn: 'I need to sign a form with today’s date',
    questionAr: 'أبي أوقع ورقة أو استمارة من جوالي',
    proposedActionEn: 'Open Handwritten Signature with Date',
    proposedActionAr: 'فتح التوقيع اليدوي مع التاريخ',
    triggers: ['sign', 'signature', 'اوقع', 'توقيع', 'وقّع', 'امضاء'],
  },
  {
    toolId: 'office-to-pdf',
    questionEn: 'Convert my Word, Excel, or PowerPoint file to PDF',
    questionAr: 'تحويل ملف وورد أو إكسل أو باوربوينت إلى PDF',
    proposedActionEn: 'Open Offline Word / Excel / PowerPoint to PDF',
    proposedActionAr: 'فتح محوّل Office إلى PDF محلياً',
    triggers: ['word', 'excel', 'powerpoint', 'docx', 'xlsx', 'pptx', 'وورد', 'اكسل', 'إكسل', 'باوربوينت'],
  },
  {
    toolId: 'bayan-arabic-studio',
    questionEn: 'Copied Arabic text comes out backwards or disconnected',
    questionAr: 'النص العربي المنسوخ يطلع مقلوب أو حروفه متقطعة',
    proposedActionEn: 'Open Bayan Arabic Repair Studio',
    proposedActionAr: 'فتح استوديو بيان لإصلاح النص العربي',
    triggers: ['backwards', 'reversed', 'disconnected', 'arabic broken', 'مقلوب', 'معكوس', 'متقطع', 'عربي خربان'],
  },
  {
    toolId: 'remove-blank-pages',
    questionEn: 'Delete empty / blank pages from my scan',
    questionAr: 'امسح الصفحات الفاضية من الملف',
    proposedActionEn: 'Open Auto-Remove Blank Pages',
    proposedActionAr: 'فتح حذف الصفحات الفارغة تلقائياً',
    triggers: ['blank', 'empty page', 'فاضية', 'فارغة', 'بيضاء'],
  },
  {
    toolId: 'true-redaction',
    questionEn: 'Permanently black out private info / phone number',
    questionAr: 'إخفاء رقم الهوية أو المعلومات السرية نهائياً',
    proposedActionEn: 'Open True Pixel Redaction',
    proposedActionAr: 'فتح الطمس الحقيقي للمعلومات السرية',
    triggers: ['black out', 'remove my id', 'hide private', 'hide', 'redact', 'طمس', 'اخفاء الهوية', 'رقم الهوية', 'اخفاء', 'إخفاء', 'سري'],
  },
  {
    toolId: 'course-pack-builder',
    questionEn: 'Organize my lecture handouts and study packs in order',
    questionAr: 'رتّب ملازمي ومحاضراتي في حزمة واحدة مفهرسة',
    proposedActionEn: 'Open Course Pack Builder (auto-TOC & dividers)',
    proposedActionAr: 'فتح منشئ حزمة المقرر لترتيب الملازم والفهرس',
    triggers: ['رتب ملازمي', 'رتّب ملازمي', 'ملازمي', 'ترتيب ملازم', 'ملزمة', 'محاضراتي', 'organize lectures', 'course pack', 'study pack'],
  },
];

/**
 * Ease of Use 44: Matches everyday English & Gulf Arabic questions to the best tool.
 */
export function matchEverydayQuestions(rawQuery: string): readonly EverydayQuestionMatch[] {
  const q = normalizeForSearch(rawQuery);
  if (q.length < 2) return [];
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  const scored: { readonly entry: EverydayQuestionMatch; readonly score: number }[] = [];
  for (const entry of QUESTION_MAP) {
    let best = 0;
    for (const t of entry.triggers) {
      const nt = normalizeForSearch(t);
      if (q.includes(nt)) {
        best = Math.max(best, 100 + nt.length);
      } else if (words.some((w) => nt.includes(w) && w.length >= 3)) {
        best = Math.max(best, 10 + nt.length);
      }
    }
    if (best > 0) scored.push({ entry, score: best });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => s.entry);
}

function formatDigitStyle(numStr: string, style: PreferredDigitStyle): string {
  if (style !== 'arabic-indic') return numStr;
  const map = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return numStr.replace(/[0-9]/g, (d) => map[Number(d)] ?? d);
}

export interface PageRangeSentenceResult {
  readonly valid: boolean;
  readonly outputCount: number;
  readonly highlightedPages: readonly number[];
  readonly previewFileNames: readonly string[];
  readonly sentenceEn: string;
  readonly sentenceAr: string;
}

/**
 * Ease of Use 47: Converts a typed Split range expression into a clear sentence,
 * highlighted 1-based page list, output count, and preview filenames in Western or Arabic-Indic digits.
 */
export function describePageRangeSentence(
  expr: string,
  totalPages: number,
  baseName: string,
  digitStyle: PreferredDigitStyle,
): PageRangeSentenceResult {
  if (totalPages <= 0) {
    return { valid: false, outputCount: 0, highlightedPages: [], previewFileNames: [], sentenceEn: '', sentenceAr: '' };
  }
  try {
    const groups = parseRangeExpression(expr, totalPages);
    const highlighted = Array.from(new Set(groups.flat().map((idx0) => idx0 + 1))).sort((a, b) => a - b);
    const cleanBase = baseName.replace(/\.pdf$/i, '') || 'document';
    const previewFileNames = groups.slice(0, 4).map((g, i) => {
      const first = (g[0] ?? 0) + 1;
      const last = (g[g.length - 1] ?? 0) + 1;
      const suffix = first === last ? `p${String(first)}` : `p${String(first)}-${String(last)}`;
      return `${cleanBase}_part${String(i + 1)}_${suffix}.pdf`;
    });

    const pagesText = highlighted.slice(0, 12).map((p) => formatDigitStyle(String(p), digitStyle)).join(digitStyle === 'arabic-indic' ? '، ' : ', ');
    const more = highlighted.length > 12 ? '…' : '';
    const countFmt = formatDigitStyle(String(groups.length), digitStyle);

    return {
      valid: true,
      outputCount: groups.length,
      highlightedPages: highlighted,
      previewFileNames,
      sentenceEn: `Will export ${countFmt} PDF file(s) covering pages ${pagesText}${more}.`,
      sentenceAr: `سيتم تصدير ${countFmt} ملف PDF يضم الصفحات: ${pagesText}${more}.`,
    };
  } catch {
    const maxFmt = formatDigitStyle(String(totalPages), digitStyle);
    return {
      valid: false,
      outputCount: 0,
      highlightedPages: [],
      previewFileNames: [],
      sentenceEn: `Enter page numbers between 1 and ${maxFmt} (for example: 1-3, 5).`,
      sentenceAr: `أدخل أرقام صفحات بين ١ و ${maxFmt} (مثال: 1-3، 5).`,
    };
  }
}

export interface ParsedUploadRule {
  readonly rawText: string;
  readonly maxSizeMb: number | null;
  readonly requireA4: boolean;
  readonly requireUnencrypted: boolean;
  readonly singleFileOnly: boolean;
}

export interface UploadRuleCheckItem {
  readonly id: 'size' | 'a4' | 'password' | 'single-file';
  readonly passed: boolean;
  readonly labelEn: string;
  readonly labelAr: string;
}

/**
 * R01: Parses natural-language portal upload instructions (English or Arabic, Western or Arabic-Indic digits)
 * such as "one PDF under 2 MB, A4, no password" or "ملف واحد تحت ٢ ميجا A4 بدون كلمة مرور"
 * into editable, verifiable checks.
 */
export function parseUploadRuleText(raw: string): ParsedUploadRule {
  const norm = normalizeLocalizedDigits(raw).trim();
  const lower = norm.toLowerCase();

  let maxSizeMb: number | null = null;
  const mbMatch = /(\d+(?:\.\d+)?)\s*(?:mb|m\b|megabytes?|ميجا|ميغا)/i.exec(norm);
  if (mbMatch !== null) {
    const val = Number.parseFloat(mbMatch[1] ?? '');
    if (Number.isFinite(val) && val > 0 && val <= 500) maxSizeMb = val;
  } else {
    const kbMatch = /(\d+(?:\.\d+)?)\s*(?:kb|كيلو)/i.exec(norm);
    if (kbMatch !== null) {
      const val = Number.parseFloat(kbMatch[1] ?? '');
      if (Number.isFinite(val) && val > 0) maxSizeMb = Number((val / 1000).toFixed(3));
    }
  }

  const requireA4 = /\ba4\b/i.test(norm);
  const requireUnencrypted =
    /\b(?:no\s+password|unencrypted|not\s+encrypted|unlocked|without\s+password)\b/i.test(lower) ||
    /(?:بدون\s+كلمة\s+(?:مرور|سر)|غير\s+مشفر|بلا\s+حماية)/.test(norm);
  const singleFileOnly =
    /\b(?:one\s+pdf|single\s+pdf|one\s+file|single\s+file|1\s+pdf)\b/i.test(lower) ||
    /(?:ملف\s+واحد|pdf\s+واحد)/.test(norm);

  return {
    rawText: raw,
    maxSizeMb,
    requireA4,
    requireUnencrypted,
    singleFileOnly,
  };
}

/**
 * R01: Evaluates a candidate PDF against a parsed upload rule without silently altering protection.
 */
export function evaluatePdfAgainstUploadRule(
  rule: ParsedUploadRule,
  docInfo: {
    readonly fileSizeBytes: number;
    readonly isEncrypted: boolean;
    readonly isUniformA4: boolean;
    readonly fileCount: number;
  },
): { readonly allPassed: boolean; readonly checks: readonly UploadRuleCheckItem[] } {
  const checks: UploadRuleCheckItem[] = [];
  if (rule.singleFileOnly) {
    const ok = docInfo.fileCount === 1;
    checks.push({
      id: 'single-file',
      passed: ok,
      labelEn: ok ? 'Single PDF file (1 file)' : `Expected 1 PDF file (currently ${String(docInfo.fileCount)} loaded)`,
      labelAr: ok ? 'ملف PDF واحد فقط' : `مطلوب ملف واحد فقط (المحمّل حالياً ${String(docInfo.fileCount)})`,
    });
  }
  if (rule.maxSizeMb !== null) {
    const limitBytes = Math.round(rule.maxSizeMb * 1_000_000);
    const ok = docInfo.fileSizeBytes <= limitBytes;
    const excess = Math.max(0, docInfo.fileSizeBytes - limitBytes);
    checks.push({
      id: 'size',
      passed: ok,
      labelEn: ok
        ? `Under ${String(rule.maxSizeMb)} MB (${(docInfo.fileSizeBytes / 1_000_000).toFixed(2)} MB)`
        : `Exceeds ${String(rule.maxSizeMb)} MB by ${excess.toLocaleString('en-US')} bytes`,
      labelAr: ok
        ? `أقل من ${String(rule.maxSizeMb)} MB (${(docInfo.fileSizeBytes / 1_000_000).toFixed(2)} MB)`
        : `يتجاوز حد ${String(rule.maxSizeMb)} MB بمقدار ${excess.toLocaleString('en-US')} بايت`,
    });
  }
  if (rule.requireA4) {
    checks.push({
      id: 'a4',
      passed: docInfo.isUniformA4,
      labelEn: docInfo.isUniformA4 ? 'Uniform A4 pages' : 'Contains non-A4 pages (run Normalize to A4)',
      labelAr: docInfo.isUniformA4 ? 'جميع الصفحات بمقاس A4' : 'يحتوي على صفحات غير A4 (شغّل توحيد المقاس)',
    });
  }
  if (rule.requireUnencrypted) {
    const ok = !docInfo.isEncrypted;
    checks.push({
      id: 'password',
      passed: ok,
      labelEn: ok ? 'Unencrypted (no open password)' : 'Password-protected PDF (unlock explicitly with permission first)',
      labelAr: ok ? 'غير مشفّر (بدون كلمة مرور)' : 'الملف محمي بكلمة مرور (افتحه صراحة بإذنك أولاً)',
    });
  }

  return {
    allPassed: checks.every((c) => c.passed),
    checks,
  };
}
