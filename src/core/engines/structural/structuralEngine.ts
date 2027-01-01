import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import { degrees, PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, PageSizes } from 'pdf-lib';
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
import { attachRootOutlines, extractRootOutlines, remapOutlineTree, type OutlineEntrySpec } from './outlineBuilder';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { exifOrientationToDegrees, readJpegExifOrientation } from '../../utils/imageExif';
import { sanitizeZipEntryName } from '../../utils/securityUtils';
import { resolveSplitGroups } from './pageRangeParser';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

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
    const batch = await copyPagesClean(outputDoc, srcDoc, indices);
    copiedQueues.set(docId, batch);
    copiedDocsCount += 1;
    onProgress(10 + Math.round((copiedDocsCount / Math.max(1, indicesByDoc.size)) * 60), 'copying-pages');
  }

  const cursorByDoc = new Map<DocumentId, number>();
  const outlineEntries: OutlineEntrySpec[] = [];
  const docPageOffsetMap = new Map<DocumentId, Map<number, number>>();
  const docOrderForOutline: DocumentId[] = [];
  const seenDocsForOutline = new Set<DocumentId>();
  const assembledOwners: { readonly page: ReturnType<PDFDocument['getPage']>; readonly ownerTag: string }[] = [];
  const ownerIndexByDoc = new Map<DocumentId, string>();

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

    const outPageIdx = outputDoc.getPageCount();
    if (!seenDocsForOutline.has(ref.documentId)) {
      seenDocsForOutline.add(ref.documentId);
      docOrderForOutline.push(ref.documentId);
    }
    const perDocMap = docPageOffsetMap.get(ref.documentId) ?? new Map<number, number>();
    if (!perDocMap.has(ref.sourcePageIndex)) perDocMap.set(ref.sourcePageIndex, outPageIdx);
    docPageOffsetMap.set(ref.documentId, perDocMap);

    if (ref.rotation !== 0) {
      const currentAngle = copiedPage.getRotation().angle;
      copiedPage.setRotation(degrees((currentAngle + ref.rotation) % 360));
    }

    let ownerTag = ownerIndexByDoc.get(ref.documentId);
    if (ownerTag === undefined) {
      ownerTag = `doc${String(ownerIndexByDoc.size + 1)}`;
      ownerIndexByDoc.set(ref.documentId, ownerTag);
    }
    assembledOwners.push({ page: copiedPage, ownerTag });
    outputDoc.addPage(copiedPage);
    onProgress(70 + Math.round(((i + 1) / pages.length) * 20), 'assembling-pages');
  }

  if (preserveOutline) {
    for (let dIdx = 0; dIdx < docOrderForOutline.length; dIdx += 1) {
      const docId = docOrderForOutline[dIdx];
      if (docId === undefined) continue;
      const srcDoc = loadedDocs.get(docId);
      const pageMap = docPageOffsetMap.get(docId);
      if (srcDoc === undefined || pageMap === undefined) continue;

      const srcOutlines = extractRootOutlines(srcDoc);
      if (srcOutlines.length > 0) {
        outlineEntries.push(...remapOutlineTree(srcOutlines, pageMap));
      } else {
        const firstPageOut = Array.from(pageMap.values())[0] ?? 0;
        const title = documentTitles?.[docId] ?? srcDoc.getTitle() ?? `Document ${String(dIdx + 1)}`;
        outlineEntries.push({ title, targetPageIndex: firstPageOut });
      }
    }
    if (outlineEntries.length > 0) attachRootOutlines(outputDoc, outlineEntries);
  }

  rebuildAcroFormForPages(outputDoc, assembledOwners, ownerIndexByDoc.size > 1);

  onProgress(95, 'saving-pdf');
  const savedBytes = await savePdfClean(outputDoc);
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


function decodeFieldTitle(obj: unknown): string | null {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    const t = obj.decodeText().trim();
    return t.length > 0 ? t : null;
  }
  return null;
}

/**
 * F26 & F27: Rebuilds /AcroForm /Fields for any assembled or split PDF so retained Widget
 * annotations stay properly registered, and namespaces colliding field names across
 * distinct merged source documents (e.g., doc1__StudentID, doc2__StudentID).
 */
function rebuildAcroFormForPages(
  outputDoc: PDFDocument,
  pageDocOwners: readonly { readonly page: ReturnType<PDFDocument['getPage']>; readonly ownerTag: string }[],
  namespaceCollisions: boolean,
): void {
  const seenFieldRefTags = new Set<string>();
  const collectedEntries: { readonly fieldRef: PDFRef; readonly fieldDict: PDFDict; readonly ownerTag: string; readonly rawName: string | null }[] = [];

  for (const { page, ownerTag } of pageDocOwners) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots === undefined) continue;
    for (let aIdx = 0; aIdx < annots.size(); aIdx += 1) {
      const annotRef = annots.get(aIdx);
      if (!(annotRef instanceof PDFRef)) continue;
      const annotDict = outputDoc.context.lookupMaybe(annotRef, PDFDict);
      if (annotDict === undefined) continue;
      if (annotDict.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;

      // The form lists its top-level fields; a box can sit several levels below one.
      let fieldRef: PDFRef = annotRef;
      for (let hops = 0; hops < 32; hops += 1) {
        const parentRef = outputDoc.context.lookupMaybe(fieldRef, PDFDict)?.get(PDFName.of('Parent'));
        if (!(parentRef instanceof PDFRef)) break;
        fieldRef = parentRef;
      }
      const fieldDict = outputDoc.context.lookupMaybe(fieldRef, PDFDict) ?? annotDict;
      const tag = fieldRef.toString();
      if (!seenFieldRefTags.has(tag)) {
        seenFieldRefTags.add(tag);
        collectedEntries.push({
          fieldRef,
          fieldDict,
          ownerTag,
          rawName: decodeFieldTitle(fieldDict.get(PDFName.of('T'))),
        });
      }
    }
  }

  if (collectedEntries.length === 0) return;

  if (namespaceCollisions) {
    const ownersByName = new Map<string, Set<string>>();
    for (const entry of collectedEntries) {
      if (entry.rawName === null) continue;
      const set = ownersByName.get(entry.rawName) ?? new Set<string>();
      set.add(entry.ownerTag);
      ownersByName.set(entry.rawName, set);
    }

    const usedNames = new Set<string>();
    for (const entry of collectedEntries) {
      if (entry.rawName === null) continue;
      const owners = ownersByName.get(entry.rawName);
      if (owners !== undefined && owners.size > 1) {
        let nextName = `${entry.ownerTag}__${entry.rawName}`;
        let suffix = 2;
        while (usedNames.has(nextName)) {
          nextName = `${entry.ownerTag}__${entry.rawName}_${String(suffix)}`;
          suffix += 1;
        }
        usedNames.add(nextName);
        entry.fieldDict.set(PDFName.of('T'), PDFString.of(nextName));
      } else {
        usedNames.add(entry.rawName);
      }
    }
  }

  const fieldsArr = PDFArray.withContext(outputDoc.context);
  for (const entry of collectedEntries) {
    fieldsArr.push(entry.fieldRef);
  }
  const acroFormDict = outputDoc.context.obj({
    Fields: fieldsArr,
    NeedAppearances: PDFBool.True,
  });
  outputDoc.catalog.set(PDFName.of('AcroForm'), outputDoc.context.register(acroFormDict));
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
    const copiedPages = await copyPagesClean(partDoc, srcDoc, [...pageIndices]);
    for (const page of copiedPages) {
      partDoc.addPage(page);
    }
    rebuildAcroFormForPages(
      partDoc,
      copiedPages.map((page) => ({ page, ownerTag: 'doc1' })),
      false,
    );

    const partBytes = await savePdfClean(partDoc);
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

export function purgeAllMetadataObjectsFromDoc(doc: PDFDocument): void {
  const refsToDelete = new Set<PDFRef>();
  const metaRef = doc.catalog.get(PDFName.of('Metadata'));
  if (metaRef instanceof PDFRef) refsToDelete.add(metaRef);
  doc.catalog.delete(PDFName.of('Metadata'));

  const catalogPiece = doc.catalog.get(PDFName.of('PieceInfo'));
  if (catalogPiece instanceof PDFRef) refsToDelete.add(catalogPiece);
  doc.catalog.delete(PDFName.of('PieceInfo'));

  const infoRef = doc.context.trailerInfo.Info;
  if (infoRef instanceof PDFRef) refsToDelete.add(infoRef);
  delete doc.context.trailerInfo.Info;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict) {
      const mRef = obj.get(PDFName.of('Metadata'));
      if (mRef instanceof PDFRef) refsToDelete.add(mRef);
      obj.delete(PDFName.of('Metadata'));

      const pRef = obj.get(PDFName.of('PieceInfo'));
      if (pRef instanceof PDFRef) refsToDelete.add(pRef);
      obj.delete(PDFName.of('PieceInfo'));
    } else if (obj instanceof PDFRawStream) {
      const typeObj = obj.dict.get(PDFName.of('Type'));
      if (typeObj === PDFName.of('Metadata')) {
        refsToDelete.add(ref);
      }
    }
  }

  for (const ref of refsToDelete) {
    doc.context.delete(ref);
  }
}

async function executeMetadata(
  op: Extract<ToolOperation, { readonly tool: 'metadata' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-source');
  const doc = await loadDocumentReadOnly(getSourceBytes(sourceBuffers, op.documentId));

  if (op.mode === 'wipe-all') {
    purgeAllMetadataObjectsFromDoc(doc);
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

  onProgress(70, 'saving-pdf');
  let savedBytes = await savePdfClean(doc);

  if (op.mode === 'wipe-all') {
    onProgress(85, 'garbage-collecting-metadata');
    const mupdf = await loadMuPdfWasm();
    const muDoc = mupdf.PDFDocument.openDocument(savedBytes, 'application/pdf');
    try {
      muDoc.getTrailer().delete('Info');
      const root = muDoc.getTrailer().get('Root');
      if (root !== null && root.isDictionary()) {
        root.delete('Metadata');
      }
      const cleaned = muDoc.saveToBuffer('garbage=4,clean,compress').asUint8Array();
      savedBytes = new Uint8Array(cleaned);
    } finally {
      muDoc.destroy();
    }

    const verifyDoc = await PDFDocument.load(savedBytes, { updateMetadata: false, throwOnInvalidObject: false });
    if (verifyDoc.catalog.has(PDFName.of('Metadata'))) {
      throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Metadata wipe verification failed: /Metadata entry still present.');
    }
    for (const [, obj] of verifyDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Type')) === PDFName.of('Metadata')) {
        throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Metadata wipe verification failed: orphaned XMP stream still present.');
      }
    }
  }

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

    // The page is turned together with its picture, so one that has to stand is laid down first.
    const isTurned = totalRot === 90 || totalRot === 270;
    const orientation = !isTurned || op.orientation === 'auto' ? op.orientation : op.orientation === 'portrait' ? 'landscape' : 'portrait';
    const [pageW, pageH] = resolvePageDimensions(
      op.paperSize,
      orientation,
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
  const savedBytes = await savePdfClean(doc);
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
        true,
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
