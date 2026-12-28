import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import {
  auditExamFormsBalance,
  type ExamFormAuditInput,
  type ExamFormAuditQuestion,
  type ExamFormProfile,
  type ExamFormsBalanceReport,
} from '../../utils/examBalanceAudit';

export {
  auditExamFormsBalance,
  type ExamFormAuditInput,
  type ExamFormAuditQuestion,
  type ExamFormProfile,
  type ExamFormsBalanceReport,
};
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { containsArabicScript, getLocalIsoDate, prepareArabicPdfText, sanitizeFileName, sanitizeForWinAnsi } from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface ParentFollowUpInput {
  readonly schoolName: string;
  readonly studentName: string;
  readonly studentId: string;
  readonly subject: string;
  readonly scoreLabel: string;
  readonly skillExamples: readonly string[];
  readonly homePracticeStep: string;
  readonly teacherNote: string;
  readonly language: 'ar' | 'en';
  readonly dateText?: string;
  readonly otherClassStudentNames?: readonly string[];
  readonly arabicFontBytes?: ArrayBuffer;
}

const PEER_RANK_LINE_RX =
  /(?:class\s+rank|rank\s*#?\s*\d+|percentile|peer\s+rank|class\s+average|الترتيب\s+على\s+الصف|ترتيب\s+الزملاء|ترتيب\s+الطالب|المركز\s+الأول|المتوسط\s+الصفي)/i;

/**
 * Suggestion 10 (Parent Follow-up Privacy Guard): Explicitly removes peer-ranking phrases
 * and throws if another student's name leaks into an individual parent follow-up message.
 */
export function sanitizeParentSheetAgainstPeerLeak(
  rawLines: readonly string[],
  targetStudentName: string,
  otherClassStudentNames: readonly string[] = [],
): { readonly cleanLines: readonly string[]; readonly strippedPeerRankLines: number } {
  const cleanLines: string[] = [];
  let strippedPeerRankLines = 0;
  const targetNorm = targetStudentName.trim().toLowerCase();
  const forbiddenNames = otherClassStudentNames
    .map((n) => n.trim())
    .filter((n) => n.length >= 2 && n.toLowerCase() !== targetNorm);

  for (const line of rawLines) {
    if (PEER_RANK_LINE_RX.test(line)) {
      strippedPeerRankLines += 1;
      continue;
    }
    for (const peer of forbiddenNames) {
      if (line.toLowerCase().includes(peer.toLowerCase())) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `Privacy guard blocked export: another student's name ("${peer}") appeared in ${targetStudentName}'s individual parent follow-up sheet.`,
        );
      }
    }
    cleanLines.push(line);
  }
  return { cleanLines, strippedPeerRankLines };
}

/**
 * Suggestion 10: Generates a single-student Parent Follow-up Sheet (PDF + TXT message)
 * with skill examples and one concrete home practice step, guaranteeing zero peer rankings
 * or other students' data appear anywhere in the exported artifacts.
 */
export async function executeParentFollowUpSheet(
  input: ParentFollowUpInput,
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly plainTextSummary: string;
  readonly strippedPeerRankLines: number;
}> {
  const studentName = input.studentName.trim();
  if (studentName.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Enter the student name first.');
  }

  const isAr = input.language === 'ar';
  const dateStr = input.dateText?.trim() || getLocalIsoDate();
  const rawBodyLines = [
    isAr ? `المدرسة / المؤسسة: ${input.schoolName || 'المدرسة'}` : `School: ${input.schoolName || 'School'}`,
    isAr ? `تقرير متابعة فردي لولي الأمر — التاريخ: ${dateStr}` : `Individual Parent Follow-Up Sheet — Date: ${dateStr}`,
    isAr ? `الطالب: ${studentName} (${input.studentId || '—'})` : `Student: ${studentName} (ID: ${input.studentId || '—'})`,
    isAr ? `المادة: ${input.subject || '—'} · النتيجة: ${input.scoreLabel || '—'}` : `Subject: ${input.subject || '—'} · Result: ${input.scoreLabel || '—'}`,
    ...input.skillExamples.map((ex, i) => (isAr ? `مهارة ${String(i + 1)}: ${ex}` : `Skill example ${String(i + 1)}: ${ex}`)),
    isAr ? `خطوة التدريب المنزلي المقترحة: ${input.homePracticeStep || 'مراجعة الأمثلة المحلولة لمدة 15 دقيقة يومياً'}` : `Home practice step: ${input.homePracticeStep || 'Review worked examples together for 15 minutes daily.'}`,
    ...(input.teacherNote.trim().length > 0 ? [isAr ? `ملاحظة المعلم: ${input.teacherNote.trim()}` : `Teacher note: ${input.teacherNote.trim()}`] : []),
  ];

  const { cleanLines, strippedPeerRankLines } = sanitizeParentSheetAgainstPeerLeak(
    rawBodyLines,
    studentName,
    input.otherClassStudentNames ?? [],
  );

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

  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 48;

  // Header band
  page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: rgb(0.07, 0.13, 0.24) });

  const drawSmartLine = async (
    text: string,
    yPos: number,
    size: number,
    isTitle: boolean,
    colorHex: string,
    colorRgb: ReturnType<typeof rgb>,
  ): Promise<void> => {
    const dir: 'rtl' | 'ltr' = isAr || containsArabicScript(text) ? 'rtl' : 'ltr';
    if (containsArabicScript(text) && !hasFont) {
      const ok = await drawArabicCanvasFallback(doc, page, text, {
        anchorX: dir === 'rtl' ? width - margin : margin,
        baselineY: yPos,
        fontSizePt: size,
        colorHex,
        align: dir === 'rtl' ? 'right' : 'left',
        bold: isTitle,
        maxWidthPt: width - margin * 2,
      });
      if (ok) return;
    }
    const font = isTitle ? bold : regular;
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

  await drawSmartLine(
    cleanLines[0] ?? (isAr ? 'متابعة ولي الأمر' : 'Parent Follow-Up'),
    height - 44,
    18,
    true,
    '#ffffff',
    rgb(1, 1, 1),
  );
  await drawSmartLine(
    cleanLines[1] ?? '',
    height - 72,
    11,
    false,
    '#69decf',
    rgb(0.41, 0.87, 0.81),
  );

  let y = height - 134;
  for (let i = 2; i < cleanLines.length; i += 1) {
    const line = cleanLines[i];
    if (line === undefined) continue;
    await drawSmartLine(line, y, i <= 3 ? 13 : 11.5, i <= 3, '#0f172a', rgb(0.08, 0.12, 0.18));
    y -= i <= 3 ? 28 : 24;
  }

  // Footer privacy guarantee
  await drawSmartLine(
    isAr
      ? 'ملاحظة خصوصية: هذا التقرير مخصص لولي أمر هذا الطالب فقط ولا يحتوي على ترتيب أو بيانات أي طالب آخر.'
      : 'Privacy note: Individual student follow-up only — peer rankings and other students’ data are excluded.',
    44,
    9,
    false,
    '#475569',
    rgb(0.32, 0.4, 0.48),
  );

  const savedPdf = await savePdfClean(doc);
  const plainTextSummary = cleanLines.join('\n');
  const txtBytes = new TextEncoder().encode(`\uFEFF${plainTextSummary}`);
  const safeBase = sanitizeFileName(`parent-followup-${studentName}`, '');

  return {
    plainTextSummary,
    strippedPeerRankLines,
    artifacts: [
      {
        fileName: `${safeBase}.pdf`,
        mimeType: 'application/pdf',
        byteLength: savedPdf.byteLength,
        buffer: toIndependentBuffer(savedPdf),
      },
      {
        fileName: `${safeBase}.txt`,
        mimeType: 'text/plain',
        byteLength: txtBytes.byteLength,
        buffer: toIndependentBuffer(txtBytes),
      },
    ],
  };
}
