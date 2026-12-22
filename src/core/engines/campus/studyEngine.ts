import { PDFArray, PDFDict, PDFDocument, PDFName, PageSizes, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, NotePagePattern } from '../../types.campus';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { detectIncrementalRevealSlides } from '../../utils/top10UpgradesUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  docId: DocumentId,
): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  }
  return new Uint8Array(buf);
}

function ensureEmbeddablePages(pages: readonly PDFPage[]): void {
  for (const page of pages) {
    if (!page.node.has(PDFName.of('Contents'))) {
      page.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
  }
}

export async function executeNupHandout(
  op: Extract<CampusToolOperation, { readonly tool: 'nup-handout' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(5, 'loading-source');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), {
    updateMetadata: false,
  });
  const allSrcPages = srcDoc.getPages();
  if (allSrcPages.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');
  }

  let srcPages = allSrcPages;
  if (op.deduplicateRevealSlides === true && allSrcPages.length > 1) {
    onProgress(12, 'deduplicating-reveal-slides');
    try {
      const jsDoc = await openLocalPdfJsDocument(getBytes(sourceBuffers, op.documentId));
      const slideTexts: string[] = [];
      try {
        for (let i = 0; i < jsDoc.numPages; i += 1) {
          const p = await jsDoc.getPage(i + 1);
          try {
            const tc = await p.getTextContent();
            slideTexts.push(tc.items.map((it) => it.str ?? '').join(' '));
          } finally {
            p.cleanup();
          }
        }
      } finally {
        await jsDoc.destroy();
      }
      const plan = detectIncrementalRevealSlides(slideTexts);
      if (plan.removedCount > 0 && plan.keptIndices0.length > 0) {
        srcPages = plan.keptIndices0
          .map((idx0) => allSrcPages[idx0])
          .filter((p): p is PDFPage => p !== undefined);
      }
    } catch {
      srcPages = allSrcPages;
    }
  }

  const outDoc = await PDFDocument.create();
  const baseA4 = PageSizes.A4;
  const sheetW = op.orientation === 'landscape' ? baseA4[1] : baseA4[0];
  const sheetH = op.orientation === 'landscape' ? baseA4[0] : baseA4[1];
  const margin = 24;
  const gap = 14;

  const cols = op.includeNotesLines
    ? op.orientation === 'landscape' && op.slidesPerPage >= 4
      ? 2
      : 1
    : op.orientation === 'landscape'
      ? op.slidesPerPage === 6
        ? 3
        : 2
      : op.slidesPerPage === 2
        ? 1
        : 2;
  const rows = Math.ceil(op.slidesPerPage / cols);
  const cellW = (sheetW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (sheetH - margin * 2 - gap * (rows - 1)) / rows;

  ensureEmbeddablePages(srcPages);
  // Optional top repeated title-bar trim (Student 4)
  const trimPct = Math.min(0.25, Math.max(0, (op.trimHeaderPercent ?? 0) / 100));
  if (trimPct > 0) {
    for (const p of srcPages) {
      const box = p.getCropBox();
      p.setCropBox(box.x, box.y, box.width, Math.max(36, box.height * (1 - trimPct)));
    }
  }

  const embeddedPages = await outDoc.embedPages(srcPages);
  const labelFont = op.includeSlideNumbers === true ? await outDoc.embedFont(StandardFonts.Helvetica) : null;
  const numFooterH = op.includeSlideNumbers === true ? 12 : 0;

  for (let i = 0; i < embeddedPages.length; i += op.slidesPerPage) {
    const sheet = outDoc.addPage([sheetW, sheetH]);
    const chunk = embeddedPages.slice(i, i + op.slidesPerPage);

    for (let slot = 0; slot < chunk.length; slot += 1) {
      const embedded = chunk[slot];
      if (embedded === undefined) continue;

      const r = Math.floor(slot / cols);
      const rawC = slot % cols;
      // Arabic RTL decks place slide 1 on the right column, slide 2 on the left
      const c = op.rtlOrder === true ? cols - 1 - rawC : rawC;
      const cellX = margin + c * (cellW + gap);
      const cellY = sheetH - margin - (r + 1) * cellH - r * gap;

      const slideAreaW = op.includeNotesLines ? cellW * 0.54 : cellW;
      const slideAreaH = Math.max(20, cellH - numFooterH);
      const scale = Math.min(
        slideAreaW / Math.max(1, embedded.width),
        slideAreaH / Math.max(1, embedded.height),
      );
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      const slideOriginX = op.includeNotesLines && op.rtlOrder === true ? cellX + cellW - slideAreaW : cellX;
      const drawX = slideOriginX + (slideAreaW - drawW) / 2;
      const drawY = cellY + numFooterH + (slideAreaH - drawH) / 2;

      sheet.drawPage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
      sheet.drawRectangle({
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
        borderColor: rgb(0.75, 0.78, 0.84),
        borderWidth: 0.75,
      });

      if (labelFont !== null) {
        const slideLabel = String(i + slot + 1);
        const tw = labelFont.widthOfTextAtSize(slideLabel, 8.5);
        sheet.drawText(slideLabel, {
          x: drawX + (drawW - tw) / 2,
          y: cellY + 2,
          size: 8.5,
          font: labelFont,
          color: rgb(0.38, 0.43, 0.52),
        });
      }

      if (op.includeNotesLines) {
        const notesStartX = op.rtlOrder === true ? cellX : cellX + slideAreaW + 14;
        const notesEndX = op.rtlOrder === true ? cellX + cellW - slideAreaW - 14 : cellX + cellW;
        for (let ly = cellY + 12; ly < cellY + cellH - 8; ly += 18) {
          sheet.drawLine({
            start: { x: notesStartX, y: ly },
            end: { x: notesEndX, y: ly },
            thickness: 0.5,
            color: rgb(0.78, 0.82, 0.88),
          });
        }
      }
    }

    onProgress(10 + Math.round(((i + chunk.length) / embeddedPages.length) * 85), 'building-handout');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

function drawNotePattern(page: ReturnType<PDFDocument['addPage']>, pattern: NotePagePattern): void {
  if (pattern === 'blank') return;
  const { width, height } = page.getSize();
  const margin = 36;
  const lineColor = rgb(0.82, 0.86, 0.92);

  if (pattern === 'ruled') {
    for (let y = margin; y <= height - margin; y += 22) {
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.5, color: lineColor });
    }
    return;
  }

  if (pattern === 'grid') {
    for (let y = margin; y <= height - margin; y += 18) {
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.4, color: lineColor });
    }
    for (let x = margin; x <= width - margin; x += 18) {
      page.drawLine({ start: { x, y: margin }, end: { x, y: height - margin }, thickness: 0.4, color: lineColor });
    }
    return;
  }

  for (let y = margin; y <= height - margin; y += 18) {
    for (let x = margin; x <= width - margin; x += 18) {
      page.drawCircle({ x, y, size: 0.9, color: rgb(0.68, 0.72, 0.8) });
    }
  }
}

export async function executeInsertNotePages(
  op: Extract<CampusToolOperation, { readonly tool: 'insert-note-pages' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-source');
  // B2: Edit srcDoc in place so bookmarks, metadata, form fields, and page labels are preserved!
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const total = doc.getPageCount();
  const interval = Math.max(1, Math.floor(op.interval));

  if (op.mode === 'at-end') {
    const lastPage = doc.getPages().at(-1);
    const dims: [number, number] =
      lastPage !== undefined ? [lastPage.getWidth(), lastPage.getHeight()] : [PageSizes.A4[0], PageSizes.A4[1]];
    for (let n = 0; n < interval; n += 1) {
      const notePage = doc.addPage(dims);
      drawNotePattern(notePage, op.pattern);
    }
  } else {
    // Insert from back to front so earlier page indices remain valid
    for (let i = total - 1; i >= 0; i -= 1) {
      const shouldInsert = op.mode === 'after-each' || (i + 1) % interval === 0;
      if (shouldInsert) {
        const refPage = doc.getPage(i);
        const { width, height } = refPage.getSize();
        const notePage = doc.insertPage(i + 1, [width, height]);
        drawNotePattern(notePage, op.pattern);
      }
      onProgress(10 + Math.round(((total - i) / Math.max(1, total)) * 80), 'inserting-notes');
    }
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

const STUDY_ANNOT_SUBTYPES = new Set([
  '/Highlight', '/Text', '/FreeText', '/Ink', '/Underline', '/Squiggly', '/StrikeOut', '/Square', '/Circle', '/Stamp',
]);

export async function executeExtractAnnotated(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-annotated' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'scanning-annotations');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = srcDoc.getPages();
  const annotatedIndices: number[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const annotsRaw = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annotsRaw === undefined) continue;

    for (let j = 0; j < annotsRaw.size(); j += 1) {
      const annotDict = annotsRaw.lookupMaybe(j, PDFDict);
      if (annotDict === undefined) continue;
      const subtype = annotDict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && STUDY_ANNOT_SUBTYPES.has(subtype.asString())) {
        annotatedIndices.push(i);
        break;
      }
    }
  }

  if (annotatedIndices.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No highlighted or annotated pages were found in this PDF.');
  }

  onProgress(60, 'extracting-annotated-pages');
  const outDoc = await PDFDocument.create();
  const copied = await copyPagesClean(outDoc, srcDoc, annotatedIndices);
  for (const p of copied) outDoc.addPage(p);

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

export async function executeNormalizePages(
  op: Extract<CampusToolOperation, { readonly tool: 'normalize-pages' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-source');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  const base = op.targetSize === 'A4' ? PageSizes.A4 : PageSizes.Letter;
  const marginPt = Math.max(0, op.marginMm * MM_TO_PT);
  const srcPages = srcDoc.getPages();
  ensureEmbeddablePages(srcPages);
  const embedded = await outDoc.embedPages(srcPages);

  for (let i = 0; i < embedded.length; i += 1) {
    const emb = embedded[i];
    if (emb === undefined) continue;

    const isLandscape = op.orientation === 'landscape' || (op.orientation === 'auto' && emb.width > emb.height);
    const targetW = isLandscape ? base[1] : base[0];
    const targetH = isLandscape ? base[0] : base[1];
    const page = outDoc.addPage([targetW, targetH]);

    const scale = Math.min(
      Math.max(1, targetW - marginPt * 2) / Math.max(1, emb.width),
      Math.max(1, targetH - marginPt * 2) / Math.max(1, emb.height),
    );
    const drawW = emb.width * scale;
    const drawH = emb.height * scale;

    page.drawPage(emb, {
      x: (targetW - drawW) / 2,
      y: (targetH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    onProgress(15 + Math.round(((i + 1) / Math.max(1, embedded.length)) * 80), 'normalizing-pages');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}
