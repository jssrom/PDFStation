import { createAnyTextWriter } from '../../utils/anyTextWriter';
import fontkit from '../../utils/arabicFontkit';
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PageSizes, StandardFonts, rgb,
  type PDFFont, type PDFImage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { EverydayToolOperation, QuickStampKind } from '../../types.everyday';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import { exifOrientationToDegrees, readJpegExifOrientation } from '../../utils/imageExif';
import { clampCanvasDimensions, containsArabicScript, getLocalIsoDate, prepareArabicPdfText, sanitizeFileName, sanitizeForWinAnsi } from '../../utils/securityUtils';
import { computeReceiptExpenseVatSummary, exportReceiptsVatSummaryCsv, formatMoneyByCurrency } from '../../utils/top10UpgradesUtils';
import { computeCurrencyTotals, formatCurrencyTotal } from '../student/studentAndBatchEngine';
import { remapOutlinePageRef } from '../structural/outlineBuilder';
import type { ProgressCallback } from '../structural/structuralEngine';
import { generateQrMatrix } from './qrEncoder';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  return new Uint8Array(buf);
}

async function embedAnyImage(doc: PDFDocument, buffer: ArrayBuffer, mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): Promise<PDFImage> {
  const bytes = new Uint8Array(buffer);
  if (mimeType === 'image/jpeg') {
    const exifDeg = exifOrientationToDegrees(readJpegExifOrientation(bytes));
    if (exifDeg === 0 || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
      return await doc.embedJpg(bytes);
    }
    const blob = new Blob([toIndependentBuffer(bytes)], { type: 'image/jpeg' });
    const bitmap = await createImageBitmap(blob);
    try {
      const swap = exifDeg === 90 || exifDeg === 270;
      const clamped = clampCanvasDimensions(swap ? bitmap.height : bitmap.width, swap ? bitmap.width : bitmap.height);
      const canvas = new OffscreenCanvas(clamped.width, clamped.height);
      const ctx = canvas.getContext('2d');
      if (ctx !== null) {
        ctx.translate(clamped.width / 2, clamped.height / 2);
        ctx.rotate((exifDeg * Math.PI) / 180);
        const drawW = swap ? clamped.height : clamped.width;
        const drawH = swap ? clamped.width : clamped.height;
        ctx.drawImage(bitmap, -drawW / 2, -drawH / 2, drawW, drawH);
        const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
        canvas.width = 0; canvas.height = 0;
        return await doc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
      }
    } finally {
      bitmap.close();
    }
    return await doc.embedJpg(bytes);
  }
  if (mimeType === 'image/png') return await doc.embedPng(bytes);

  const blob = new Blob([toIndependentBuffer(bytes)], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    const clamped = clampCanvasDimensions(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(clamped.width, clamped.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', '2D context unavailable.');
    ctx.drawImage(bitmap, 0, 0, clamped.width, clamped.height);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    canvas.width = 0; canvas.height = 0;
    return await doc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
  } finally {
    bitmap.close();
  }
}

async function loadFont(doc: PDFDocument, arabicFontBytes: ArrayBuffer | undefined, bold = false): Promise<{ readonly font: PDFFont; readonly hasUnicodeFont: boolean }> {
  const resolvedBytes = await resolveDefaultArabicFontBytes(arabicFontBytes);
  if (resolvedBytes !== null && resolvedBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(new Uint8Array(resolvedBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    return { font, hasUnicodeFont: true };
  }
  const font = await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
  return { font, hasUnicodeFont: false };
}

export async function executeIdCardMerge(op: Extract<EverydayToolOperation, { readonly tool: 'id-card-merge' }>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'embedding-id-cards');
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const frontImg = await embedAnyImage(doc, op.frontImage.buffer, op.frontImage.mimeType);
  const backImg = await embedAnyImage(doc, op.backImage.buffer, op.backImage.mimeType);
  const cardW = (op.realCardScale ? 85.6 : 115) * MM_TO_PT;
  const cardH = (op.realCardScale ? 53.98 : 72.5) * MM_TO_PT;
  const gap = 36;

  const drawCard = (img: PDFImage, centerY: number): void => {
    const x = (width - cardW) / 2;
    const y = centerY - cardH / 2;
    const scale = Math.min(cardW / img.width, cardH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    page.drawImage(img, { x: x + (cardW - drawW) / 2, y: y + (cardH - drawH) / 2, width: drawW, height: drawH });
    if (op.drawCutGuides) {
      page.drawRectangle({ x, y, width: cardW, height: cardH, borderColor: rgb(0.68, 0.72, 0.78), borderWidth: 0.75, borderDashArray: [4, 3] });
    }
  };

  drawCard(frontImg, height / 2 + cardH / 2 + gap / 2);
  drawCard(backImg, height / 2 - cardH / 2 - gap / 2);
  onProgress(90, 'saving-pdf');
  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeTypeAndFill(op: Extract<EverydayToolOperation, { readonly tool: 'type-and-fill' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  if (op.items.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one text or mark item.');
  onProgress(15, 'loading-form');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const { font, hasUnicodeFont } = await loadFont(doc, op.arabicFontBytes, false);
  const pages = doc.getPages();

  for (let i = 0; i < op.items.length; i += 1) {
    const item = op.items[i];
    if (item === undefined) continue;
    const page = pages[Math.max(0, Math.min(pages.length - 1, item.pageNumber - 1))];
    if (page === undefined) continue;
    const geom = getVisualPageGeometry(page);
    const vx = Math.max(8, Math.min(geom.visualWidth - 8, item.xRatio * geom.visualWidth));
    const vy = Math.max(8, Math.min(geom.visualHeight - 8, geom.visualHeight - item.yRatio * geom.visualHeight));
    const color = rgb(0.08, 0.14, 0.28);

    if (item.kind === 'checkmark') {
      const s = Math.max(8, item.fontSize);
      const p1 = visualToPdfCoords(geom, vx, vy + s * 0.35);
      const p2 = visualToPdfCoords(geom, vx + s * 0.35, vy);
      const p3 = visualToPdfCoords(geom, vx + s, vy + s * 0.85);
      page.drawLine({ start: { x: p1.x, y: p1.y }, end: { x: p2.x, y: p2.y }, thickness: 2, color });
      page.drawLine({ start: { x: p2.x, y: p2.y }, end: { x: p3.x, y: p3.y }, thickness: 2, color });
    } else if (item.kind === 'circle') {
      const center = visualToPdfCoords(geom, vx, vy);
      page.drawCircle({ x: center.x, y: center.y, size: Math.max(5, item.fontSize * 0.55), borderColor: color, borderWidth: 1.5 });
    } else if (item.text.trim().length > 0) {
      const sz = Math.max(8, item.fontSize);
      let drewCanvas = false;
      if (!hasUnicodeFont && containsArabicScript(item.text) && geom.rotation === 0) {
        drewCanvas = await drawArabicCanvasFallback(doc, page, item.text, {
          align: 'right',
          anchorX: vx,
          baselineY: vy,
          fontSizePt: sz,
          colorHex: '#142447',
          maxWidthPt: Math.max(60, geom.visualWidth - 16),
        });
      }
      if (!drewCanvas) {
        const safeText = hasUnicodeFont ? prepareArabicPdfText(item.text) : sanitizeForWinAnsi(item.text);
        if (safeText.length > 0) {
          const pos = visualToPdfCoords(geom, vx, vy);
          drawBiDiText(page, safeText, { x: pos.x, y: pos.y, rotate: pos.rotate, size: sz, font, color });
        }
      }
    }
    onProgress(20 + Math.round(((i + 1) / op.items.length) * 70), 'filling-form');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

const STAMP_META: Readonly<Record<QuickStampKind, { readonly en: string; readonly ar: string; readonly color: readonly [number, number, number] }>> = {
  'true-copy': { en: 'TRUE COPY', ar: 'نسخة طبق الأصل', color: [0.06, 0.35, 0.68] },
  paid: { en: 'PAID', ar: 'مدفوع', color: [0.04, 0.52, 0.32] },
  approved: { en: 'APPROVED', ar: 'معتمد', color: [0.05, 0.48, 0.3] },
  draft: { en: 'DRAFT', ar: 'مسودة', color: [0.45, 0.48, 0.54] },
  urgent: { en: 'URGENT', ar: 'عاجل', color: [0.78, 0.12, 0.16] },
};

export async function executeQuickStamp(op: Extract<EverydayToolOperation, { readonly tool: 'quick-stamp' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'stamping-document');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const { font, hasUnicodeFont } = await loadFont(doc, op.arabicFontBytes, true);
  const meta = STAMP_META[op.stampKind];
  const stampColor = rgb(meta.color[0], meta.color[1], meta.color[2]);
  const rawLabel = op.customLabel !== undefined && op.customLabel.trim().length > 0 ? op.customLabel.trim() : hasUnicodeFont ? meta.ar : meta.en;
  const label = hasUnicodeFont ? prepareArabicPdfText(rawLabel) : sanitizeForWinAnsi(rawLabel) || meta.en;
  const fontSize = Math.round(18 * Math.min(1.6, Math.max(0.7, op.scale)));
  const textW = measureBiDiTextWidth(label, font, fontSize);
  const padX = 14; const padY = 8;
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;

  const angleDeg = -10;
  const rad = (angleDeg * Math.PI) / 180;
  const rotatedDx = padX * Math.cos(rad) - (padY + 2) * Math.sin(rad);
  const rotatedDy = padX * Math.sin(rad) + (padY + 2) * Math.cos(rad);

  const pages = doc.getPages();
  const targets = op.applyToAllPages ? pages : [pages[Math.max(0, Math.min(pages.length - 1, op.targetPageNumber - 1))]];

  for (const page of targets) {
    if (page === undefined) continue;
    const geom = getVisualPageGeometry(page);
    const margin = 42;
    let vx = geom.visualWidth - boxW - margin;
    let vy = geom.visualHeight - boxH - margin;
    if (op.customXRatio !== undefined && op.customYRatio !== undefined) {
      vx = Math.max(8, Math.min(geom.visualWidth - boxW - 8, op.customXRatio * geom.visualWidth - boxW / 2));
      vy = Math.max(8, Math.min(geom.visualHeight - boxH - 8, geom.visualHeight - op.customYRatio * geom.visualHeight - boxH / 2));
    } else if (op.placement === 'top-left') { vx = margin; vy = geom.visualHeight - boxH - margin; }
    else if (op.placement === 'bottom-left') { vx = margin; vy = margin; }
    else if (op.placement === 'bottom-right') { vx = geom.visualWidth - boxW - margin; vy = margin; }
    else if (op.placement === 'center') { vx = (geom.visualWidth - boxW) / 2; vy = (geom.visualHeight - boxH) / 2; }

    if (op.sealStyle === 'gulf-round-seal') {
      const radius = Math.max(42, Math.min(78, Math.round(52 * op.scale)));
      const cx = Math.max(radius + 12, Math.min(geom.visualWidth - radius - 12, vx + boxW / 2));
      const cy = Math.max(radius + 12, Math.min(geom.visualHeight - radius - 12, vy + boxH / 2));
      const centerPos = visualToPdfCoords(geom, cx, cy);
      // Outer thick official border + inner fine ring
      page.drawCircle({ x: centerPos.x, y: centerPos.y, size: radius, borderColor: stampColor, borderWidth: 2.4, opacity: 0.9 });
      page.drawCircle({ x: centerPos.x, y: centerPos.y, size: radius - 5, borderColor: stampColor, borderWidth: 0.9, opacity: 0.85 });
      // Center horizontal band lines
      const bandHalf = radius * 0.82;
      const topL = visualToPdfCoords(geom, cx - bandHalf, cy + 12);
      const topR = visualToPdfCoords(geom, cx + bandHalf, cy + 12);
      const botL = visualToPdfCoords(geom, cx - bandHalf, cy - 12);
      const botR = visualToPdfCoords(geom, cx + bandHalf, cy - 12);
      page.drawLine({ start: { x: topL.x, y: topL.y }, end: { x: topR.x, y: topR.y }, thickness: 0.8, color: stampColor, opacity: 0.85 });
      page.drawLine({ start: { x: botL.x, y: botL.y }, end: { x: botR.x, y: botR.y }, thickness: 0.8, color: stampColor, opacity: 0.85 });

      const sealFontSize = Math.min(fontSize, Math.max(9, Math.floor((radius * 1.45) / Math.max(1, textW / fontSize))));
      const sealTextW = measureBiDiTextWidth(label, font, sealFontSize);
      const labelPos = visualToPdfCoords(geom, cx - sealTextW / 2, cy - sealFontSize * 0.35);
      drawBiDiText(page, label, { x: labelPos.x, y: labelPos.y, size: sealFontSize, font, color: stampColor, opacity: 0.95, rotate: labelPos.rotate });

      const dateStr = getLocalIsoDate();
      const dateW = font.widthOfTextAtSize(dateStr, 8);
      const datePos = visualToPdfCoords(geom, cx - dateW / 2, cy - radius * 0.56);
      page.drawText(dateStr, { x: datePos.x, y: datePos.y, size: 8, font, color: stampColor, opacity: 0.85, rotate: datePos.rotate });
    } else {
      const rectPos = visualToPdfCoords(geom, vx, vy, angleDeg);
      const textPos = visualToPdfCoords(geom, vx + rotatedDx, vy + rotatedDy, angleDeg);
      page.drawRectangle({ x: rectPos.x, y: rectPos.y, width: boxW, height: boxH, borderColor: stampColor, borderWidth: 2.2, opacity: 0.88, rotate: rectPos.rotate });
      drawBiDiText(page, label, { x: textPos.x, y: textPos.y, size: fontSize, font, color: stampColor, opacity: 0.9, rotate: textPos.rotate });
    }
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}


export interface DuplicateReceiptWarning {
  readonly firstIndex: number;
  readonly secondIndex: number;
  readonly date: string;
  readonly amount: string;
}

/**
 * Everyday 07: Detects receipts sharing both purchase date and parsed numeric amount
 * so duplicate expense submissions are caught before sending the binder.
 */
export function detectDuplicateReceipts(
  receipts: readonly { readonly purchaseDate: string; readonly amountText: string }[],
): readonly DuplicateReceiptWarning[] {
  const seen = new Map<string, number>();
  const warnings: DuplicateReceiptWarning[] = [];
  receipts.forEach((r, idx) => {
    const dt = r.purchaseDate.trim().toLowerCase();
    const amt = r.amountText.trim().replace(/\s+/g, '').toLowerCase();
    if (dt.length === 0 || amt.length === 0) return;
    const key = `${dt}|${amt}`;
    const prev = seen.get(key);
    if (prev !== undefined) {
      warnings.push({ firstIndex: prev, secondIndex: idx, date: r.purchaseDate, amount: r.amountText });
    } else {
      seen.set(key, idx);
    }
  });
  return warnings;
}

export async function executeReceiptsBinder(op: Extract<EverydayToolOperation, { readonly tool: 'receipts-binder' }>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  if (op.receipts.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one receipt photo.');
  const doc = await PDFDocument.create();
  const { font, hasUnicodeFont } = await loadFont(doc, op.arabicFontBytes, false);
  const bold = hasUnicodeFont ? font : await doc.embedFont(StandardFonts.HelveticaBold);
  const fmt = (raw: string): string => (hasUnicodeFont ? prepareArabicPdfText(raw) : sanitizeForWinAnsi(raw));

  if (op.includeSummaryCover) {
    let cover = doc.addPage(PageSizes.A4);
    const { width, height } = cover.getSize();
    cover.drawText('Receipts & Expenses Binder', { x: 48, y: height - 72, size: 20, font: bold, color: rgb(0.08, 0.2, 0.38) });
    cover.drawText(`Total Receipts: ${String(op.receipts.length)}   |   Generated: ${getLocalIsoDate()}`, { x: 48, y: height - 98, size: 11, font, color: rgb(0.35, 0.4, 0.48) });

    let y = height - 140;
    op.receipts.forEach((r, idx) => {
      if (y < 60) { cover = doc.addPage(PageSizes.A4); y = height - 64; }
      drawBiDiText(cover, `${String(idx + 1)}. ${fmt(r.storeName || r.fileName).slice(0, 42)}`, { x: 48, y, size: 11, font });
      cover.drawText(fmt(r.purchaseDate || '-').slice(0, 14), { x: width - 210, y, size: 11, font, color: rgb(0.3, 0.35, 0.42) });
      drawBiDiText(cover, fmt(r.amountText || '-').slice(0, 16), { x: width - 110, y, size: 11, font: bold });
      y -= 22;
    });

    // Everyday 07: Currency totals (3-decimal OMR/KWD/BHD preserved), Tax totals & Duplicate warnings
    const currencyTotals = computeCurrencyTotals(op.receipts.map((r) => r.amountText));
    const taxTotals = computeCurrencyTotals(op.receipts.map((r) => r.taxText ?? ''));
    const duplicates = detectDuplicateReceipts(op.receipts);
    const totalEntries = Object.entries(currencyTotals);
    if (totalEntries.length > 0) {
      if (y < 110) { cover = doc.addPage(PageSizes.A4); y = height - 64; }
      y -= 10;
      cover.drawLine({ start: { x: 48, y }, end: { x: width - 48, y }, thickness: 0.75, color: rgb(0.7, 0.76, 0.84) });
      y -= 22;
      const summaryLine = totalEntries.map(([cur, sum]) => `${formatCurrencyTotal(sum, cur)} ${cur}`).join('   |   ');
      drawBiDiText(cover, fmt(`Totals by Currency: ${summaryLine}`), { x: 48, y, size: 12, font: bold, color: rgb(0.05, 0.36, 0.24) });
      const taxEntries = Object.entries(taxTotals);
      if (taxEntries.length > 0) {
        y -= 18;
        const taxLine = taxEntries.map(([cur, sum]) => `${formatCurrencyTotal(sum, cur)} ${cur}`).join('   |   ');
        drawBiDiText(cover, fmt(`Tax Totals by Currency: ${taxLine}`), { x: 48, y, size: 10.5, font, color: rgb(0.24, 0.32, 0.44) });
      } else if ((op.vatRatePercent ?? 0) > 0) {
        const vatSummary = computeReceiptExpenseVatSummary(op.receipts, op.vatRatePercent ?? 5, op.vatMode ?? 'inclusive');
        if (vatSummary.rows.length > 0) {
          y -= 18;
          const vatLine = vatSummary.rows
            .map((row) => `Subtotal ${formatMoneyByCurrency(row.subtotal, row.currency)} + VAT(${String(vatSummary.vatRatePercent)}%) ${formatMoneyByCurrency(row.vatAmount, row.currency)} = ${formatMoneyByCurrency(row.grandTotal, row.currency)} ${row.currency}`)
            .join(' | ');
          drawBiDiText(cover, fmt(vatLine).slice(0, 105), { x: 48, y, size: 9.5, font, color: rgb(0.24, 0.32, 0.44) });
        }
      }
      if (duplicates.length > 0) {
        y -= 18;
        cover.drawText(
          `Warning: ${String(duplicates.length)} possible duplicate receipt(s) detected (same date & amount).`,
          { x: 48, y, size: 10, font: bold, color: rgb(0.72, 0.28, 0.04) },
        );
      }
    }
  }

  for (let i = 0; i < op.receipts.length; i += 1) {
    const r = op.receipts[i];
    if (r === undefined) continue;
    const page = doc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();
    const img = await embedAnyImage(doc, r.buffer, r.mimeType);
    const footerH = 54; const margin = 32;
    const availW = width - margin * 2;
    const availH = height - margin * 2 - footerH;
    const scale = Math.min(availW / img.width, availH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    page.drawImage(img, { x: (width - drawW) / 2, y: margin + footerH + (availH - drawH) / 2, width: drawW, height: drawH });
    page.drawRectangle({ x: margin, y: margin, width: availW, height: footerH - 8, color: rgb(0.95, 0.96, 0.98), borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 0.75 });
    const caption = fmt(`#${String(i + 1)}  ${r.storeName || r.fileName}   |   ${r.purchaseDate || '-'}   |   ${r.amountText || '-'}`);
    drawBiDiText(page, caption.slice(0, 95), { x: margin + 12, y: margin + 18, size: 10, font: bold, color: rgb(0.12, 0.16, 0.24) });
    onProgress(15 + Math.round(((i + 1) / op.receipts.length) * 80), 'binding-receipts');
  }

  const saved = await savePdfClean(doc);
  const artifacts: OutputArtifact[] = [
    { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) },
  ];

  if (op.exportSummaryCsv === true) {
    const vatRate = op.vatRatePercent ?? 5;
    const vatMode = op.vatMode ?? 'inclusive';
    const vatCsv = exportReceiptsVatSummaryCsv(op.receipts, vatRate, vatMode);
    const csvBytes = new TextEncoder().encode(`\uFEFF${vatCsv}`);
    artifacts.push({
      fileName: sanitizeFileName(op.outputFileName.replace(/\.pdf$/i, '-summary'), '.csv'),
      mimeType: 'text/csv',
      byteLength: csvBytes.byteLength,
      buffer: toIndependentBuffer(csvBytes),
    });
  }

  onProgress(100, 'done');
  return artifacts;
}

export async function executeQrStamper(op: Extract<EverydayToolOperation, { readonly tool: 'qr-stamper' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'generating-qr-matrix');
  const qr = generateQrMatrix(op.payload);
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const typed = await createAnyTextWriter(doc, [op.caption]);

  const qrSizePt = Math.max(54, Math.min(200, op.sizeMm * MM_TO_PT));
  const quietZone = 4;
  const cellPt = qrSizePt / (qr.size + quietZone * 2);

  const pages = doc.getPages();
  const targets = op.pageNumber === 0 ? pages : [pages[Math.max(0, Math.min(pages.length - 1, op.pageNumber - 1))]];

  for (const page of targets) {
    if (page === undefined) continue;
    const geom = getVisualPageGeometry(page);
    const margin = 28;
    const captionH = op.caption.trim().length > 0 ? 14 : 0;
    const vx0 = op.placement === 'top-left' || op.placement === 'bottom-left' ? margin : geom.visualWidth - qrSizePt - margin;
    const vy0 = op.placement === 'bottom-left' || op.placement === 'bottom-right' ? margin + captionH : geom.visualHeight - qrSizePt - margin;

    const bgPos = visualToPdfCoords(geom, vx0, vy0);
    page.drawRectangle({ x: bgPos.x, y: bgPos.y, width: qrSizePt, height: qrSizePt, rotate: bgPos.rotate, color: rgb(1, 1, 1), borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 0.5 });
    for (let row = 0; row < qr.size; row += 1) {
      const rowData = qr.modules[row];
      if (rowData === undefined) continue;
      for (let col = 0; col < qr.size; col += 1) {
        if (rowData[col] === true) {
          const modPos = visualToPdfCoords(
            geom,
            vx0 + (col + quietZone) * cellPt,
            vy0 + qrSizePt - (row + quietZone + 1) * cellPt,
          );
          page.drawRectangle({
            x: modPos.x,
            y: modPos.y,
            width: cellPt + 0.15,
            height: cellPt + 0.15,
            rotate: modPos.rotate,
            color: rgb(0.05, 0.07, 0.12),
          });
        }
      }
    }

    const cleanCap = op.caption.trim();
    if (cleanCap.length > 0) {
      const tw = typed.width(cleanCap, font, 8);
      const capPos = visualToPdfCoords(geom, vx0 + Math.max(0, (qrSizePt - tw) / 2), vy0 - 11);
      typed.write(page, cleanCap, { x: capPos.x, y: capPos.y, rotate: capPos.rotate, size: 8, font, color: rgb(0.25, 0.3, 0.38) });
    }
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeReplacePage(op: Extract<EverydayToolOperation, { readonly tool: 'replace-page' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-documents');
  const baseDoc = await PDFDocument.load(getBytes(sourceBuffers, op.baseDocumentId), { updateMetadata: false });
  const replDoc = await PDFDocument.load(getBytes(sourceBuffers, op.replacementDocumentId), { updateMetadata: false });
  const baseCount = baseDoc.getPageCount();
  const targetIdx = op.targetPageNumber - 1;
  const replIdx = op.replacementSourcePage - 1;

  if (targetIdx < 0 || targetIdx >= baseCount) throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Target page ${String(op.targetPageNumber)} is out of bounds (1-${String(baseCount)}).`);
  if (replIdx < 0 || replIdx >= replDoc.getPageCount()) throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Replacement page ${String(op.replacementSourcePage)} is out of bounds.`);

  // B2: Edit baseDoc IN PLACE so bookmarks, metadata, forms & page labels are preserved!
  const [replPage] = await copyPagesClean(baseDoc, replDoc, [replIdx]);
  if (replPage === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Failed to copy replacement page.');
  }
  const oldPage = baseDoc.getPage(targetIdx);
  remapOutlinePageRef(baseDoc, oldPage.ref, replPage.ref);
  baseDoc.insertPage(targetIdx, replPage);
  baseDoc.removePage(targetIdx + 1);
  onProgress(85, 'saving-pdf');

  const saved = await savePdfClean(baseDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeReversePages(op: Extract<EverydayToolOperation, { readonly tool: 'reverse-pages' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'reversing-order');
  // B2: Reorder pages IN PLACE on srcDoc so bookmarks, metadata, forms & page labels are preserved!
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const originalPages = [...srcDoc.getPages()];
  const count = originalPages.length;
  for (let i = count - 1; i >= 0; i -= 1) {
    srcDoc.removePage(i);
  }
  for (let i = count - 1; i >= 0; i -= 1) {
    const p = originalPages[i];
    if (p !== undefined) srcDoc.addPage(p);
  }
  const saved = await savePdfClean(srcDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeGrayscalePdf(op: Extract<EverydayToolOperation, { readonly tool: 'grayscale-pdf' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(5, 'loading-mupdf-rasterizer');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const baseScale = op.dpi / 72;
  const trueKBlackOnly = op.trueKBlackOnly !== false;

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const rendered = session.renderPageEncoded(i, baseScale, 'image/jpeg', trueKBlackOnly ? 0.9 : 0.84, true);
      const emb = await outDoc.embedJpg(rendered.bytes);
      const outPage = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      outPage.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      onProgress(10 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 85), 'converting-grayscale');
    }
  } finally {
    session.destroy();
  }

  if (trueKBlackOnly) {
    for (const [, obj] of outDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        obj.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
      }
    }
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export function computeBookletSpreads(totalPages: number, rtlBinding: boolean): readonly (readonly [number | null, number | null])[] {
  const padded = Math.max(4, Math.ceil(totalPages / 4) * 4);
  const spreads: (readonly [number | null, number | null])[] = [];
  for (let sheet = 0; sheet < padded / 4; sheet += 1) {
    const outerBack = padded - 1 - sheet * 2;
    const outerFront = sheet * 2;
    const innerLeft = sheet * 2 + 1;
    const innerRight = padded - 2 - sheet * 2;
    const toNullable = (idx: number): number | null => (idx < totalPages ? idx : null);
    if (rtlBinding) {
      spreads.push([toNullable(outerFront), toNullable(outerBack)]);
      spreads.push([toNullable(innerRight), toNullable(innerLeft)]);
    } else {
      spreads.push([toNullable(outerBack), toNullable(outerFront)]);
      spreads.push([toNullable(innerLeft), toNullable(innerRight)]);
    }
  }
  return spreads;
}

export async function executeBookletMaker(op: Extract<EverydayToolOperation, { readonly tool: 'booklet-maker' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'computing-booklet-imposition');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  const outDoc = await PDFDocument.create();
  for (const p of srcPages) {
    if (!p.node.has(PDFName.of('Contents'))) p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
  }
  const embedded = await outDoc.embedPages(srcPages);
  const spreads = computeBookletSpreads(srcPages.length, op.rtlBinding);
  const sheetW = PageSizes.A4[1]; const sheetH = PageSizes.A4[0]; const halfW = sheetW / 2; const margin = 16;

  const creepMm = Math.max(0, Math.min(2, op.creepMmPerSheet ?? 0));
  const creepPtPerSheet = creepMm * (72 / 25.4);
  const padFont = await outDoc.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < spreads.length; i += 1) {
    const spread = spreads[i];
    if (spread === undefined) continue;
    const sheet = outDoc.addPage([sheetW, sheetH]);
    sheet.drawLine({ start: { x: halfW, y: 12 }, end: { x: halfW, y: sheetH - 12 }, thickness: 0.4, color: rgb(0.84, 0.87, 0.91), dashArray: [4, 4] });
    const [leftIdx, rightIdx] = spread;
    // Designer 9: Every 2 spreads (front + back) equals one physical folded sheet nested deeper inside the spine.
    // Shift inner pages inward toward the fold (left page moves +X, right page moves -X) so outer trim stays uniform!
    const sheetNestDepth = Math.floor(i / 2);
    const creepShiftPt = sheetNestDepth * creepPtPerSheet;

    const drawHalf = (idx: number | null, offsetX: number, isLeftHalf: boolean): void => {
      if (idx === null) {
        const notice = 'Intentionally Blank / Notes';
        const tw = padFont.widthOfTextAtSize(notice, 9);
        sheet.drawText(notice, {
          x: offsetX + (halfW - tw) / 2,
          y: sheetH / 2,
          size: 9,
          font: padFont,
          color: rgb(0.68, 0.72, 0.78),
        });
        return;
      }
      const emb = embedded[idx];
      if (emb === undefined) return;
      const scale = Math.min((halfW - margin * 2) / Math.max(1, emb.width), (sheetH - margin * 2) / Math.max(1, emb.height));
      const drawW = emb.width * scale; const drawH = emb.height * scale;
      const signedShift = isLeftHalf ? creepShiftPt : -creepShiftPt;
      const px = offsetX + (halfW - drawW) / 2 + signedShift;
      const py = (sheetH - drawH) / 2;
      if (op.lowInkProof === true) {
        // Designer 29: Low-ink imposition proof — draws numbered page frame & fold guide without heavy fills
        sheet.drawRectangle({ x: px, y: py, width: drawW, height: drawH, borderColor: rgb(0.25, 0.35, 0.5), borderWidth: 0.9 });
        const numLbl = `Page ${String(idx + 1)} (Sheet ${String(sheetNestDepth + 1)} ${i % 2 === 0 ? 'Front' : 'Back'})`;
        sheet.drawText(numLbl, { x: px + 14, y: py + drawH / 2, size: 11, font: padFont, color: rgb(0.18, 0.25, 0.38) });
      } else {
        sheet.drawPage(emb, { x: px, y: py, width: drawW, height: drawH });
      }
    };
    drawHalf(leftIdx, 0, true);
    drawHalf(rightIdx, halfW, false);
    onProgress(15 + Math.round(((i + 1) / spreads.length) * 80), 'imposing-booklet');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

const DANGEROUS_ACTION_SUBTYPES = new Set(['URI', 'GoToR', 'Launch', 'SubmitForm', 'JavaScript']);

export async function executeStripHyperlinks(op: Extract<EverydayToolOperation, { readonly tool: 'strip-hyperlinks' }>, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly strippedLinksCount: number }> {
  onProgress(15, 'scanning-hyperlinks');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = doc.getPages();
  let strippedLinksCount = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots === undefined) continue;

    for (let j = annots.size() - 1; j >= 0; j -= 1) {
      const dict = annots.lookupMaybe(j, PDFDict);
      if (dict === undefined) continue;
      if (dict.get(PDFName.of('Subtype')) === PDFName.of('Link')) {
        annots.remove(j);
        strippedLinksCount += 1;
        continue;
      }
      const action = dict.lookupMaybe(PDFName.of('A'), PDFDict);
      if (action !== undefined) {
        const s = action.get(PDFName.of('S'));
        if (s instanceof PDFName && DANGEROUS_ACTION_SUBTYPES.has(s.decodeText())) {
          dict.delete(PDFName.of('A'));
          strippedLinksCount += 1;
        }
      }
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 70), 'stripping-hyperlinks');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return {
    strippedLinksCount,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}
