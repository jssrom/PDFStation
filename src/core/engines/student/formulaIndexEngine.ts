import { createAnyTextWriter } from '../../utils/anyTextWriter';
import { PDFDocument, PDFName, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import type { RedactionBox } from '../../types.campus';
import { getLocalIsoDate, sanitizeFileName } from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Roadmap #06 (Students): Build a Formula Index PDF with Original Equation Crops
 * ============================================================================ */

export interface FormulaIndexEntry {
  readonly id: string;
  readonly box: RedactionBox; // pageIndex + normalized 0..1 xRatio/yRatio/widthRatio/heightRatio
  readonly title: string;
  readonly variablesAndUnits: string;
  readonly workedExamplePage1: number | null;
}

export async function executeFormulaIndexPdf(
  sourceBuffer: ArrayBuffer,
  entries: readonly FormulaIndexEntry[],
  sheetTitle: string,
  outputFileName: string,
): Promise<{ readonly artifact: OutputArtifact; readonly entryCount: number }> {
  if (entries.length === 0) {
    throw new PdfToolboxDomainError(
      'EMPTY_PAGE_SELECTION',
      'Add at least one formula crop entry first.',
    );
  }
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), {
    updateMetadata: false,
    ignoreEncryption: true,
  });
  const srcPages = srcDoc.getPages();
  const outDoc = await PDFDocument.create();
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const reg = await outDoc.embedFont(StandardFonts.Helvetica);
  const typed = await createAnyTextWriter(outDoc, [sheetTitle, ...entries.flatMap((e) => [e.title, e.variablesAndUnits])]);

  let page = outDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 36;
  page.drawRectangle({ x: 0, y: height - 64, width, height: 64, color: rgb(0.06, 0.08, 0.17) });
  typed.write(page, sheetTitle || 'Formula & Variables Index', {
    x: margin,
    right: width - margin,
    y: height - 38,
    size: 16,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`${String(entries.length)} indexed equation(s) | Generated ${getLocalIsoDate()}`, {
    x: margin,
    y: height - 54,
    size: 9,
    font: reg,
    color: rgb(0.75, 0.8, 0.94),
  });

  let y = height - 84;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) continue;
    const cardH = 104;
    if (y - cardH < 40) {
      page = outDoc.addPage(PageSizes.A4);
      y = height - 44;
    }

    page.drawRectangle({
      x: margin,
      y: y - cardH,
      width: width - margin * 2,
      height: cardH,
      color: rgb(0.96, 0.97, 1),
      borderColor: rgb(0.84, 0.87, 0.95),
      borderWidth: 0.75,
    });

    // Embed original equation crop in left half of card
    const srcPg = srcPages[Math.max(0, Math.min(srcPages.length - 1, entry.box.pageIndex))];
    if (srcPg !== undefined) {
      if (!srcPg.node.has(PDFName.of('Contents'))) {
        srcPg.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
      }
      const { width: sw, height: sh } = srcPg.getSize();
      const left = Math.max(0, entry.box.xRatio * sw);
      const cropW = Math.max(24, entry.box.widthRatio * sw);
      const cropH = Math.max(20, entry.box.heightRatio * sh);
      const bottom = Math.max(0, sh - (entry.box.yRatio + entry.box.heightRatio) * sh);
      const cropped = await outDoc.embedPage(srcPg, {
        left,
        bottom,
        right: Math.min(sw, left + cropW),
        top: Math.min(sh, bottom + cropH),
      });
      const boxW = 210;
      const boxH = 80;
      const sc = Math.min(boxW / Math.max(1, cropped.width), boxH / Math.max(1, cropped.height));
      const dw = cropped.width * sc;
      const dh = cropped.height * sc;
      page.drawRectangle({
        x: margin + 10,
        y: y - cardH + 12,
        width: boxW,
        height: boxH,
        color: rgb(1, 1, 1),
        borderColor: rgb(0.86, 0.89, 0.95),
        borderWidth: 0.5,
      });
      page.drawPage(cropped, {
        x: margin + 10 + (boxW - dw) / 2,
        y: y - cardH + 12 + (boxH - dh) / 2,
        width: dw,
        height: dh,
      });
    }

    const metaX = margin + 232;
    typed.write(
      page,
      `${String(i + 1)}. ${entry.title || `Formula #${String(i + 1)}`}`,
      {
        x: metaX,
        right: width - margin - 10,
        y: y - 24,
        size: 11,
        font: bold,
        color: rgb(0.1, 0.11, 0.22),
      },
    );
    typed.write(
      page,
      `Variables & Units: ${entry.variablesAndUnits || '-'}`,
      {
        x: metaX,
        right: width - margin - 10,
        y: y - 46,
        size: 9.5,
        font: reg,
        color: rgb(0.24, 0.28, 0.4),
      },
    );
    const sourceLine = `Source crop: p.${String(entry.box.pageIndex + 1)}${entry.workedExamplePage1 !== null ? `  |  Worked example: p.${String(entry.workedExamplePage1)}` : ''}`;
    page.drawText(sourceLine, {
      x: metaX,
      y: y - 70,
      size: 9,
      font: bold,
      color: rgb(0.41, 0.21, 0.87),
    });

    y -= cardH + 12;
  }

  const saved = await savePdfClean(outDoc);
  return {
    entryCount: entries.length,
    artifact: {
      fileName: sanitizeFileName(outputFileName, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}
