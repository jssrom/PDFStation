import fontkit from '@pdf-lib/fontkit';
import { zipSync, type Zippable } from 'fflate';
import { degrees, PDFDocument, PDFName, PageSizes } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type {
  DocumentId,
  ImageInputItem,
  OutputArtifact,
  PageOrientation,
  PageReference,
  PaperSize,
  ToolOperation,
} from '../../types';
import { attachRootOutlines, type OutlineEntrySpec } from './outlineBuilder';
import { exifOrientationToDegrees, readJpegExifOrientation } from '../../utils/imageExif';
import { sanitizeZipEntryName } from '../../utils/securityUtils';
import { resolveSplitGroups } from './pageRangeParser';

export type ProgressCallback = (percent: number, stage: string) => void;

const MM_TO_POINTS = 72 / 25.4;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getSourceBytes(
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  docId: DocumentId,
): Uint8Array {
  const buffer = sourceBuffers[docId];
  if (buffer === undefined) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Missing source buffer for document: ${docId}`,
    );
  }
  return new Uint8Array(buffer);
}

async function loadDocumentReadOnly(bytes: Uint8Array): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.registerFontkit(fontkit);
  return doc;
}

async function buildDocumentFromPageRefs(
  pages: readonly PageReference[],
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  outputFileName: string,
  onProgress: ProgressCallback,
  preserveOutline = false,
  documentTitles?: Readonly<Record<DocumentId, string>>,
): Promise<readonly OutputArtifact[]> {
  if (pages.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No pages selected for operation.');
  }

  onProgress(5, 'loading-sources');
  const loadedDocs = new Map<DocumentId, PDFDocument>();
  const uniqueDocIds = new Set<DocumentId>(pages.map((p) => p.documentId));

  for (const docId of uniqueDocIds) {
    const bytes = getSourceBytes(sourceBuffers, docId);
    loadedDocs.set(docId, await loadDocumentReadOnly(bytes));
  }

  const outputDoc = await PDFDocument.create();
  outputDoc.registerFontkit(fontkit);

  // Batch copyPages() ONCE per source document so shared fonts & images are never duplicated (fixes 19x bloat)
  const indicesByDoc = new Map<DocumentId, number[]>();
  for (const ref of pages) {
    const list = indicesByDoc.get(ref.documentId) ?? [];
    list.push(ref.sourcePageIndex);
    indicesByDoc.set(ref.documentId, list);
  }

  const copiedQueues = new Map<DocumentId, ReturnType<PDFDocument['getPages']>>();
  let copiedDocsCount = 0;
  for (const [docId, indices] of indicesByDoc.entries()) {
    const srcDoc = loadedDocs.get(docId);
    if (srcDoc === undefined) {
      throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Document not loaded: ${docId}`);
    }
    const batch = await outputDoc.copyPages(srcDoc, indices);
    copiedQueues.set(docId, batch);
    copiedDocsCount += 1;
    onProgress(10 + Math.round((copiedDocsCount / Math.max(1, indicesByDoc.size)) * 60), 'copying-pages');
  }

  const cursorByDoc = new Map<DocumentId, number>();
  const outlineEntries: OutlineEntrySpec[] = [];
  const seenDocsForOutline = new Set<DocumentId>();

  for (let i = 0; i < pages.length; i += 1) {
    const ref = pages[i];
    if (ref === undefined) continue;
    const srcDoc = loadedDocs.get(ref.documentId);
    const batch = copiedQueues.get(ref.documentId);
    const cursor = cursorByDoc.get(ref.documentId) ?? 0;
    const copiedPage = batch?.[cursor];
    cursorByDoc.set(ref.documentId, cursor + 1);

    if (srcDoc === undefined || copiedPage === undefined) {
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `Failed to copy page index ${String(ref.sourcePageIndex)}`,
      );
    }

    if (preserveOutline && !seenDocsForOutline.has(ref.documentId)) {
      seenDocsForOutline.add(ref.documentId);
      const title =
        documentTitles?.[ref.documentId] ?? srcDoc.getTitle() ?? `Document ${String(seenDocsForOutline.size)}`;
      outlineEntries.push({ title, targetPageIndex: outputDoc.getPageCount() });
    }

    if (ref.rotation !== 0) {
      const currentAngle = copiedPage.getRotation().angle;
      copiedPage.setRotation(degrees((currentAngle + ref.rotation) % 360));
    }

    outputDoc.addPage(copiedPage);
    onProgress(70 + Math.round(((i + 1) / pages.length) * 20), 'assembling-pages');
  }

  if (preserveOutline && outlineEntries.length > 0) {
    attachRootOutlines(outputDoc, outlineEntries);
  }

  onProgress(95, 'saving-pdf');
  const savedBytes = await outputDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');

  return [
    {
      fileName: outputFileName,
      mimeType: 'application/pdf',
      byteLength: savedBytes.byteLength,
      buffer: toArrayBuffer(savedBytes),
    },
  ];
}

async function executeSplit(
  op: Extract<ToolOperation, { readonly tool: 'split' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(5, 'loading-source');
  const srcDoc = await loadDocumentReadOnly(getSourceBytes(sourceBuffers, op.documentId));
  const groups = resolveSplitGroups(op.mode, srcDoc.getPageCount());

  const producedFiles: { readonly name: string; readonly bytes: Uint8Array }[] = [];

  for (let i = 0; i < groups.length; i += 1) {
    const pageIndices = groups[i];
    if (pageIndices === undefined || pageIndices.length === 0) continue;

    const partDoc = await PDFDocument.create();
    const copiedPages = await partDoc.copyPages(srcDoc, [...pageIndices]);
    for (const page of copiedPages) {
      partDoc.addPage(page);
    }

    const partBytes = await partDoc.save({ useObjectStreams: true });
    const partNumber = String(i + 1).padStart(3, '0');
    producedFiles.push({
      name: sanitizeZipEntryName(`${op.outputBaseName}_part_${partNumber}.pdf`),
      bytes: partBytes,
    });

    onProgress(10 + Math.round(((i + 1) / groups.length) * 75), 'splitting');
  }

  if (op.outputAsZip && producedFiles.length > 1) {
    onProgress(90, 'archiving-zip');
    const zipInput: Zippable = {};
    for (const file of producedFiles) {
      zipInput[file.name] = [file.bytes, { level: 0 }];
    }
    const zipBytes = zipSync(zipInput);
    onProgress(100, 'done');
    return [
      {
        fileName: `${op.outputBaseName}.zip`,
        mimeType: 'application/zip',
        byteLength: zipBytes.byteLength,
        buffer: toArrayBuffer(zipBytes),
      },
    ];
  }

  onProgress(100, 'done');
  return producedFiles.map((file) => ({
    fileName: file.name,
    mimeType: 'application/pdf' as const,
    byteLength: file.bytes.byteLength,
    buffer: toArrayBuffer(file.bytes),
  }));
}

async function executeMetadata(
  op: Extract<ToolOperation, { readonly tool: 'metadata' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-source');
  const doc = await loadDocumentReadOnly(getSourceBytes(sourceBuffers, op.documentId));

  if (op.mode === 'wipe-all') {
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setCreator('');
    doc.setProducer('');
    doc.setCreationDate(new Date(0));
    doc.setModificationDate(new Date(0));
    doc.catalog.delete(PDFName.of('Metadata'));
    delete doc.context.trailerInfo.Info;
  } else if (op.metadata !== undefined) {
    const m = op.metadata;
    if (m.title !== undefined) doc.setTitle(m.title ?? '');
    if (m.author !== undefined) doc.setAuthor(m.author ?? '');
    if (m.subject !== undefined) doc.setSubject(m.subject ?? '');
    if (m.keywords !== undefined) doc.setKeywords([...m.keywords]);
    if (m.creator !== undefined) doc.setCreator(m.creator ?? '');
    if (m.producer !== undefined) doc.setProducer(m.producer ?? '');
    doc.setModificationDate(new Date());
  }

  onProgress(85, 'saving-pdf');
  const savedBytes = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');

  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: savedBytes.byteLength,
      buffer: toArrayBuffer(savedBytes),
    },
  ];
}

function resolvePageDimensions(
  paperSize: PaperSize,
  orientation: PageOrientation,
  imgWidth: number,
  imgHeight: number,
): readonly [number, number] {
  if (paperSize === 'FIT') return [imgWidth, imgHeight];

  const base = paperSize === 'A4' ? PageSizes.A4 : PageSizes.Letter;
  const portraitW = base[0];
  const portraitH = base[1];
  const isLandscape =
    orientation === 'landscape' || (orientation === 'auto' && imgWidth > imgHeight);

  return isLandscape ? [portraitH, portraitW] : [portraitW, portraitH];
}

async function embedImageItem(doc: PDFDocument, item: ImageInputItem) {
  const bytes = new Uint8Array(item.buffer);
  if (item.mimeType === 'image/jpeg') return doc.embedJpg(bytes);
  if (item.mimeType === 'image/png') return doc.embedPng(bytes);

  const blob = new Blob([toArrayBuffer(bytes)], { type: item.mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        'Failed to initialize 2D context for WebP conversion.',
      );
    }
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    const pngBuffer = await pngBlob.arrayBuffer();
    return await doc.embedPng(new Uint8Array(pngBuffer));
  } finally {
    bitmap.close();
  }
}

async function executeImagesToPdf(
  op: Extract<ToolOperation, { readonly tool: 'images-to-pdf' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.images.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No images provided.');
  }

  const doc = await PDFDocument.create();
  const marginPt = Math.max(0, op.marginMm * MM_TO_POINTS);

  for (let i = 0; i < op.images.length; i += 1) {
    const item = op.images[i];
    if (item === undefined) continue;

    const embedded = await embedImageItem(doc, item);
    const exifDeg =
      item.mimeType === 'image/jpeg'
        ? exifOrientationToDegrees(readJpegExifOrientation(new Uint8Array(item.buffer)))
        : 0;
    const totalRot = ((exifDeg + (item.rotation ?? 0)) % 360) as 0 | 90 | 180 | 270;

    const [pageW, pageH] = resolvePageDimensions(
      op.paperSize,
      op.orientation,
      embedded.width,
      embedded.height,
    );

    const page = doc.addPage([pageW, pageH]);
    const availableW = Math.max(1, pageW - marginPt * 2);
    const availableH = Math.max(1, pageH - marginPt * 2);
    const scale = Math.min(availableW / embedded.width, availableH / embedded.height);

    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
    if (totalRot !== 0) {
      page.setRotation(degrees(totalRot));
    }
    onProgress(Math.round(((i + 1) / op.images.length) * 90), 'embedding-images');
  }

  onProgress(95, 'saving-pdf');
  const savedBytes = await doc.save({ useObjectStreams: true });
  onProgress(100, 'done');

  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: savedBytes.byteLength,
      buffer: toArrayBuffer(savedBytes),
    },
  ];
}

export async function executeStructuralOperation(
  operation: ToolOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  switch (operation.tool) {
    case 'merge':
      return buildDocumentFromPageRefs(
        operation.pages,
        sourceBuffers,
        operation.outputFileName,
        onProgress,
        operation.preserveOutline,
        operation.documentTitles,
      );
    case 'organize':
      return buildDocumentFromPageRefs(
        operation.pages,
        sourceBuffers,
        operation.outputFileName,
        onProgress,
      );
    case 'split':
      return executeSplit(operation, sourceBuffers, onProgress);
    case 'metadata':
      return executeMetadata(operation, sourceBuffers, onProgress);
    case 'images-to-pdf':
      return executeImagesToPdf(operation, onProgress);
    default:
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `Operation "${operation.tool}" is not handled by the structural engine.`,
      );
  }
}
