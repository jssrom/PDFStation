import { persianDigits } from '../../utils/arabicLanguages';
import { reverseGraphemeClusters } from '../../utils/securityUtils';
import { repairAppleLigatureTranspositions } from './arabicTextCore';

export type ArabicDirectionMode = 'auto' | 'force-reverse' | 'keep-order';
export type NumeralUnificationMode = 'keep' | 'western' | 'arabic-indic';

export interface ArabicRepairOptions {
  readonly directionMode: ArabicDirectionMode;
  readonly rejoinSpacedLetters: boolean;
  readonly stripTatweel: boolean;
  readonly cleanPunctuationSpacing: boolean;
  readonly numeralMode: NumeralUnificationMode;
  readonly mergeBrokenParagraphs: boolean;
}

export const DEFAULT_ARABIC_REPAIR_OPTIONS: ArabicRepairOptions = {
  directionMode: 'auto',
  rejoinSpacedLetters: true,
  stripTatweel: true,
  cleanPunctuationSpacing: true,
  numeralMode: 'keep',
  mergeBrokenParagraphs: false,
};

export interface ArabicRepairDiagnostics {
  readonly linesProcessed: number;
  readonly linesReversed: number;
  readonly presentationFormsNormalized: number;
  readonly spacedWordsRejoined: number;
  readonly ltrRunsPreserved: number;
  readonly consensusReversed: boolean;
  readonly lowConfidenceLines?: readonly number[];
}

export interface ArabicLineDiff {
  readonly lineNumber: number;
  readonly before: string;
  readonly after: string;
  readonly wasReversed: boolean;
  readonly changed: boolean;
}

export interface ArabicRepairResult {
  readonly repairedText: string;
  readonly diagnostics: ArabicRepairDiagnostics;
  readonly lineDiffs: readonly ArabicLineDiff[];
}

const ARABIC_LETTER_REGEX = /[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const PRESENTATION_FORM_REGEX = /[\uFB50-\uFDFF\uFE70-\uFEFF]/g;

// Unicode Arabic Presentation Forms-B positional tables for Stage 3 heuristic scoring:
// Final forms end normal words (so seeing them at the START of a token strongly indicates visual reversal).
// Initial forms start normal words (so seeing them at the END of a token strongly indicates visual reversal).
const FINAL_FORMS = new Set([
  '\uFE8E', '\uFE90', '\uFE94', '\uFE96', '\uFE9A', '\uFE9E', '\uFEA2', '\uFEA6',
  '\uFEAA', '\uFEAC', '\uFEAE', '\uFEB0', '\uFEB2', '\uFEB6', '\uFEBA', '\uFEBE',
  '\uFEC2', '\uFEC6', '\uFECA', '\uFECE', '\uFED2', '\uFED6', '\uFEDA', '\uFEDE',
  '\uFEE2', '\uFEE6', '\uFEEA', '\uFEEE', '\uFEF0', '\uFEF2', '\uFEFC',
]);

const INITIAL_FORMS = new Set([
  '\uFE91', '\uFE97', '\uFE9B', '\uFE9F', '\uFEA3', '\uFEA7', '\uFEB3', '\uFEB7',
  '\uFEBB', '\uFEBF', '\uFEC3', '\uFEC7', '\uFECB', '\uFECF', '\uFED3', '\uFED7',
  '\uFEDB', '\uFEDF', '\uFEE3', '\uFEE7', '\uFEEB', '\uFEF3',
]);

// High-frequency non-palindromic Arabic words for orthographic direction scoring
const COMMON_ARABIC_WORDS = new Set([
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'هذا', 'هذه', 'التي', 'الذي', 'التى',
  'مع', 'كان', 'كانت', 'يكون', 'تم', 'بعد', 'قبل', 'بين', 'حول', 'خلال', 'وفق',
  'العربية', 'اللغة', 'تقرير', 'دراسة', 'مشروع', 'نظام', 'البيانات', 'الملف', 'البحث',
  'الجامعة', 'الكلية', 'الفصل', 'الصفحة', 'النتائج', 'التوصيات', 'المقدمة', 'الخاتمة',
]);

const MIRROR_BRACKETS: Readonly<Record<string, string>> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '«': '»',
  '»': '«',
  '<': '>',
  '>': '<',
};

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

/**
 * Stage 1: Strip invisible Unicode directional overrides and zero-width characters.
 */
export function stripInvisibleControlChars(text: string): string {
  return text
    .replace(/\u3000/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
}

export function repairReversedArabicYears(text: string): string {
  return text.replace(/(?<![٠-٩0-9])([٠-٩])([٠-٣])(٠٢|٩١)(?![٠-٩0-9])/g, (_, d1: string, d2: string, revCent: string) => {
    const cent = revCent === '٠٢' ? '٢٠' : '١٩';
    return `${cent}${d2}${d1}`;
  });
}

/**
 * F24: Flags garbled-encoding / Private-Use-Area / mojibake lines (such as older legacy PDF headers)
 * so the caller can preserve original text and recommend targeted OCR on low-confidence regions.
 */
export function isLowConfidenceArabicLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) return false;
  if (/[\uFFFD\uE000-\uF8FF]/.test(trimmed)) return true;
  const garbledHits = (trimmed.match(/[\u00C0-\u00FF\u0100-\u024F\u25A0-\u25FF]/g) ?? []).length;
  const nonSpace = Math.max(1, trimmed.replace(/\s+/g, '').length);
  return garbledHits >= 3 && garbledHits / nonSpace >= 0.35;
}

/**
 * Stage 2: Rejoin spaced-out Arabic letters (e.g. "ت ق ر ي ر  ا ل أ د ا ء" -> "تقرير الأداء")
 * while protecting genuine multi-space word boundaries using a private-use sentinel.
 */
export function rejoinSpacedArabicLetters(line: string): { readonly text: string; readonly rejoinedCount: number } {
  if (!ARABIC_LETTER_REGEX.test(line)) return { text: line, rejoinedCount: 0 };

  const SENTINEL = '\uE000';
  const protectedLine = line.replace(/ {2,}/g, SENTINEL);
  let rejoinedCount = 0;

  // Match 3 or more single Arabic letters (with optional combining diacritics) separated by single spaces
  const spacedRunRegex =
    /(?<![\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF])(?:[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF][\u064B-\u065F\u0670]?)(?: [\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF][\u064B-\u065F\u0670]?){2,}(?![\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\uFB50-\uFEFF])/g;

  const collapsed = protectedLine.replace(spacedRunRegex, (match) => {
    rejoinedCount += 1;
    return match.replace(/ /g, '');
  });

  return {
    text: collapsed.replace(new RegExp(SENTINEL, 'g'), ' '),
    rejoinedCount,
  };
}

/**
 * Stage 3: Heuristic direction scoring per line.
 * Positive score -> line is visually reversed (needs reversal).
 * Negative score -> line is already logical RTL.
 * 0 -> ambiguous (resolved via document-level consensus).
 */
export function scoreLineReversal(rawLine: string): number {
  if (!ARABIC_LETTER_REGEX.test(rawLine)) return 0;

  let score = 0;
  let endsInLamAlef = 0;
  const rawTokens = rawLine.split(/\s+/).filter((t) => ARABIC_LETTER_REGEX.test(t));

  for (const rawTok of rawTokens) {
    // A vowel mark at the end does not make "ﻼً" a word of two letters.
    const chars = Array.from(rawTok).filter((c) => !/[\u064B-\u065F\u0670]/.test(c));
    const first = chars[0];
    const last = chars[chars.length - 1];

    // Signal 1: Positional Presentation Form evidence
    if (first !== undefined && FINAL_FORMS.has(first)) score += 3;
    if (last !== undefined && INITIAL_FORMS.has(last)) score += 3;
    if (first !== undefined && INITIAL_FORMS.has(first)) score -= 3;
    if (last !== undefined && FINAL_FORMS.has(last)) score -= 3;

    // Signal 2: Orthographic rules on normalized Arabic word
    const norm = rawTok.normalize('NFKC').replace(/[^\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC]/g, '');
    if (norm.length >= 2) {
      // Ta Marbuta (ة) and Alef Maqsura (ى) belong at the END of valid Arabic words
      if (norm.startsWith('ة') || norm.startsWith('ى')) score += 2.5;
      if (norm.endsWith('ة') || norm.endsWith('ى')) score -= 2.5;

      // Definite article "ال" belongs at the START of Arabic words; "لا" at the END of a 4+ letter word is reversed "ال"
      // "كاملاً" and "قليلا" end like that too, so one such word is no proof, and one with a tanween is none at all.
      if (norm.length >= 4 && norm.endsWith('لا') && !norm.startsWith('ال') && !/\u064B/.test(rawTok)) endsInLamAlef += 1;
      if (norm.length >= 4 && norm.startsWith('ال')) score -= 1.5;

      // Dictionary check (normal vs reversed)
      const revNorm = reverseGraphemeClusters(norm);
      if (norm !== revNorm) {
        if (COMMON_ARABIC_WORDS.has(norm)) score -= 3;
        if (COMMON_ARABIC_WORDS.has(revNorm)) score += 3;
      }
    }
  }

  return score + (endsInLamAlef > 1 || score > 0 ? endsInLamAlef * 2 : 0);
}

/**
 * Stage 4: BiDi-safe tokenization & grapheme-preserving reversal.
 * Keeps URLs, emails, English phrases, Western & Arabic-Indic numbers intact while
 * reversing Arabic words with diacritics attached and mirroring paired brackets.
 */
function reverseArabicLineBiDiSafe(line: string): { readonly text: string; readonly ltrPreserved: number } {
  if (!ARABIC_LETTER_REGEX.test(line)) return { text: line, ltrPreserved: 0 };

  const tokenRegex =
    /https?:\/\/\S+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9]+(?:[\s._:/%+-]+[A-Za-z0-9]+)*%?|[\u0660-\u0669]+(?:[.,٪%][\u0660-\u0669]+)*[٪%]?|[\u0600-\u065F\u066A-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+|[()[\]{}«»<>]|\s+|[^\s]/g;

  const tokens = line.match(tokenRegex);
  if (tokens === null) return { text: line, ltrPreserved: 0 };

  let ltrPreserved = 0;
  const transformed = tokens.map((tok) => {
    if (ARABIC_LETTER_REGEX.test(tok)) {
      return reverseGraphemeClusters(tok);
    }
    const mirrored = MIRROR_BRACKETS[tok];
    if (mirrored !== undefined) return mirrored;
    if (/[A-Za-z0-9\u0660-\u0669]/.test(tok)) {
      ltrPreserved += 1;
    }
    return tok;
  });

  return {
    text: transformed.reverse().join(''),
    ltrPreserved,
  };
}

function unifyNumerals(text: string, mode: NumeralUnificationMode): string {
  if (mode === 'keep') return text;
  if (mode === 'western') {
    return text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  }
  return text.replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)] ?? d);
}

/**
 * Stage 5: Smartly merges mid-sentence PDF line wraps into flowing paragraphs
 * while respecting headings, bullet/numbered lists, empty lines, and terminal punctuation.
 */
export function smartMergeArabicParagraphs(text: string): string {
  const lines = text.split('\n');
  const merged: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      merged.push('');
      continue;
    }

    const prev = merged.at(-1);
    const isHeadingOrList =
      /^#{1,6}\s/.test(trimmed) ||
      /^[-*•–—]\s/.test(trimmed) ||
      /^[0-9٠-٩]+[.)-]\s/.test(trimmed) ||
      /^---/.test(trimmed);

    const canJoinWithPrev =
      prev !== undefined &&
      prev.length > 0 &&
      !isHeadingOrList &&
      !/[.؟!?:…»")\]]$/.test(prev) &&
      !/^#{1,6}\s/.test(prev) &&
      !/^---/.test(prev);

    if (canJoinWithPrev) {
      merged[merged.length - 1] = `${prev} ${trimmed}`;
    } else {
      merged.push(trimmed);
    }
  }

  return merged.join('\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * Executes the complete 5-Stage BayanPDF Arabic Text Repair Pipeline.
 */
export function runArabicRepairPipeline(
  rawText: string,
  options: ArabicRepairOptions = DEFAULT_ARABIC_REPAIR_OPTIONS,
): ArabicRepairResult {
  const normalizedNewlines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const stage1 = stripInvisibleControlChars(normalizedNewlines);
  const rawLines = stage1.split('\n');

  let spacedWordsRejoined = 0;
  let presentationFormsNormalized = 0;
  let ltrRunsPreserved = 0;
  let linesReversed = 0;

  // Stage 2 per line + Stage 3 scoring
  const stage2Lines: string[] = [];
  const scores: number[] = [];

  for (const line of rawLines) {
    let working = line;
    if (options.rejoinSpacedLetters) {
      const r = rejoinSpacedArabicLetters(working);
      working = r.text;
      spacedWordsRejoined += r.rejoinedCount;
    }
    stage2Lines.push(working);
    scores.push(scoreLineReversal(working));
  }

  const totalScore = scores.reduce((acc, s) => acc + s, 0);
  const consensusReversed = totalScore > 0;

  const repairedLines: string[] = [];
  const lineDiffs: ArabicLineDiff[] = [];

  for (let i = 0; i < stage2Lines.length; i += 1) {
    const beforeLine = rawLines[i] ?? '';
    let working = stage2Lines[i] ?? '';
    const lineScore = scores[i] ?? 0;

    const shouldReverse =
      ARABIC_LETTER_REGEX.test(working) &&
      (options.directionMode === 'force-reverse' ||
        (options.directionMode === 'auto' && (lineScore > 0 || (lineScore === 0 && consensusReversed))));

    if (shouldReverse) {
      const rev = reverseArabicLineBiDiSafe(working);
      working = rev.text;
      ltrRunsPreserved += rev.ltrPreserved;
      linesReversed += 1;
    }

    const pfMatches = working.match(PRESENTATION_FORM_REGEX);
    if (pfMatches !== null) presentationFormsNormalized += pfMatches.length;
    working = repairAppleLigatureTranspositions(repairReversedArabicYears(working.normalize('NFKC')));

    // Stage 5: Typographic cleanup
    if (options.stripTatweel) {
      working = working.replace(/\u0640+/g, '');
    }
    if (options.cleanPunctuationSpacing) {
      working = working
        .replace(/\s+([،؛؟.!])/g, '$1')
        .replace(/([،؛؟])(?=[^\s\n»")\]])/g, '$1 ')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
    }
    working = unifyNumerals(working, options.numeralMode);

    repairedLines.push(working);
    lineDiffs.push({
      lineNumber: i + 1,
      before: beforeLine,
      after: working,
      wasReversed: shouldReverse,
      changed: beforeLine !== working,
    });
  }

  let finalText = repairedLines.join('\n');
  if (options.mergeBrokenParagraphs) {
    finalText = smartMergeArabicParagraphs(finalText);
  }

  const lowConfidenceLines: number[] = [];
  rawLines.forEach((ln, idx) => {
    if (isLowConfidenceArabicLine(ln)) lowConfidenceLines.push(idx + 1);
  });

  return {
    repairedText: persianDigits(finalText),
    diagnostics: {
      linesProcessed: rawLines.length,
      linesReversed,
      presentationFormsNormalized,
      spacedWordsRejoined,
      ltrRunsPreserved,
      consensusReversed,
      ...(lowConfidenceLines.length > 0 ? { lowConfidenceLines } : {}),
    },
    lineDiffs,
  };
}

export const BAYAN_BROKEN_FIXTURES: readonly {
  readonly id: string;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly sample: string;
}[] = [
  {
    id: 'reversed-bidi',
    labelAr: 'نص معكوس مع إنجليزي وأرقام ورابط',
    labelEn: 'Reversed Arabic + English + URL + Numbers',
    sample: [
      'ةيبرعلا ةغللا يف PDF تافلم حالصإ ريرقت',
      '2026 ماعل 99.8% ةقدب https://jssrom.github.io عقوملا ربع',
      '(PDFToolbox-WASM) جمانربلا مادختساب',
    ].join('\n'),
  },
  {
    id: 'spaced-presentation',
    labelAr: 'حروف متباعدة وأشكال عرض مفككة',
    labelEn: 'Spaced-Out Letters + Presentation Forms',
    sample: [
      'ت ق ر ي ر  ا ل أ د ا ء  ا ل س ن و ي',
      '\uFEE3\uFEAE\uFEA3\uFE92\uFE8E \uFE91\uFE8E\uFEDF\uFECC\uFE8E\uFEDF\uFEE1',
    ].join('\n'),
  },
];

export const BAYAN_MARKDOWN_TEMPLATES: readonly {
  readonly id: string;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly content: string;
}[] = [
  {
    id: 'academic-study',
    labelAr: 'دراسة أكاديمية',
    labelEn: 'Academic Study',
    content: `# عنوان الدراسة الأكاديمية

[TOC]

## ١. الملخص التنفيذي
تتناول هذه الدراسة تطوير منظومة محلية لمعالجة المستندات العربية دون الحاجة لرفع البيانات إلى أي خادم خارجي.

> [!ملاحظة] جميع المعالجات تتم داخل المتصفح بنسبة 100% مع الحفاظ الكامل على الخصوصية والتشكيل العربي.

## ٢. جدول المقارنة
| المعيار | الحلول السحابية | BayanPDF المحلي |
| --- | --- | --- |
| الخصوصية | رفع لخوادم خارجية | محلي 100% داخل الجهاز |
| العمل دون إنترنت | غير متاح | متاح بالكامل (Offline) |
| دقة النص العربي | تقطّع وعكس متكرر | نص متجه قابل للبحث والنسخ |

## ٣. المعادلة والخوارزمية
$$E = m c^2$$

\`\`\`ts
const repaired = runArabicRepairPipeline(rawText);
console.info(repaired.diagnostics.linesReversed);
\`\`\`

---pagebreak---

## ٤. التوصيات والخاتمة
- اعتماد الخطوط العربية المتجهة مع ارتفاع سطر مريح (1.75) لمنع قص التشكيل.
- تفعيل التحقق التلقائي من اتجاه السطور المختلطة.`,
  },
  {
    id: 'executive-report',
    labelAr: 'تقرير تنفيذي',
    labelEn: 'Executive Report',
    content: `# التقرير التنفيذي الربع سنوي — 2026

## أبرز الإنجازات
- خفض زمن معالجة الوثائق الرسمية بنسبة **64%**.
- إلغاء الاعتماد على الخوادم الخارجية بالكامل.

> [!تنبيه] هذا التقرير سري ومخصص للاستخدام الداخلي فقط.

## مؤشرات الأداء الرئيسية (KPIs)
| المؤشر | المستهدف | الفعلي | الحالة |
| --- | --- | --- | --- |
| زمن الاستجابة | < 2 ثانية | 0.8 ثانية | ممتاز |
| نسبة الخصوصية | 100% محلي | 100% محلي | مطابق |`,
  },
  {
    id: 'technical-guide',
    labelAr: 'دليل تقني',
    labelEn: 'Technical Guide',
    content: `# الدليل التقني السريع (RTL + LTR)

## التثبيت والتشغيل المحلي
يمكن تشغيل المشروع محلياً باستخدام الأوامر التالية:

\`\`\`bash
npm install
npm run dev
npm run build
\`\`\`

> [!ملاحظة] يتم عزل كتل الأكواد البرمجية تلقائياً باتجاه \`LTR\` لسهولة القراءة والنسخ.`,
  },
];
