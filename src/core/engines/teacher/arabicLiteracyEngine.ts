import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { type OutputArtifact } from '../../types';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import { cleanArabicExtractedText } from '../arabic/arabicTextCore';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * 5. Teacher #1: Arabic Handwriting Practice Sheets (4 Contextual Forms + Guide Lines)
 * ============================================================================ */

export interface ArabicLetterFourForms {
  readonly base: string;
  readonly isolated: string;
  readonly initial: string;
  readonly medial: string;
  readonly final: string;
}

const NON_LEFT_JOINERS = new Set(['ا', 'أ', 'إ', 'آ', 'د', 'ذ', 'ر', 'ز', 'و', 'ؤ', 'ة', 'ى']);

export function buildArabicLetterFourForms(letter: string): ArabicLetterFourForms {
  const ch = letter.trim().slice(0, 1);
  if (ch.length === 0) {
    return { base: '', isolated: '', initial: '', medial: '', final: '' };
  }
  const tatweel = '\u0640';
  const nonLeft = NON_LEFT_JOINERS.has(ch);
  return {
    base: ch,
    isolated: ch,
    initial: nonLeft ? ch : `${ch}${tatweel}`,
    medial: nonLeft ? `${tatweel}${ch}` : `${tatweel}${ch}${tatweel}`,
    final: `${tatweel}${ch}`,
  };
}

export async function generateArabicHandwritingSheetPdf(options: {
  readonly wordsOrLetters: readonly string[];
  readonly scriptStyle: 'naskh' | 'ruqah';
  readonly title?: string;
  readonly arabicFontBytes?: ArrayBuffer;
}): Promise<OutputArtifact> {
  const doc = await PDFDocument.create();
  const resolvedFont = await resolveDefaultArabicFontBytes(options.arabicFontBytes);
  let font: PDFFont;
  let hasUnicode = false;
  if (resolvedFont !== null && resolvedFont.byteLength > 0) {
    doc.registerFontkit(fontkit);
    font = await doc.embedFont(new Uint8Array(resolvedFont), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    hasUnicode = true;
  } else {
    font = await doc.embedFont(StandardFonts.Helvetica);
  }

  const items = options.wordsOrLetters.map((s) => s.trim()).filter((s) => s.length > 0);
  const targets = items.length > 0 ? items : ['ب', 'ت', 'س', 'ع', 'م', 'مدرسة'];
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 42;
  const headerText =
    options.title?.trim() ||
    (options.scriptStyle === 'ruqah'
      ? 'ورقة تدريب الخط العربي — الرقعة'
      : 'ورقة تدريب الخط العربي — النسخ');

  if (hasUnicode) {
    const safeTitle = prepareArabicPdfText(headerText);
    const tw = measureBiDiTextWidth(safeTitle, font, 16, 'rtl');
    drawBiDiText(page, safeTitle, {
      x: Math.max(margin, width - margin - tw),
      y: height - 48,
      size: 16,
      font,
      color: rgb(0.1, 0.14, 0.35),
      baseDir: 'rtl',
    });
  } else {
    page.drawText(sanitizeForWinAnsi(headerText) || 'Arabic Handwriting Practice Sheet', {
      x: margin,
      y: height - 48,
      size: 15,
      font,
      color: rgb(0.1, 0.14, 0.35),
    });
  }

  let cursorY = height - 92;
  const rowHeight = 82;

  for (const item of targets.slice(0, 8)) {
    if (cursorY < 76) break;
    page.drawLine({
      start: { x: margin, y: cursorY + 24 },
      end: { x: width - margin, y: cursorY + 24 },
      thickness: 0.5,
      color: rgb(0.75, 0.82, 0.92),
      dashArray: [3, 3],
    });
    page.drawLine({
      start: { x: margin, y: cursorY },
      end: { x: width - margin, y: cursorY },
      thickness: 0.9,
      color: rgb(0.42, 0.52, 0.68),
    });
    page.drawLine({
      start: { x: margin, y: cursorY - 14 },
      end: { x: width - margin, y: cursorY - 14 },
      thickness: 0.5,
      color: rgb(0.82, 0.86, 0.92),
      dashArray: [2, 3],
    });

    const isSingleArabic = Array.from(item).length === 1 && containsArabicScript(item);
    const forms = isSingleArabic ? buildArabicLetterFourForms(item) : null;
    const sampleColumns =
      forms !== null
        ? [forms.isolated, forms.initial, forms.medial, forms.final, forms.isolated, forms.final]
        : [item, item, item, item];

    const colSpan = (width - margin * 2) / sampleColumns.length;
    sampleColumns.forEach((txt, cIdx) => {
      const colRightX = width - margin - cIdx * colSpan;
      const isModel = cIdx === 0;
      const traceColor = isModel ? rgb(0.12, 0.14, 0.22) : rgb(0.72, 0.76, 0.82);
      const drawTxt = hasUnicode ? prepareArabicPdfText(txt) : sanitizeForWinAnsi(txt);
      if (drawTxt.length > 0) {
        const wTxt = measureBiDiTextWidth(drawTxt, font, 22, 'rtl');
        drawBiDiText(page, drawTxt, {
          x: Math.max(margin, colRightX - wTxt - 8),
          y: cursorY + 4,
          size: 22,
          font,
          color: traceColor,
          baseDir: 'rtl',
        });
      }
    });

    cursorY -= rowHeight;
  }

  const saved = await savePdfClean(doc);
  return {
    fileName: sanitizeFileName(`arabic-handwriting-${options.scriptStyle}`, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

/* ============================================================================
 * 6. Teacher #2: Arabic Passage Reading-Level Meter
 * ============================================================================ */

export interface ArabicReadabilityReport {
  readonly wordCount: number;
  readonly sentenceCount: number;
  readonly avgSentenceLengthWords: number;
  readonly avgWordLengthChars: number;
  readonly longOrRareWordRatioPct: number;
  readonly level: 'easy' | 'medium' | 'hard';
  readonly levelLabelAr: string;
  readonly levelLabelEn: string;
  readonly recommendedGradeAr: string;
  readonly recommendedGradeEn: string;
}

const COMMON_ARABIC_CORE = new Set([
  'في',
  'من',
  'على',
  'الى',
  'إلى',
  'عن',
  'ان',
  'أن',
  'كان',
  'كانت',
  'هذا',
  'هذه',
  'التي',
  'الذي',
  'مع',
  'ما',
  'لا',
  'هو',
  'هي',
  'كل',
  'بعد',
  'قبل',
  'بين',
  'عند',
  'ثم',
  'أو',
  'او',
  'قد',
  'لم',
  'لن',
  'حتى',
  'منذ',
  'حيث',
  'كما',
  'لكن',
  'ذلك',
  'تلك',
  'هنا',
  'هناك',
  'اليوم',
  'المدرسة',
  'الطالب',
]);

export function analyzeArabicPassageReadability(rawPassage: string): ArabicReadabilityReport {
  const cleaned = cleanArabicExtractedText(rawPassage, {
    autoFixOrder: true,
    preserveLineBreaks: true,
  });
  const sentences = cleaned
    .split(/[.؟!\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const words = cleaned
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .split(/\s+/)
    .map((w) => w.replace(/[^\u0621-\u064A\u066E-\u06D3\u06FA-\u06FCA-Za-z]/g, ''))
    .filter((w) => w.length > 0);

  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);
  const avgSentenceLengthWords = Number((wordCount / sentenceCount).toFixed(1));
  const totalChars = words.reduce((acc, w) => acc + Array.from(w).length, 0);
  const avgWordLengthChars = wordCount > 0 ? Number((totalChars / wordCount).toFixed(2)) : 0;

  const longOrRare = words.filter((w) => {
    const norm = w.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
    return Array.from(norm).length >= 7 && !COMMON_ARABIC_CORE.has(norm);
  }).length;
  const longOrRareWordRatioPct = wordCount > 0 ? Math.round((longOrRare / wordCount) * 100) : 0;

  const score =
    avgSentenceLengthWords * 0.45 + avgWordLengthChars * 2.2 + longOrRareWordRatioPct * 0.25;
  const level: 'easy' | 'medium' | 'hard' = score < 16 ? 'easy' : score < 24 ? 'medium' : 'hard';

  return {
    wordCount,
    sentenceCount,
    avgSentenceLengthWords,
    avgWordLengthChars,
    longOrRareWordRatioPct,
    level,
    levelLabelAr: level === 'easy' ? 'سهل' : level === 'medium' ? 'متوسط' : 'متقدم / صعب',
    levelLabelEn: level === 'easy' ? 'Easy' : level === 'medium' ? 'Medium' : 'Hard / Advanced',
    recommendedGradeAr:
      level === 'easy' ? 'الصفوف 1–4' : level === 'medium' ? 'الصفوف 5–9' : 'الصفوف 10–12 والجامعة',
    recommendedGradeEn:
      level === 'easy'
        ? 'Grades 1–4'
        : level === 'medium'
          ? 'Grades 5–9'
          : 'Grades 10–12 & University',
  };
}
