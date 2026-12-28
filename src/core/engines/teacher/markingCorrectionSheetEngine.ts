import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { OutputArtifact } from '../../types';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { type MarkingChangeSimulation } from '../../utils/everydayAndClassroomUtils';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Roadmap #10 (Teachers): Dated Marking Correction Sheet PDF
 * ============================================================================ */

export async function exportMarkingChangeCorrectionSheetPdf(
  simulation: MarkingChangeSimulation,
  teacherReason: string,
  courseName: string,
  direction: 'rtl' | 'ltr',
  arabicFontBytes?: ArrayBuffer,
): Promise<OutputArtifact> {
  const doc = await PDFDocument.create();
  const hasFont = arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0;
  let regular: PDFFont;
  let bold: PDFFont;
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 44;
  const isRtl = direction === 'rtl';

  const drawSmart = async (
    text: string,
    yPos: number,
    size: number,
    isBold: boolean,
    colorHex: string,
    colorRgb: ReturnType<typeof rgb>,
  ): Promise<void> => {
    const dir: 'rtl' | 'ltr' = isRtl || containsArabicScript(text) ? 'rtl' : 'ltr';
    if (containsArabicScript(text) && !hasFont) {
      const ok = await drawArabicCanvasFallback(doc, page, text, {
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
    drawBiDiText(page, safe, {
      x: dir === 'rtl' ? Math.max(margin, width - margin - w) : margin,
      y: yPos,
      size,
      font,
      color: colorRgb,
      baseDir: dir,
    });
  };

  page.drawRectangle({ x: 0, y: height - 84, width, height: 84, color: rgb(0.06, 0.08, 0.17) });
  await drawSmart(
    isRtl ? 'كشف تعديل التصحيح المعتمد' : 'Dated Marking Correction Sheet',
    height - 38,
    16,
    true,
    '#ffffff',
    rgb(1, 1, 1),
  );
  await drawSmart(
    `${courseName || 'Course'} · ${getLocalIsoDate()} · Q${String(simulation.questionNumber1)} (${simulation.officialKey} + ${simulation.additionalAcceptedChoice})`,
    height - 62,
    10,
    false,
    '#a2bcff',
    rgb(0.64, 0.74, 1),
  );

  let y = height - 114;
  await drawSmart(
    `${isRtl ? 'سبب تعديل المعلم:' : 'Teacher Reason:'} ${teacherReason.trim() || 'Accepted second valid answer'}`,
    y,
    11,
    true,
    '#191b39',
    rgb(0.1, 0.11, 0.22),
  );
  y -= 24;
  await drawSmart(
    isRtl
      ? `الطلاب المتأثرون: ${String(simulation.affectedStudents.length)} | متوسط الدرجات قبل: ${String(simulation.meanBefore)} → بعد: ${String(simulation.meanAfter)}`
      : `Affected codes: ${String(simulation.affectedStudents.length)} | Class mean: ${String(simulation.meanBefore)} -> ${String(simulation.meanAfter)} / ${String(simulation.totalQuestions)}`,
    y,
    10.5,
    false,
    '#505777',
    rgb(0.31, 0.34, 0.47),
  );
  y -= 28;

  for (const st of simulation.affectedStudents.slice(0, 26)) {
    const line = `${st.code}  |  Choice: ${st.chosenAnswer}  |  Score: ${String(st.oldScore)} -> ${String(st.newScore)} (+${String(st.delta)})`;
    await drawSmart(line, y, 10, false, '#191b39', rgb(0.1, 0.11, 0.22));
    y -= 20;
    if (y < 60) break;
  }

  const saved = await savePdfClean(doc);
  return {
    fileName: sanitizeFileName(
      `marking-correction-Q${String(simulation.questionNumber1)}-${getLocalIsoDate()}`,
      '.pdf',
    ),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}
