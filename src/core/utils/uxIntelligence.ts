import { parseRangeExpression } from '../engines/structural/pageRangeParser';
import type { PipelineStepKind } from '../types.campus';
import type { ActiveWorkspaceTool } from '../types.unified';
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
  if (tool === 'true-redaction' || tool === 'redact-by-search' || tool === 'anonymous-marking') {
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
  'remove-blanks': { en: 'Remove blank pages (reduces page count)', ar: 'حذف الصفحات الفارغة (يقلل عدد الصفحات)', irreversible: false },
  'auto-crop': { en: 'Trim white margins (adjusts CropBox)', ar: 'قص الهوامش البيضاء (تعديل CropBox)', irreversible: false },
  'normalize-a4': { en: 'Normalize all pages to uniform A4', ar: 'توحيد جميع الصفحات إلى مقاس A4', irreversible: false },
  'invert-dark-slides': { en: 'Invert dark slides (rasterizes dark pages)', ar: 'عكس الشرائح الداكنة (يحوّلها لصور)', irreversible: true },
  'flatten': { en: 'Flatten forms & annotations (locks fields)', ar: 'تسطيح النماذج والتعليقات (قفل دائم)', irreversible: true },
  'wipe-metadata': { en: 'Wipe title, author & XMP metadata', ar: 'مسح بيانات المؤلف والعنوان و XMP', irreversible: false },
  'compress-target-5mb': { en: 'Compress under 5 MB (may downsample images)', ar: 'ضغط تحت 5 MB (قد يقلل دقة الصور)', irreversible: true },
  'compress-target-2mb': { en: 'Compress under 2 MB (stronger image compression)', ar: 'ضغط تحت 2 MB (ضغط أقوى للصور)', irreversible: true },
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
    if ((step === 'compress-target-5mb' && seen.has('compress-target-2mb')) || (step === 'compress-target-2mb' && seen.has('compress-target-5mb'))) {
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
    triggers: ['too big', 'large', 'whatsapp', 'portal', 'upload', 'shrink', 'كبير', 'ما ينرفع', 'واتساب', 'بوابة', 'تصغير', 'اصغر', 'حجم'],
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
    toolId: 'remove-blanks',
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
    triggers: ['black out', 'hide private', 'redact', 'طمس', 'اخفاء', 'إخفاء', 'سري'],
  },
];

/**
 * Ease of Use 44: Matches everyday English & Gulf Arabic questions to the best tool.
 */
export function matchEverydayQuestions(rawQuery: string): readonly EverydayQuestionMatch[] {
  const q = normalizeForSearch(rawQuery);
  if (q.length < 2) return [];
  const words = q.split(/\s+/).filter((w) => w.length >= 2);
  return QUESTION_MAP.filter((entry) =>
    entry.triggers.some((t) => {
      const nt = normalizeForSearch(t);
      return q.includes(nt) || words.some((w) => nt.includes(w) && w.length >= 3);
    }),
  ).slice(0, 3);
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
