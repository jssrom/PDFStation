import { PDFArray, PDFDict, PDFDocument, PDFName, PageSizes, rgb, type PDFPage } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, NotePagePattern } from '../../types.campus';
import type { ProgressCallback } from '../structural/structuralEngine';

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
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');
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
  const embeddedPages = await outDoc.embedPages(srcPages);

  for (let i = 0; i < embeddedPages.length; i += op.slidesPerPage) {
    const sheet = outDoc.addPage([sheetW, sheetH]);
    const chunk = embeddedPages.slice(i, i + op.slidesPerPage);

    for (let slot = 0; slot < chunk.length; slot += 1) {
      const embedded = chunk[slot];
      if (embedded === undefined) continue;

      const r = Math.floor(slot / cols);
      const c = slot % cols;
      const cellX = margin + c * (cellW + gap);
      const cellY = sheetH - margin - (r + 1) * cellH - r * gap;

      const slideAreaW = op.includeNotesLines ? cellW * 0.54 : cellW;
      const scale = Math.min(
        slideAreaW / Math.max(1, embedded.width),
        cellH / Math.max(1, embedded.height),
      );
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      const drawX = cellX + (slideAreaW - drawW) / 2;
      const drawY = cellY + (cellH - drawH) / 2;

      sheet.drawPage(embedded, { x: drawX, y: drawY, width: drawW, height: drawH });
      sheet.drawRectangle({
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
        borderColor: rgb(0.75, 0.78, 0.84),
        borderWidth: 0.75,
      });

      if (op.includeNotesLines) {
        const notesStartX = cellX + slideAreaW + 14;
        const notesEndX = cellX + cellW;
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

  const saved = await outDoc.save({ useObjectStreams: true });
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
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  const total = srcDoc.getPageCount();
  const interval = Math.max(1, Math.floor(op.interval));

  for (let i = 0; i < total; i += 1) {
    const [copied] = await outDoc.copyPages(srcDoc, [i]);
    if (copied === undefined) continue;
    outDoc.addPage(copied);
    const { width, height } = copied.getSize();

    if (op.mode === 'after-each' || (op.mode === 'every-n' && (i + 1) % interval === 0)) {
      const notePage = outDoc.addPage([width, height]);
      drawNotePattern(notePage, op.pattern);
    }
    onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 80), 'inserting-notes');
  }

  if (op.mode === 'at-end') {
    const lastPage = outDoc.getPages().at(-1);
    const dims: [number, number] =
      lastPage !== undefined ? [lastPage.getWidth(), lastPage.getHeight()] : [PageSizes.A4[0], PageSizes.A4[1]];
    for (let n = 0; n < interval; n += 1) {
      const notePage = outDoc.addPage(dims);
      drawNotePattern(notePage, op.pattern);
    }
  }

  const saved = await outDoc.save({ useObjectStreams: true });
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
  const copied = await outDoc.copyPages(srcDoc, annotatedIndices);
  for (const p of copied) outDoc.addPage(p);

  const saved = await outDoc.save({ useObjectStreams: true });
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

  const saved = await outDoc.save({ useObjectStreams: true });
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
