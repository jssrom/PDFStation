import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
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

export interface VivaBriefPassageItem {
  readonly pageNumber1: number;
  readonly passageExcerpt: string;
  readonly question: string;
  readonly privateExaminerNote: string;
}

export interface VivaBriefInput {
  readonly thesisTitle: string;
  readonly candidateLabel: string;
  readonly items: readonly VivaBriefPassageItem[];
  readonly direction: 'rtl' | 'ltr';
  readonly arabicFontBytes?: ArrayBuffer;
}

async function renderSingleVivaBriefPdf(
  input: VivaBriefInput,
  mode: 'examiner-private' | 'candidate-clean',
): Promise<OutputArtifact> {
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

  const isExaminer = mode === 'examiner-private';
  const isRtl = input.direction === 'rtl';
  let page = doc.addPage(PageSizes.A4);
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
  page.drawRectangle({
    x: 0,
    y: height - 86,
    width,
    height: 86,
    color: isExaminer ? rgb(0.1, 0.12, 0.28) : rgb(0.15, 0.29, 0.87),
  });
  await drawSmart(
    page,
    isExaminer
      ? (isRtl ? 'ملف المناقشة — نسخة الممتحن الخاصة (سرّي)' : 'Viva Brief — Private Examiner Copy')
      : (isRtl ? 'ملف المناقشة — نسخة الطالب النظيفة' : 'Viva Brief — Clean Candidate Copy'),
    height - 38,
    16,
    true,
    '#ffffff',
    rgb(1, 1, 1),
  );
  await drawSmart(
    page,
    `${input.thesisTitle || 'Thesis Viva'} · ${input.candidateLabel || 'Candidate'} · ${getLocalIsoDate()}`,
    height - 64,
    10,
    false,
    '#d8e2ff',
    rgb(0.85, 0.89, 1),
  );

  let y = height - 116;
  for (let i = 0; i < input.items.length; i += 1) {
    const item = input.items[i];
    if (item === undefined) continue;
    const needed = isExaminer ? 156 : 86;
    if (y - needed < 48) {
      page = doc.addPage(PageSizes.A4);
      y = height - 52;
    }

    await drawSmart(
      page,
      `${isRtl ? 'مقطع' : 'Passage'} #${String(i + 1)} (${isRtl ? 'ص' : 'p.'} ${String(item.pageNumber1)})`,
      y,
      11.5,
      true,
      '#6835df',
      rgb(0.41, 0.21, 0.87),
    );
    y -= 18;
    await drawSmart(page, `"${item.passageExcerpt.slice(0, 140)}"`, y, 10, false, '#191b39', rgb(0.1, 0.11, 0.22));
    y -= 20;
    await drawSmart(page, `${isRtl ? 'السؤال:' : 'Question:'} ${item.question.slice(0, 140)}`, y, 10.5, true, '#191b39', rgb(0.1, 0.11, 0.22));
    y -= 20;

    if (isExaminer) {
      if (item.privateExaminerNote.trim().length > 0) {
        await drawSmart(
          page,
          `${isRtl ? 'ملاحظة الممتحن الخاصة:' : 'Examiner Private Note:'} ${item.privateExaminerNote.slice(0, 140)}`,
          y,
          9.5,
          false,
          '#b45309',
          rgb(0.7, 0.33, 0.04),
        );
        y -= 18;
      }
      // Ruled writing space for live viva notes
      for (let ln = 0; ln < 3; ln += 1) {
        page.drawLine({
          start: { x: margin, y },
          end: { x: width - margin, y },
          thickness: 0.55,
          color: rgb(0.78, 0.82, 0.9),
        });
        y -= 18;
      }
    }
    y -= 12;
  }

  const saved = await savePdfClean(doc);
  return {
    fileName: sanitizeFileName(isExaminer ? 'viva-examiner-private' : 'viva-candidate-clean', '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

/**
 * Roadmap #13: Generates both a Private Examiner Copy (with private rubric hints & ruled note lines)
 * and a Clean Candidate Copy (passages & questions only, zero examiner private notes).
 */
export async function generateVivaBriefPair(
  input: VivaBriefInput,
): Promise<{
  readonly examinerArtifact: OutputArtifact;
  readonly candidateArtifact: OutputArtifact;
}> {
  if (input.items.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one viva passage and question first.');
  }
  const [examinerArtifact, candidateArtifact] = await Promise.all([
    renderSingleVivaBriefPdf(input, 'examiner-private'),
    renderSingleVivaBriefPdf(input, 'candidate-clean'),
  ]);
  return { examinerArtifact, candidateArtifact };
}
