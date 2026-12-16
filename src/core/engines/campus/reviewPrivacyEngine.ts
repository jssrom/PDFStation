import fontkit from '@pdf-lib/fontkit';
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, StandardFonts, degrees, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, PreflightIssue, PreflightReport, VisualDiffPageSummary, VisualDiffReport } from '../../types.campus';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { clampCanvasDimensions, generateSecureRandomPassword, prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { loadMuPdfWasm } from '../wasm/wasmLoader';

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

const openPdfJs = openLocalPdfJsDocument;

export async function executeVisualDiff(
  op: Extract<CampusToolOperation, { readonly tool: 'visual-diff' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly diffReport: VisualDiffReport }> {
  if (typeof OffscreenCanvas === 'undefined') throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');

  onProgress(5, 'opening-drafts');
  const docA = await openPdfJs(getBytes(sourceBuffers, op.documentAId));
  const docB = await openPdfJs(getBytes(sourceBuffers, op.documentBId));
  const outDoc = await PDFDocument.create();
  const maxPages = Math.max(docA.numPages, docB.numPages);
  const pageSummaries: VisualDiffPageSummary[] = [];
  let changedPageCount = 0;

  try {
    for (let i = 0; i < maxPages; i += 1) {
      const pageNum = i + 1;
      const inA = pageNum <= docA.numPages;
      const inB = pageNum <= docB.numPages;

      if (!inA || !inB) {
        const isAdded = !inA;
        pageSummaries.push({ pageNumber: pageNum, diffPercent: 100, status: isAdded ? 'added' : 'removed' });
        changedPageCount += 1;

        const soloPage = isAdded ? await docB.getPage(pageNum) : await docA.getPage(pageNum);
        try {
          const rawVp = soloPage.getViewport({ scale: 1 });
          const clamped = clampCanvasDimensions(rawVp.width, rawVp.height);
          const vp = clamped.scaleFactor < 1 ? soloPage.getViewport({ scale: clamped.scaleFactor }) : rawVp;
          const c = new OffscreenCanvas(clamped.width, clamped.height);
          const ctx = c.getContext('2d');
          if (ctx !== null) {
            ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, clamped.width, clamped.height);
            await soloPage.render({ canvasContext: ctx, viewport: vp }).promise;
            ctx.fillStyle = isAdded ? 'rgba(16, 185, 129, 0.22)' : 'rgba(239, 68, 68, 0.22)';
            ctx.fillRect(0, 0, clamped.width, clamped.height);
            const jpgBlob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.84 });
            const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
            c.width = 0; c.height = 0;
            const emb = await outDoc.embedJpg(jpgBytes);
            const outPage = outDoc.addPage([rawVp.width, rawVp.height]);
            outPage.drawImage(emb, { x: 0, y: 0, width: rawVp.width, height: rawVp.height });
          }
        } finally {
          soloPage.cleanup();
        }
        onProgress(10 + Math.round(((i + 1) / Math.max(1, maxPages)) * 85), 'comparing-pages');
        continue;
      }

      const pageA = await docA.getPage(pageNum);
      const pageB = await docB.getPage(pageNum);
      try {
        const vpA = pageA.getViewport({ scale: 1 });
        const vpB = pageB.getViewport({ scale: 1 });
        const rawW = Math.max(1, Math.ceil(Math.max(vpA.width, vpB.width)));
        const rawH = Math.max(1, Math.ceil(Math.max(vpA.height, vpB.height)));
        const clamped = clampCanvasDimensions(rawW, rawH);
        const w = clamped.width;
        const h = clamped.height;

        const cA = new OffscreenCanvas(w, h);
        const cB = new OffscreenCanvas(w, h);
        const ctxA = cA.getContext('2d');
        const ctxB = cB.getContext('2d');
        if (ctxA === null || ctxB === null) continue;

        ctxA.fillStyle = '#ffffff'; ctxA.fillRect(0, 0, w, h);
        await pageA.render({ canvasContext: ctxA, viewport: clamped.scaleFactor < 1 ? pageA.getViewport({ scale: clamped.scaleFactor }) : vpA }).promise;
        ctxB.fillStyle = '#ffffff'; ctxB.fillRect(0, 0, w, h);
        await pageB.render({ canvasContext: ctxB, viewport: clamped.scaleFactor < 1 ? pageB.getViewport({ scale: clamped.scaleFactor }) : vpB }).promise;

        const dA = ctxA.getImageData(0, 0, w, h).data;
        const dB = ctxB.getImageData(0, 0, w, h).data;
        const diffCanvas = new OffscreenCanvas(w, h);
        const diffCtx = diffCanvas.getContext('2d');
        if (diffCtx === null) continue;
        const diffImg = diffCtx.createImageData(w, h);
        const out = diffImg.data;

        let changedPixels = 0;
        for (let p = 0; p < out.length; p += 4) {
          const delta = Math.abs((dA[p] ?? 255) - (dB[p] ?? 255)) + Math.abs((dA[p + 1] ?? 255) - (dB[p + 1] ?? 255)) + Math.abs((dA[p + 2] ?? 255) - (dB[p + 2] ?? 255));
          if (delta > 36) {
            changedPixels += 1;
            out[p] = 230; out[p + 1] = 35; out[p + 2] = 65; out[p + 3] = 255;
          } else {
            const faded = Math.min(255, Math.round((0.299 * (dB[p] ?? 255) + 0.587 * (dB[p + 1] ?? 255) + 0.114 * (dB[p + 2] ?? 255)) * 0.55 + 115));
            out[p] = faded; out[p + 1] = faded; out[p + 2] = faded; out[p + 3] = 255;
          }
        }
        diffCtx.putImageData(diffImg, 0, 0);
        const jpgBlob = await diffCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.84 });
        const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
        cA.width = 0; cB.width = 0; diffCanvas.width = 0;

        const diffPercent = Number(((changedPixels / Math.max(1, w * h)) * 100).toFixed(2));
        const isChanged = diffPercent >= 0.05;
        if (isChanged) changedPageCount += 1;
        pageSummaries.push({ pageNumber: pageNum, diffPercent, status: isChanged ? 'changed' : 'identical' });

        const emb = await outDoc.embedJpg(jpgBytes);
        const outPage = outDoc.addPage([rawW, rawH]);
        outPage.drawImage(emb, { x: 0, y: 0, width: rawW, height: rawH });
      } finally {
        pageA.cleanup();
        pageB.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, maxPages)) * 85), 'comparing-pages');
    }
  } finally {
    await docA.destroy();
    await docB.destroy();
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return {
    diffReport: { docAPages: docA.numPages, docBPages: docB.numPages, changedPageCount, pages: pageSummaries },
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

export async function executeTrueRedaction(
  op: Extract<CampusToolOperation, { readonly tool: 'true-redaction' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.boxes.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No redaction areas specified.');
  if (typeof OffscreenCanvas === 'undefined') throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');

  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const total = srcDoc.getPageCount();

  for (const box of op.boxes) {
    if (box.pageIndex < 0 || box.pageIndex >= total) {
      throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Redaction page ${String(box.pageIndex + 1)} is out of bounds (1-${String(total)}).`);
    }
    if (box.widthRatio <= 0 || box.heightRatio <= 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Every redaction region must have non-zero width and height.');
    }
  }

  const pdfJsDoc = await openPdfJs(bytes);
  const outDoc = await PDFDocument.create();
  const baseScale = op.dpi / 72;

  const boxesByPage = new Map<number, typeof op.boxes>();
  for (const box of op.boxes) boxesByPage.set(box.pageIndex, [...(boxesByPage.get(box.pageIndex) ?? []), box]);

  try {
    for (let i = 0; i < total; i += 1) {
      const pageBoxes = boxesByPage.get(i);
      if (pageBoxes === undefined || pageBoxes.length === 0) {
        const [copied] = await outDoc.copyPages(srcDoc, [i]);
        if (copied !== undefined) outDoc.addPage(copied);
      } else {
        const jsPage = await pdfJsDoc.getPage(i + 1);
        try {
          const baseVp = jsPage.getViewport({ scale: 1 });
          const rawVp = jsPage.getViewport({ scale: baseScale });
          const clamped = clampCanvasDimensions(rawVp.width, rawVp.height);
          const vp = clamped.scaleFactor < 1 ? jsPage.getViewport({ scale: baseScale * clamped.scaleFactor }) : rawVp;
          const canvas = new OffscreenCanvas(clamped.width, clamped.height);
          const ctx = canvas.getContext('2d');
          if (ctx === null) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Failed to initialize 2D context for secure redaction.');

          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          await jsPage.render({ canvasContext: ctx, viewport: vp }).promise;

          ctx.fillStyle = '#000000';
          for (const box of pageBoxes) {
            ctx.fillRect(
              Math.round(box.xRatio * canvas.width),
              Math.round(box.yRatio * canvas.height),
              Math.max(1, Math.round(box.widthRatio * canvas.width)),
              Math.max(1, Math.round(box.heightRatio * canvas.height)),
            );
          }
          const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
          const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
          canvas.width = 0; canvas.height = 0;
          const emb = await outDoc.embedPng(pngBytes);
          const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
          outPage.drawImage(emb, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
        } finally {
          jsPage.cleanup();
        }
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 85), 'redacting-pages');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  outDoc.catalog.delete(PDFName.of('Metadata'));
  delete outDoc.context.trailerInfo.Info;

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executePrintPreflight(
  op: Extract<CampusToolOperation, { readonly tool: 'print-preflight' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<PreflightReport> {
  onProgress(15, 'auditing-print-readiness');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const sizeSet = new Set<string>();
  for (const p of pages) sizeSet.add(`${String(Math.round((p.getWidth() / 72) * 25.4))}×${String(Math.round((p.getHeight() / 72) * 25.4))} mm`);
  const uniquePageSizes = Array.from(sizeSet);
  let lowDpiImageCount = 0;
  let unembeddedFontCount = 0;

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      const wObj = obj.dict.get(PDFName.of('Width'));
      const hObj = obj.dict.get(PDFName.of('Height'));
      const wPx = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
      const hPx = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
      if (wPx > 64 && hPx > 64 && Math.max(wPx, hPx) < 900) lowDpiImageCount += 1;
    } else if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('FontDescriptor')) {
      if (!obj.has(PDFName.of('FontFile')) && !obj.has(PDFName.of('FontFile2')) && !obj.has(PDFName.of('FontFile3'))) unembeddedFontCount += 1;
    }
  }

  const issues: PreflightIssue[] = [
    uniquePageSizes.length <= 1
      ? { severity: 'pass', code: 'PAGE_SIZES_UNIFORM', message: `All ${String(pages.length)} pages share uniform dimensions (${uniquePageSizes[0] ?? 'N/A'}).` }
      : { severity: 'warn', code: 'MIXED_PAGE_SIZES', message: `Detected ${String(uniquePageSizes.length)} mixed page sizes: ${uniquePageSizes.join(', ')}.` },
    lowDpiImageCount === 0
      ? { severity: 'pass', code: 'IMAGES_PRINT_READY', message: 'No low-resolution raster images detected.' }
      : { severity: 'warn', code: 'LOW_DPI_IMAGES', message: `Found ${String(lowDpiImageCount)} low-resolution image(s) for A4 print.` },
    unembeddedFontCount === 0
      ? { severity: 'pass', code: 'FONTS_OK', message: 'All detected font descriptors include embedded font data.' }
      : { severity: 'fail', code: 'UNEMBEDDED_FONTS', message: `Detected ${String(unembeddedFontCount)} unembedded font descriptor(s).` },
  ];
  if (doc.isEncrypted) issues.push({ severity: 'fail', code: 'ENCRYPTED_OR_SIGNED', message: 'Document is encrypted; unlock before printing.' });

  onProgress(100, 'done');
  return { pageCount: pages.length, uniquePageSizes, lowDpiImageCount, unembeddedFontCount, issues, readyForPrint: issues.every((issue) => issue.severity !== 'fail') };
}

export async function executeStripHeaderFooter(
  op: Extract<CampusToolOperation, { readonly tool: 'strip-header-footer' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-source');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const topPt = Math.max(0, op.topMm * MM_TO_PT);
  const bottomPt = Math.max(0, op.bottomMm * MM_TO_PT);
  const leftPt = Math.max(0, op.leftMm * MM_TO_PT);
  const rightPt = Math.max(0, op.rightMm * MM_TO_PT);
  const pages = doc.getPages();

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const box = page.getMediaBox();
    if (op.whiteoutInsteadOfCrop) {
      if (topPt > 0) page.drawRectangle({ x: box.x, y: box.y + box.height - topPt, width: box.width, height: topPt, color: rgb(1, 1, 1) });
      if (bottomPt > 0) page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: bottomPt, color: rgb(1, 1, 1) });
      if (leftPt > 0) page.drawRectangle({ x: box.x, y: box.y, width: leftPt, height: box.height, color: rgb(1, 1, 1) });
      if (rightPt > 0) page.drawRectangle({ x: box.x + box.width - rightPt, y: box.y, width: rightPt, height: box.height, color: rgb(1, 1, 1) });
    } else {
      const nextW = Math.max(72, box.width - leftPt - rightPt);
      const nextH = Math.max(72, box.height - topPt - bottomPt);
      page.setCropBox(box.x + leftPt, box.y + bottomPt, nextW, nextH);
      page.setMediaBox(box.x + leftPt, box.y + bottomPt, nextW, nextH);
    }
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 80), 'stripping-margins');
  }

  const saved = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeShareSafePreset(
  op: Extract<CampusToolOperation, { readonly tool: 'share-safe-preset' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (/[,=]/.test(op.ownerPassword)) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', "Owner password cannot contain ',' or '=' characters.");
  }

  onProgress(10, 'wiping-metadata');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]);
  doc.setCreator(''); doc.setProducer(''); doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0));
  doc.catalog.delete(PDFName.of('Metadata'));
  delete doc.context.trailerInfo.Info;

  const wmText = op.watermarkText.trim();
  if (wmText.length > 0) {
    onProgress(35, 'stamping-watermark');
    const unicodeFontBytes =
      op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0
        ? op.arabicFontBytes
        : null;
    const hasUnicodeFont = unicodeFontBytes !== null;
    let font;
    if (unicodeFontBytes !== null) {
      doc.registerFontkit(fontkit);
      font = await doc.embedFont(new Uint8Array(unicodeFontBytes), {
        subset: true,
        features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
      });
    } else {
      font = await doc.embedFont(StandardFonts.Helvetica);
    }
    const safeText = hasUnicodeFont ? prepareArabicPdfText(wmText) : sanitizeForWinAnsi(wmText);
    if (safeText.length > 0) {
      for (const page of doc.getPages()) {
        const { width, height } = page.getSize();
        page.drawText(safeText, { x: width * 0.2, y: height * 0.35, size: 32, font, color: rgb(0.45, 0.5, 0.6), opacity: 0.18, rotate: degrees(45) });
      }
    }
  }

  const intermediate = await doc.save({ useObjectStreams: true });
  onProgress(70, 'locking-with-aes256');
  const mupdf = await loadMuPdfWasm();
  const muDoc = mupdf.PDFDocument.openDocument(intermediate, 'application/pdf');
  try {
    const safeOwnerPw = op.ownerPassword.trim().length > 0 ? op.ownerPassword.trim() : generateSecureRandomPassword(24);
    const lockedBytes = muDoc.saveToBuffer(`encrypt=aes-256,owner-password=${safeOwnerPw},permissions=4,garbage=4,compress`).asUint8Array();
    onProgress(100, 'done');
    return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: lockedBytes.byteLength, buffer: toIndependentBuffer(lockedBytes) }];
  } finally {
    muDoc.destroy();
  }
}
