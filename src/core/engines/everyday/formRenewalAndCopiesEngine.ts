import { createAnyTextWriter } from '../../utils/anyTextWriter';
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
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import { FormTextWriter } from '../../utils/formText';
import {
  compareFormEditionsForSafeRenewal,
  groupNearIdenticalDrafts,
  type DraftComparisonInput,
  type DraftGroupDiffSummary,
  type DraftPageSignal,
  type FormEditionField,
  type FormRenewalComparison,
} from '../../utils/everydayAndClassroomUtils';
import { sanitizeFileName } from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Roadmap #01: Extract AcroForm Fields & Compare Two Editions for Safe Renewal
 * ============================================================================ */

export async function extractFormEditionFields(
  buffer: ArrayBuffer,
): Promise<readonly FormEditionField[]> {
  const doc = await PDFDocument.load(new Uint8Array(buffer), {
    updateMetadata: false,
    ignoreEncryption: true,
    throwOnInvalidObject: false,
  });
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
  const newDoc = await PDFDocument.load(new Uint8Array(newFormBuffer), {
    updateMetadata: false,
    ignoreEncryption: true,
  });
  const form = newDoc.getForm();
  const writer = new FormTextWriter(newDoc);
  let copiedFieldsCount = 0;

  for (const item of comparison.fields) {
    if (item.status !== 'unchanged-copyable' || item.proposedValue.trim().length === 0) continue;
    try {
      const target = form.getField(item.fieldName);
      if (target instanceof PDFTextField) {
        await writer.setText(target, item.proposedValue);
        copiedFieldsCount += 1;
      } else if (target instanceof PDFCheckBox) {
        if (item.proposedValue === 'true') target.check();
        else target.uncheck();
        copiedFieldsCount += 1;
      } else if (target instanceof PDFDropdown) {
        await writer.select(target, item.proposedValue);
        copiedFieldsCount += 1;
      } else if (target instanceof PDFRadioGroup) {
        target.select(item.proposedValue);
        copiedFieldsCount += 1;
      }
    } catch {
      // Skip non-writable or incompatible widget safely
    }
  }

  const saved = await savePdfClean(newDoc);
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
): Promise<{
  readonly artifact: OutputArtifact;
  readonly cardWidthMm: number;
  readonly cardHeightMm: number;
}> {
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), {
    updateMetadata: false,
    ignoreEncryption: true,
  });
  const totalPages = srcDoc.getPageCount();
  if (totalPages === 0)
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'PDF has no pages.');

  const pageIdx0 = Math.max(0, Math.min(totalPages - 1, Math.round(input.pageNumber1) - 1));
  const targetPage = srcDoc.getPage(pageIdx0);
  if (!targetPage.node.has(PDFName.of('Contents'))) {
    targetPage.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
  }
  const outDoc = await PDFDocument.create();
  const [embedded] = await outDoc.embedPdf(srcDoc, [pageIdx0]);
  if (embedded === undefined)
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Failed to embed ticket page.');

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
  const typed = await createAnyTextWriter(outDoc, [input.cardTitle, input.originalFileName]);

  // Header strip
  page.drawRectangle({
    x: 0,
    y: cardH - headerH,
    width: cardW,
    height: headerH,
    color: rgb(0.06, 0.08, 0.17),
  });
  typed.write(page, input.cardTitle || 'Mobile Wallet Pass', {
    x: 10,
    right: cardW - 10,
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

  const scale = Math.min(
    frameW / Math.max(1, embedded.width),
    frameH / Math.max(1, embedded.height),
  );
  const drawW = embedded.width * scale;
  const drawH = embedded.height * scale;
  page.drawPage(embedded, {
    x: frameX + (frameW - drawW) / 2,
    y: frameY + (frameH - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  // Footer reference to unmodified original file (never alters original)
  page.drawLine({
    start: { x: 8, y: footerH },
    end: { x: cardW - 8, y: footerH },
    thickness: 0.5,
    color: rgb(0.82, 0.85, 0.92),
  });
  typed.write(page, `Original: ${input.originalFileName} (p.${String(pageIdx0 + 1)})`, {
    x: 10,
    maxWidth: cardW - 20,
    y: 15,
    size: 7,
    font: bold,
    color: rgb(0.15, 0.2, 0.35),
  });
  page.drawText(`Quiet zone: ${String(input.quietZoneMm)} mm | Unmodified original preserved`, {
    x: 10,
    y: 5.5,
    size: 6.5,
    font: reg,
    color: rgb(0.35, 0.4, 0.52),
  });

  const saved = await savePdfClean(outDoc);
  return {
    cardWidthMm,
    cardHeightMm,
    artifact: {
      fileName: sanitizeFileName(
        `${input.originalFileName.replace(/\.pdf$/i, '')}-wallet-card-p${String(pageIdx0 + 1)}`,
        '.pdf',
      ),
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
  drafts: readonly {
    readonly id: string;
    readonly fileName: string;
    readonly buffer: ArrayBuffer;
  }[],
): Promise<readonly DraftGroupDiffSummary[]> {
  const inputs: DraftComparisonInput[] = [];

  for (const d of drafts) {
    const doc = await PDFDocument.load(new Uint8Array(d.buffer), {
      updateMetadata: false,
      ignoreEncryption: true,
      throwOnInvalidObject: false,
    });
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
          if (
            st === PDFName.of('Ink') ||
            st === PDFName.of('Stamp') ||
            st === PDFName.of('FreeText')
          ) {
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
        for (let c = 0; c < contentsObj.size(); c += 1)
          contentByteLength += lookupLen(contentsObj.get(c));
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
