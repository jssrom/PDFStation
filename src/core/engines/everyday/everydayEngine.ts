import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PageSizes,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { EverydayToolOperation, QuickStampKind } from '../../types.everyday';
import type { ProgressCallback } from '../structural/structuralEngine';
import { generateQrMatrix } from './qrEncoder';

interface PdfJsViewport { readonly width: number; readonly height: number; }
interface PdfJsPage {
  getViewport(params: { readonly scale: number }): PdfJsViewport;
  render(params: { readonly canvasContext: OffscreenCanvasRenderingContext2D; readonly viewport: PdfJsViewport }): { readonly promise: Promise<void> };
  cleanup(): void;
}
interface PdfJsDocument { readonly numPages: number; getPage(pageNumber: number): Promise<PdfJsPage>; destroy(): Promise<void>; }
interface PdfJsModule { getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): { readonly promise: Promise<PdfJsDocument> }; }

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

async function embedAnyImage(
  doc: PDFDocument,
  buffer: ArrayBuffer,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): Promise<PDFImage> {
  const bytes = new Uint8Array(buffer);
  if (mimeType === 'image/jpeg') return await doc.embedJpg(bytes);
  if (mimeType === 'image/png') return await doc.embedPng(bytes);

  const blob = new Blob([toIndependentBuffer(bytes)], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', '2D context unavailable.');
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    return await doc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
  } finally {
    bitmap.close();
  }
}

async function loadFont(doc: PDFDocument, arabicFontBytes: ArrayBuffer | undefined, bold = false): Promise<PDFFont> {
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    return await doc.embedFont(new Uint8Array(arabicFontBytes), {
      subset: true,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
  }
  return await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
}

/**
 * Everyday Feature 6: ID Card Front & Back on a single A4 page at real ISO/IEC 7810 ID-1 size (85.6 x 53.98 mm)
 */
export async function executeIdCardMerge(
  op: Extract<EverydayToolOperation, { readonly tool: 'id-card-merge' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'embedding-id-cards');
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();

  const frontImg = await embedAnyImage(doc, op.frontImage.buffer, op.frontImage.mimeType);
  const backImg = await embedAnyImage(doc, op.backImage.buffer, op.backImage.mimeType);

  // ISO/IEC 7810 ID-1 real physical card size = 85.60 × 53.98 mm
  const cardW = (op.realCardScale ? 85.6 : 115) * MM_TO_PT;
  const cardH = (op.realCardScale ? 53.98 : 72.5) * MM_TO_PT;
  const gap = 36;

  const drawCard = (img: PDFImage, centerY: number): void => {
    const x = (width - cardW) / 2;
    const y = centerY - cardH / 2;

    const scale = Math.min(cardW / img.width, cardH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    page.drawImage(img, {
      x: x + (cardW - drawW) / 2,
      y: y + (cardH - drawH) / 2,
      width: drawW,
      height: drawH,
    });

    if (op.drawCutGuides) {
      page.drawRectangle({
        x,
        y,
        width: cardW,
        height: cardH,
        borderColor: rgb(0.68, 0.72, 0.78),
        borderWidth: 0.75,
        borderDashArray: [4, 3],
      });
    }
  };

  drawCard(frontImg, height / 2 + cardH / 2 + gap / 2);
  drawCard(backImg, height / 2 - cardH / 2 - gap / 2);

  onProgress(90, 'saving-pdf');
  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 7: Type & Fill Anywhere (Text, Checkmarks, Circles over any PDF including scanned forms)
 */
export async function executeTypeAndFill(
  op: Extract<EverydayToolOperation, { readonly tool: 'type-and-fill' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.items.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one text or mark item.');
  }
  onProgress(15, 'loading-form');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await loadFont(doc, op.arabicFontBytes, false);
  const pages = doc.getPages();

  for (let i = 0; i < op.items.length; i += 1) {
    const item = op.items[i];
    if (item === undefined) continue;
    const page = pages[Math.max(0, Math.min(pages.length - 1, item.pageNumber - 1))];
    if (page === undefined) continue;

    const { width, height } = page.getSize();
    const x = Math.max(8, Math.min(width - 8, item.xRatio * width));
    const y = Math.max(8, Math.min(height - 8, height - item.yRatio * height));
    const color = rgb(0.08, 0.14, 0.28);

    if (item.kind === 'checkmark') {
      const s = Math.max(8, item.fontSize);
      page.drawLine({ start: { x, y: y + s * 0.35 }, end: { x: x + s * 0.35, y }, thickness: 2, color });
      page.drawLine({ start: { x: x + s * 0.35, y }, end: { x: x + s, y: y + s * 0.85 }, thickness: 2, color });
    } else if (item.kind === 'circle') {
      page.drawCircle({ x, y, size: Math.max(5, item.fontSize * 0.55), borderColor: color, borderWidth: 1.5 });
    } else if (item.text.trim().length > 0) {
      const safeText =
        op.arabicFontBytes !== undefined
          ? item.text
          : item.text.replace(/[^\x20-\x7E]/g, ' ').trim();
      if (safeText.length > 0) {
        page.drawText(safeText, { x, y, size: Math.max(8, item.fontSize), font, color });
      }
    }
    onProgress(20 + Math.round(((i + 1) / op.items.length) * 70), 'filling-form');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

const STAMP_META: Readonly<
  Record<QuickStampKind, { readonly en: string; readonly ar: string; readonly color: readonly [number, number, number] }>
> = {
  'true-copy': { en: 'TRUE COPY', ar: 'نسخة طبق الأصل', color: [0.06, 0.35, 0.68] },
  paid: { en: 'PAID', ar: 'مدفوع', color: [0.04, 0.52, 0.32] },
  approved: { en: 'APPROVED', ar: 'معتمد', color: [0.05, 0.48, 0.3] },
  draft: { en: 'DRAFT', ar: 'مسودة', color: [0.45, 0.48, 0.54] },
  urgent: { en: 'URGENT', ar: 'عاجل', color: [0.78, 0.12, 0.16] },
};

/**
 * Everyday Feature 8: Quick Stamps (True Copy, Paid, Approved, Draft, Urgent)
 */
export async function executeQuickStamp(
  op: Extract<EverydayToolOperation, { readonly tool: 'quick-stamp' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'stamping-document');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await loadFont(doc, op.arabicFontBytes, true);
  const meta = STAMP_META[op.stampKind];
  const stampColor = rgb(meta.color[0], meta.color[1], meta.color[2]);

  const rawLabel =
    op.customLabel !== undefined && op.customLabel.trim().length > 0
      ? op.customLabel.trim()
      : op.arabicFontBytes !== undefined
        ? meta.ar
        : meta.en;

  const label = op.arabicFontBytes !== undefined ? rawLabel : rawLabel.replace(/[^\x20-\x7E]/g, '').trim() || meta.en;
  const fontSize = Math.round(18 * Math.min(1.6, Math.max(0.7, op.scale)));
  const textW = font.widthOfTextAtSize(label, fontSize);
  const padX = 14;
  const padY = 8;
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;

  const pages = doc.getPages();
  const targets = op.applyToAllPages
    ? pages
    : [pages[Math.max(0, Math.min(pages.length - 1, op.targetPageNumber - 1))]];

  for (const page of targets) {
    if (page === undefined) continue;
    const { width, height } = page.getSize();
    const margin = 42;
    let x = width - boxW - margin;
    let y = height - boxH - margin;
    if (op.placement === 'top-left') { x = margin; y = height - boxH - margin; }
    else if (op.placement === 'bottom-left') { x = margin; y = margin; }
    else if (op.placement === 'bottom-right') { x = width - boxW - margin; y = margin; }
    else if (op.placement === 'center') { x = (width - boxW) / 2; y = (height - boxH) / 2; }

    page.drawRectangle({
      x,
      y,
      width: boxW,
      height: boxH,
      borderColor: stampColor,
      borderWidth: 2.2,
      opacity: 0.88,
      rotate: degrees(-10),
    });
    page.drawText(label, {
      x: x + padX,
      y: y + padY + 2,
      size: fontSize,
      font,
      color: stampColor,
      opacity: 0.9,
      rotate: degrees(-10),
    });
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 9: Receipts Binder (A4 pages + Store / Date / Amount caption bar + optional Summary Page)
 */
export async function executeReceiptsBinder(
  op: Extract<EverydayToolOperation, { readonly tool: 'receipts-binder' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.receipts.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one receipt photo.');
  }
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  if (op.includeSummaryCover) {
    const cover = doc.addPage(PageSizes.A4);
    const { width, height } = cover.getSize();
    cover.drawText('Receipts & Expenses Binder', { x: 48, y: height - 72, size: 20, font: bold, color: rgb(0.08, 0.2, 0.38) });
    cover.drawText(`Total Receipts: ${String(op.receipts.length)}   |   Generated: ${new Date().toISOString().slice(0, 10)}`, {
      x: 48,
      y: height - 98,
      size: 11,
      font,
      color: rgb(0.35, 0.4, 0.48),
    });

    let y = height - 140;
    op.receipts.forEach((r, idx) => {
      if (y < 60) return;
      const store = (r.storeName || r.fileName).replace(/[^\x20-\x7E]/g, ' ').trim();
      const date = (r.purchaseDate || '-').replace(/[^\x20-\x7E]/g, ' ');
      const amt = (r.amountText || '-').replace(/[^\x20-\x7E]/g, ' ');
      cover.drawText(`${String(idx + 1)}. ${store.slice(0, 42)}`, { x: 48, y, size: 11, font });
      cover.drawText(date.slice(0, 14), { x: width - 210, y, size: 11, font, color: rgb(0.3, 0.35, 0.42) });
      cover.drawText(amt.slice(0, 16), { x: width - 110, y, size: 11, font: bold });
      y -= 22;
    });
  }

  for (let i = 0; i < op.receipts.length; i += 1) {
    const r = op.receipts[i];
    if (r === undefined) continue;
    const page = doc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();
    const img = await embedAnyImage(doc, r.buffer, r.mimeType);

    const footerH = 54;
    const margin = 32;
    const availW = width - margin * 2;
    const availH = height - margin * 2 - footerH;
    const scale = Math.min(availW / img.width, availH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;

    page.drawImage(img, {
      x: (width - drawW) / 2,
      y: margin + footerH + (availH - drawH) / 2,
      width: drawW,
      height: drawH,
    });

    page.drawRectangle({ x: margin, y: margin, width: availW, height: footerH - 8, color: rgb(0.95, 0.96, 0.98), borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 0.75 });
    const caption = `#${String(i + 1)}  Store: ${(r.storeName || r.fileName).replace(/[^\x20-\x7E]/g, ' ')}   |   Date: ${(r.purchaseDate || '-').replace(/[^\x20-\x7E]/g, ' ')}   |   Amount: ${(r.amountText || '-').replace(/[^\x20-\x7E]/g, ' ')}`;
    page.drawText(caption.slice(0, 95), { x: margin + 12, y: margin + 18, size: 10, font: bold, color: rgb(0.12, 0.16, 0.24) });
    onProgress(15 + Math.round(((i + 1) / op.receipts.length) * 80), 'binding-receipts');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 10: Offline QR Code Stamper (crisp vector QR drawn directly in PDF)
 */
export async function executeQrStamper(
  op: Extract<EverydayToolOperation, { readonly tool: 'qr-stamper' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'generating-qr-matrix');
  const qr = generateQrMatrix(op.payload);
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const qrSizePt = Math.max(48, Math.min(200, op.sizeMm * MM_TO_PT));
  const quietZone = 2;
  const totalModules = qr.size + quietZone * 2;
  const cellPt = qrSizePt / totalModules;

  const pages = doc.getPages();
  const targets =
    op.pageNumber === 0
      ? pages
      : [pages[Math.max(0, Math.min(pages.length - 1, op.pageNumber - 1))]];

  for (const page of targets) {
    if (page === undefined) continue;
    const { width, height } = page.getSize();
    const margin = 28;
    const captionH = op.caption.trim().length > 0 ? 14 : 0;

    const x0 = op.placement === 'top-left' || op.placement === 'bottom-left' ? margin : width - qrSizePt - margin;
    const y0 = op.placement === 'bottom-left' || op.placement === 'bottom-right' ? margin + captionH : height - qrSizePt - margin;

    // White quiet-zone backing box
    page.drawRectangle({ x: x0, y: y0, width: qrSizePt, height: qrSizePt, color: rgb(1, 1, 1), borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 0.5 });

    for (let row = 0; row < qr.size; row += 1) {
      const rowData = qr.modules[row];
      if (rowData === undefined) continue;
      for (let col = 0; col < qr.size; col += 1) {
        if (rowData[col] === true) {
          page.drawRectangle({
            x: x0 + (col + quietZone) * cellPt,
            y: y0 + qrSizePt - (row + quietZone + 1) * cellPt,
            width: cellPt + 0.15,
            height: cellPt + 0.15,
            color: rgb(0.05, 0.07, 0.12),
          });
        }
      }
    }

    const cleanCap = op.caption.replace(/[^\x20-\x7E]/g, ' ').trim();
    if (cleanCap.length > 0) {
      const tw = font.widthOfTextAtSize(cleanCap, 8);
      page.drawText(cleanCap, { x: x0 + Math.max(0, (qrSizePt - tw) / 2), y: y0 - 11, size: 8, font, color: rgb(0.25, 0.3, 0.38) });
    }
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 12: Replace Single Page
 */
export async function executeReplacePage(
  op: Extract<EverydayToolOperation, { readonly tool: 'replace-page' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-documents');
  const baseDoc = await PDFDocument.load(getBytes(sourceBuffers, op.baseDocumentId), { updateMetadata: false });
  const replDoc = await PDFDocument.load(getBytes(sourceBuffers, op.replacementDocumentId), { updateMetadata: false });

  const baseCount = baseDoc.getPageCount();
  const targetIdx = op.targetPageNumber - 1;
  const replIdx = op.replacementSourcePage - 1;

  if (targetIdx < 0 || targetIdx >= baseCount) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Target page ${String(op.targetPageNumber)} is out of bounds (1-${String(baseCount)}).`);
  }
  if (replIdx < 0 || replIdx >= replDoc.getPageCount()) {
    throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Replacement page ${String(op.replacementSourcePage)} is out of bounds.`);
  }

  const outDoc = await PDFDocument.create();
  for (let i = 0; i < baseCount; i += 1) {
    if (i === targetIdx) {
      const [replPage] = await outDoc.copyPages(replDoc, [replIdx]);
      if (replPage !== undefined) outDoc.addPage(replPage);
    } else {
      const [origPage] = await outDoc.copyPages(baseDoc, [i]);
      if (origPage !== undefined) outDoc.addPage(origPage);
    }
    onProgress(20 + Math.round(((i + 1) / baseCount) * 75), 'replacing-page');
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 13: Reverse Page Order
 */
export async function executeReversePages(
  op: Extract<EverydayToolOperation, { readonly tool: 'reverse-pages' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'reversing-order');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const count = srcDoc.getPageCount();
  const reversedIndices = Array.from({ length: count }, (_, i) => count - 1 - i);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, reversedIndices);
  for (const p of copied) outDoc.addPage(p);
  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 14: Grayscale Converter (saves color ink on home printers)
 */
export async function executeGrayscalePdf(
  op: Extract<EverydayToolOperation, { readonly tool: 'grayscale-pdf' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  const pdfJsDoc = await pdfjs.getDocument({ data: getBytes(sourceBuffers, op.documentId).slice(0), useWorkerFetch: false }).promise;
  const outDoc = await PDFDocument.create();
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale });
        const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(vp.width)), Math.max(1, Math.ceil(vp.height)));
        const ctx = canvas.getContext('2d');
        if (ctx === null) continue;
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imgData.data;
        for (let p = 0; p < data.length; p += 4) {
          const gray = Math.round(0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255));
          data[p] = gray; data[p + 1] = gray; data[p + 2] = gray;
        }
        ctx.putImageData(imgData, 0, 0);

        const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
        const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
        canvas.width = 0; canvas.height = 0;

        const emb = await outDoc.embedJpg(jpgBytes);
        const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
        outPage.drawImage(emb, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
      } finally {
        page.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, pdfJsDoc.numPages)) * 85), 'converting-grayscale');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Pure saddle-stitch booklet sheet pairing calculation (exported for unit tests!)
 * Pads page count to multiple of 4. Returns pairs of [leftPageIdx | null, rightPageIdx | null] (0-based).
 */
export function computeBookletSpreads(
  totalPages: number,
  rtlBinding: boolean,
): readonly (readonly [number | null, number | null])[] {
  const padded = Math.max(4, Math.ceil(totalPages / 4) * 4);
  const spreads: (readonly [number | null, number | null])[] = [];

  for (let sheet = 0; sheet < padded / 4; sheet += 1) {
    const outerBack = padded - 1 - sheet * 2;
    const outerFront = sheet * 2;
    const innerLeft = sheet * 2 + 1;
    const innerRight = padded - 2 - sheet * 2;

    const toNullable = (idx: number): number | null => (idx < totalPages ? idx : null);

    // Front of physical sheet, then Back of physical sheet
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

/**
 * Everyday Feature 15: Booklet Maker (Double-sided fold imposition onto landscape A4)
 */
export async function executeBookletMaker(
  op: Extract<EverydayToolOperation, { readonly tool: 'booklet-maker' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'computing-booklet-imposition');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  const outDoc = await PDFDocument.create();
  for (const p of srcPages) {
    if (!p.node.has(PDFName.of('Contents'))) {
      p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
  }
  const embedded = await outDoc.embedPages(srcPages);
  const spreads = computeBookletSpreads(srcPages.length, op.rtlBinding);

  const sheetW = PageSizes.A4[1]; // Landscape A4 width
  const sheetH = PageSizes.A4[0]; // Landscape A4 height
  const halfW = sheetW / 2;
  const margin = 16;

  for (let i = 0; i < spreads.length; i += 1) {
    const spread = spreads[i];
    if (spread === undefined) continue;
    const sheet = outDoc.addPage([sheetW, sheetH]);

    // Light center fold guide
    sheet.drawLine({ start: { x: halfW, y: 12 }, end: { x: halfW, y: sheetH - 12 }, thickness: 0.4, color: rgb(0.84, 0.87, 0.91), dashArray: [4, 4] });

    const [leftIdx, rightIdx] = spread;
    const drawHalf = (idx: number | null, offsetX: number): void => {
      if (idx === null) return;
      const emb = embedded[idx];
      if (emb === undefined) return;
      const scale = Math.min((halfW - margin * 2) / Math.max(1, emb.width), (sheetH - margin * 2) / Math.max(1, emb.height));
      const drawW = emb.width * scale;
      const drawH = emb.height * scale;
      sheet.drawPage(emb, { x: offsetX + (halfW - drawW) / 2, y: (sheetH - drawH) / 2, width: drawW, height: drawH });
    };

    drawHalf(leftIdx, 0);
    drawHalf(rightIdx, halfW);
    onProgress(15 + Math.round(((i + 1) / spreads.length) * 80), 'imposing-booklet');
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Everyday Feature 16: Strip Hyperlinks (removes /Subtype /Link annotations & tracking URLs)
 */
export async function executeStripHyperlinks(
  op: Extract<EverydayToolOperation, { readonly tool: 'strip-hyperlinks' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly strippedLinksCount: number }> {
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
      const subtype = dict.get(PDFName.of('Subtype'));
      if (subtype === PDFName.of('Link')) {
        annots.remove(j);
        strippedLinksCount += 1;
      }
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 70), 'stripping-hyperlinks');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return {
    strippedLinksCount,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}
