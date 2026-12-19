import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFRadioGroup,
  PDFRawStream,
  PDFRef,
  PDFSignature,
  PDFTextField,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import type { RedactionBox } from '../../types.campus';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  compareFormEditionsForSafeRenewal,
  groupNearIdenticalDrafts,
  type DraftComparisonInput,
  type DraftGroupDiffSummary,
  type DraftPageSignal,
  type FormEditionField,
  type FormRenewalComparison,
  type MarkingChangeSimulation,
} from '../../utils/roadmapStage3Utils';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
} from '../../utils/securityUtils';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Roadmap #01: Extract AcroForm Fields & Compare Two Editions for Safe Renewal
 * ============================================================================ */

export async function extractFormEditionFields(buffer: ArrayBuffer): Promise<readonly FormEditionField[]> {
  const doc = await PDFDocument.load(new Uint8Array(buffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  let rawFields: ReturnType<ReturnType<PDFDocument['getForm']>['getFields']>;
  try {
    rawFields = doc.getForm().getFields();
  } catch {
    return [];
  }
  return rawFields.map((f) => {
    const name = f.getName();
    if (f instanceof PDFSignature) {
      return { name, label: name, kind: 'signature', value: '' };
    }
    if (f instanceof PDFCheckBox) {
      return { name, label: name, kind: 'checkbox', value: f.isChecked() ? 'true' : '' };
    }
    if (f instanceof PDFDropdown) {
      return { name, label: name, kind: 'dropdown', value: f.getSelected().join(', ') };
    }
    if (f instanceof PDFRadioGroup) {
      return { name, label: name, kind: 'radio', value: f.getSelected() ?? '' };
    }
    if (f instanceof PDFTextField) {
      return { name, label: name, kind: 'text', value: f.getText() ?? '' };
    }
    return { name, label: name, kind: 'text', value: '' };
  });
}

export async function executeSafeFormRenewal(
  oldFormBuffer: ArrayBuffer,
  newFormBuffer: ArrayBuffer,
  outputFileName: string,
): Promise<{
  readonly artifact: OutputArtifact;
  readonly comparison: FormRenewalComparison;
  readonly copiedFieldsCount: number;
}> {
  const [oldFields, newFields] = await Promise.all([
    extractFormEditionFields(oldFormBuffer),
    extractFormEditionFields(newFormBuffer),
  ]);
  const comparison = compareFormEditionsForSafeRenewal(oldFields, newFields);
  const newDoc = await PDFDocument.load(new Uint8Array(newFormBuffer), { updateMetadata: false, ignoreEncryption: true });
  const form = newDoc.getForm();
  let copiedFieldsCount = 0;

  for (const item of comparison.fields) {
    if (item.status !== 'unchanged-copyable' || item.proposedValue.trim().length === 0) continue;
    try {
      const target = form.getField(item.fieldName);
      if (target instanceof PDFTextField) {
        target.setText(item.proposedValue);
        copiedFieldsCount += 1;
      } else if (target instanceof PDFCheckBox) {
        if (item.proposedValue === 'true') target.check();
        else target.uncheck();
        copiedFieldsCount += 1;
      } else if (target instanceof PDFDropdown) {
        target.select(item.proposedValue);
        copiedFieldsCount += 1;
      } else if (target instanceof PDFRadioGroup) {
        target.select(item.proposedValue);
        copiedFieldsCount += 1;
      }
    } catch {
      // Skip non-writable or incompatible widget safely
    }
  }

  const saved = await newDoc.save({ useObjectStreams: true });
  return {
    comparison,
    copiedFieldsCount,
    artifact: {
      fileName: sanitizeFileName(outputFileName, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}

/* ============================================================================
 * Roadmap #02: Make a Wallet Copy (Phone-Sized Ticket Card + Quiet Zone + Original Ref)
 * ============================================================================ */

export interface WalletCopyInput {
  readonly pageNumber1: number;
  readonly quietZoneMm: number;
  readonly cardTitle: string;
  readonly originalFileName: string;
}

export async function executeWalletCardCopy(
  sourceBuffer: ArrayBuffer,
  input: WalletCopyInput,
): Promise<{ readonly artifact: OutputArtifact; readonly cardWidthMm: number; readonly cardHeightMm: number }> {
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { updateMetadata: false, ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  if (totalPages === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'PDF has no pages.');

  const pageIdx0 = Math.max(0, Math.min(totalPages - 1, Math.round(input.pageNumber1) - 1));
  const targetPage = srcDoc.getPage(pageIdx0);
  if (!targetPage.node.has(PDFName.of('Contents'))) {
    targetPage.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
  }
  const outDoc = await PDFDocument.create();
  const [embedded] = await outDoc.embedPdf(srcDoc, [pageIdx0]);
  if (embedded === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Failed to embed ticket page.');

  // Phone-friendly Wallet Card size: 90 mm x 150 mm
  const cardWidthMm = 90;
  const cardHeightMm = 150;
  const cardW = cardWidthMm * MM_TO_PT;
  const cardH = cardHeightMm * MM_TO_PT;
  const quietPt = Math.max(4, Math.min(14, input.quietZoneMm)) * MM_TO_PT;
  const headerH = 26;
  const footerH = 28;

  const page = outDoc.addPage([cardW, cardH]);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const reg = await outDoc.embedFont(StandardFonts.Helvetica);

  // Header strip
  page.drawRectangle({ x: 0, y: cardH - headerH, width: cardW, height: headerH, color: rgb(0.06, 0.08, 0.17) });
  page.drawText(sanitizeForWinAnsi(input.cardTitle || 'Mobile Wallet Pass').slice(0, 38), {
    x: 10,
    y: cardH - 17,
    size: 9.5,
    font: bold,
    color: rgb(1, 1, 1),
  });

  // White quiet-zone frame around the ticket/code area
  const frameX = quietPt;
  const frameY = footerH + quietPt * 0.6;
  const frameW = Math.max(40, cardW - quietPt * 2);
  const frameH = Math.max(60, cardH - headerH - footerH - quietPt * 1.4);

  page.drawRectangle({
    x: frameX - 2,
    y: frameY - 2,
    width: frameW + 4,
    height: frameH + 4,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.84, 0.87, 0.94),
    borderWidth: 0.75,
  });

  const scale = Math.min(frameW / Math.max(1, embedded.width), frameH / Math.max(1, embedded.height));
  const drawW = embedded.width * scale;
  const drawH = embedded.height * scale;
  page.drawPage(embedded, {
    x: frameX + (frameW - drawW) / 2,
    y: frameY + (frameH - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  // Footer reference to unmodified original file (never alters original)
  page.drawLine({ start: { x: 8, y: footerH }, end: { x: cardW - 8, y: footerH }, thickness: 0.5, color: rgb(0.82, 0.85, 0.92) });
  const refLine = sanitizeForWinAnsi(`Original: ${input.originalFileName} (p.${String(pageIdx0 + 1)})`);
  page.drawText(refLine.slice(0, 44), { x: 10, y: 15, size: 7, font: bold, color: rgb(0.15, 0.2, 0.35) });
  page.drawText(`Quiet zone: ${String(input.quietZoneMm)} mm | Unmodified original preserved`, {
    x: 10,
    y: 5.5,
    size: 6.5,
    font: reg,
    color: rgb(0.35, 0.4, 0.52),
  });

  const saved = await outDoc.save({ useObjectStreams: true });
  return {
    cardWidthMm,
    cardHeightMm,
    artifact: {
      fileName: sanitizeFileName(`${input.originalFileName.replace(/\.pdf$/i, '')}-wallet-card-p${String(pageIdx0 + 1)}`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}

/* ============================================================================
 * Roadmap #04: Scan Loaded PDF Drafts for Ink Annotations & Form Value Diffs
 * ============================================================================ */

export async function scanPdfDraftsForSignedCopy(
  drafts: readonly { readonly id: string; readonly fileName: string; readonly buffer: ArrayBuffer }[],
): Promise<readonly DraftGroupDiffSummary[]> {
  const inputs: DraftComparisonInput[] = [];

  for (const d of drafts) {
    const doc = await PDFDocument.load(new Uint8Array(d.buffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
    const pages = doc.getPages();
    const pageSignals: DraftPageSignal[] = [];

    for (let i = 0; i < pages.length; i += 1) {
      const pg = pages[i];
      if (pg === undefined) continue;
      let inkAnnotCount = 0;
      let filledWidgetCount = 0;
      const annots = pg.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots !== undefined) {
        for (let a = 0; a < annots.size(); a += 1) {
          const ad = annots.lookupMaybe(a, PDFDict);
          if (ad === undefined) continue;
          const st = ad.get(PDFName.of('Subtype'));
          if (st === PDFName.of('Ink') || st === PDFName.of('Stamp') || st === PDFName.of('FreeText')) {
            inkAnnotCount += 1;
          } else if (st === PDFName.of('Widget') && ad.has(PDFName.of('V'))) {
            filledWidgetCount += 1;
          }
        }
      }

      let contentByteLength = 0;
      const contentsObj = pg.node.get(PDFName.of('Contents'));
      const lookupLen = (refOrObj: unknown): number => {
        if (refOrObj instanceof PDFRawStream) return refOrObj.contents.byteLength;
        if (refOrObj instanceof PDFRef) {
          const looked = doc.context.lookup(refOrObj);
          return looked instanceof PDFRawStream ? looked.contents.byteLength : 0;
        }
        return 0;
      };
      if (contentsObj instanceof PDFArray) {
        for (let c = 0; c < contentsObj.size(); c += 1) contentByteLength += lookupLen(contentsObj.get(c));
      } else if (contentsObj !== undefined) {
        contentByteLength += lookupLen(contentsObj);
      }

      pageSignals.push({
        pageNumber1: i + 1,
        inkAnnotCount,
        filledWidgetCount,
        contentByteLength,
      });
    }

    inputs.push({ docId: d.id, fileName: d.fileName, pageCount: pages.length, pages: pageSignals });
  }

  return groupNearIdenticalDrafts(inputs);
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
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one formula crop entry first.');
  }
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { updateMetadata: false, ignoreEncryption: true });
  const srcPages = srcDoc.getPages();
  const outDoc = await PDFDocument.create();
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const reg = await outDoc.embedFont(StandardFonts.Helvetica);

  let page = outDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 36;
  page.drawRectangle({ x: 0, y: height - 64, width, height: 64, color: rgb(0.06, 0.08, 0.17) });
  page.drawText(sanitizeForWinAnsi(sheetTitle || 'Formula & Variables Index').slice(0, 60), {
    x: margin,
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
      page.drawRectangle({ x: margin + 10, y: y - cardH + 12, width: boxW, height: boxH, color: rgb(1, 1, 1), borderColor: rgb(0.86, 0.89, 0.95), borderWidth: 0.5 });
      page.drawPage(cropped, {
        x: margin + 10 + (boxW - dw) / 2,
        y: y - cardH + 12 + (boxH - dh) / 2,
        width: dw,
        height: dh,
      });
    }

    const metaX = margin + 232;
    page.drawText(sanitizeForWinAnsi(`${String(i + 1)}. ${entry.title || `Formula #${String(i + 1)}`}`).slice(0, 44), {
      x: metaX,
      y: y - 24,
      size: 11,
      font: bold,
      color: rgb(0.1, 0.11, 0.22),
    });
    page.drawText(sanitizeForWinAnsi(`Variables & Units: ${entry.variablesAndUnits || '-'}`).slice(0, 52), {
      x: metaX,
      y: y - 46,
      size: 9.5,
      font: reg,
      color: rgb(0.24, 0.28, 0.4),
    });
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

  const saved = await outDoc.save({ useObjectStreams: true });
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
    regular = await doc.embedFont(new Uint8Array(arabicFontBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 44;
  const isRtl = direction === 'rtl';

  const drawSmart = async (text: string, yPos: number, size: number, isBold: boolean, colorHex: string, colorRgb: ReturnType<typeof rgb>): Promise<void> => {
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
  await drawSmart(isRtl ? 'كشف تعديل التصحيح المعتمد' : 'Dated Marking Correction Sheet', height - 38, 16, true, '#ffffff', rgb(1, 1, 1));
  await drawSmart(`${courseName || 'Course'} · ${getLocalIsoDate()} · Q${String(simulation.questionNumber1)} (${simulation.officialKey} + ${simulation.additionalAcceptedChoice})`, height - 62, 10, false, '#a2bcff', rgb(0.64, 0.74, 1));

  let y = height - 114;
  await drawSmart(`${isRtl ? 'سبب تعديل المعلم:' : 'Teacher Reason:'} ${teacherReason.trim() || 'Accepted second valid answer'}`, y, 11, true, '#191b39', rgb(0.1, 0.11, 0.22));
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

  const saved = await doc.save({ useObjectStreams: true });
  return {
    fileName: sanitizeFileName(`marking-correction-Q${String(simulation.questionNumber1)}-${getLocalIsoDate()}`, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}
