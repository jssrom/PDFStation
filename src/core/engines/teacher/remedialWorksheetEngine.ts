import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import type { SavedBankQuestion } from '../../types.teacher';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { containsArabicScript, getLocalIsoDate, prepareArabicPdfText, sanitizeFileName, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { OmrMissedQuestionStat } from '../../utils/top10UpgradesUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface RemedialWorksheetInput {
  readonly title: string;
  readonly courseCode: string;
  readonly lowestQuestions: readonly OmrMissedQuestionStat[];
  readonly questionBank: readonly SavedBankQuestion[];
  readonly direction: 'rtl' | 'ltr';
  readonly includeAnswerKeyPage: boolean;
  readonly arabicFontBytes?: ArrayBuffer;
}

/**
 * Top 10 #6: Automatically assembles a targeted Remedial Revision Worksheet PDF
 * from the 3 lowest-scoring OMR questions matched against the teacher's Question Bank.
 */
export async function generateRemedialWorksheetPdf(
  input: RemedialWorksheetInput,
): Promise<{
  readonly artifact: OutputArtifact;
  readonly matchedCount: number;
  readonly selectedQuestionNumbers: readonly number[];
}> {
  if (input.lowestQuestions.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No missed OMR questions were detected to build a remedial worksheet.');
  }

  const doc = await PDFDocument.create();
  const hasFont = input.arabicFontBytes !== undefined && input.arabicFontBytes.byteLength > 0;
  let regular: PDFFont;
  let bold: PDFFont;
  if (input.arabicFontBytes !== undefined && input.arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(input.arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const isRtl = input.direction === 'rtl';
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 44;

  const drawSmart = async (
    targetPage: ReturnType<PDFDocument['addPage']>,
    text: string,
    yPos: number,
    size: number,
    isBold: boolean,
    colorHex: string,
    colorRgb: ReturnType<typeof rgb>,
  ): Promise<void> => {
    const dir: 'rtl' | 'ltr' = isRtl || containsArabicScript(text) ? 'rtl' : 'ltr';
    if (containsArabicScript(text) && !hasFont) {
      const ok = await drawArabicCanvasFallback(doc, targetPage, text, {
        anchorX: dir === 'rtl' ? width - margin : margin,
        baselineY: yPos,
        fontSizePt: size,
        colorHex,
        align: dir === 'rtl' ? 'right' : 'left',
        bold: isBold,
        maxWidthPt: width - margin * 2,
      });
      if (ok) return;
    }
    const font = isBold ? bold : regular;
    const safe = hasFont ? prepareArabicPdfText(text) : sanitizeForWinAnsi(text);
    const w = measureBiDiTextWidth(safe, font, size, dir);
    drawBiDiText(targetPage, safe, {
      x: dir === 'rtl' ? Math.max(margin, width - margin - w) : margin,
      y: yPos,
      size,
      font,
      color: colorRgb,
      baseDir: dir,
    });
  };

  // Header band
  page.drawRectangle({ x: 0, y: height - 88, width, height: 88, color: rgb(0.07, 0.13, 0.24) });
  await drawSmart(
    page,
    input.title.trim() || (isRtl ? 'ورقة مراجعة علاجية — أكثر الأسئلة خطأً في الصف' : 'Targeted Remedial Revision Worksheet'),
    height - 40,
    17,
    true,
    '#ffffff',
    rgb(1, 1, 1),
  );
  await drawSmart(
    page,
    `${input.courseCode || 'Class'} · ${getLocalIsoDate()} · ${isRtl ? 'مبني تلقائياً من نتائج OMR' : 'Auto-built from lowest-scoring OMR items'}`,
    height - 66,
    10.5,
    false,
    '#69decf',
    rgb(0.41, 0.87, 0.81),
  );

  // Student info strip
  let y = height - 118;
  await drawSmart(
    page,
    isRtl ? 'اسم الطالب: ________________________________    الشعبة: ____________' : 'Student Name: ______________________________    Section: __________',
    y,
    11,
    false,
    '#0f172a',
    rgb(0.1, 0.15, 0.22),
  );
  y -= 30;

  let matchedCount = 0;
  const answerRows: string[] = [];

  for (let i = 0; i < input.lowestQuestions.length; i += 1) {
    const stat = input.lowestQuestions[i];
    if (stat === undefined) continue;
    const bankItem = input.questionBank[stat.questionNumber1 - 1];
    if (bankItem !== undefined) matchedCount += 1;

    const headerLine = isRtl
      ? `سؤال المراجعة #${String(i + 1)} (الأصل: سؤال ${String(stat.questionNumber1)} — نسبة الخطأ ${String(stat.missRatePercent)}%)`
      : `Revision Q${String(i + 1)} (Original Exam Q${String(stat.questionNumber1)} — ${String(stat.missRatePercent)}% class miss rate)`;
    await drawSmart(page, headerLine, y, 12, true, '#00695f', rgb(0, 0.41, 0.37));
    y -= 20;

    const prompt =
      bankItem !== undefined
        ? `[${bankItem.topic} · ${String(bankItem.points)} pts] ${bankItem.promptText}`
        : isRtl
          ? `أعد حل السؤال رقم ${String(stat.questionNumber1)} من الاختبار مع توضيح خطوات الحل كاملة.`
          : `Re-solve Exam Question #${String(stat.questionNumber1)} showing all intermediate steps clearly.`;
    await drawSmart(page, prompt.slice(0, 140), y, 11, false, '#0f172a', rgb(0.1, 0.14, 0.2));
    y -= 24;

    // 4 ruled answer lines per remedial question
    for (let ln = 0; ln < 4; ln += 1) {
      if (y < 60) break;
      page.drawLine({
        start: { x: margin, y },
        end: { x: width - margin, y },
        thickness: 0.6,
        color: rgb(0.75, 0.8, 0.86),
      });
      y -= 22;
    }
    y -= 14;

    answerRows.push(
      `Q${String(stat.questionNumber1)} (${String(stat.missRatePercent)}% missed): ${bankItem?.answerKey || 'See teacher model key'}`,
    );
  }

  if (input.includeAnswerKeyPage && answerRows.length > 0) {
    const keyPage = doc.addPage(PageSizes.A4);
    await drawSmart(
      keyPage,
      isRtl ? 'مفتاح الإجابة لورقة المراجعة العلاجية (للمعلم)' : 'Remedial Worksheet — Teacher Model Key',
      height - 52,
      15,
      true,
      '#0f172a',
      rgb(0.08, 0.14, 0.24),
    );
    let ky = height - 90;
    for (const row of answerRows) {
      await drawSmart(keyPage, row, ky, 11, false, '#0f172a', rgb(0.1, 0.15, 0.22));
      ky -= 24;
    }
  }

  const saved = await savePdfClean(doc);
  return {
    matchedCount,
    selectedQuestionNumbers: input.lowestQuestions.map((q) => q.questionNumber1),
    artifact: {
      fileName: sanitizeFileName(`remedial-worksheet-${input.courseCode || 'class'}`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}
