import { PDFDocument } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import type { RedactionBox } from '../../types.campus';
import { annotationsUnder, removeAnnotations, removeFileAttachmentAnnotations } from '../../utils/pdfAnnotationText';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';
import { sameWordsTester } from '../../utils/sameWords';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { attachRootOutlines, extractRootOutlines, type OutlineEntrySpec } from '../structural/outlineBuilder';
import { purgeAllMetadataObjectsFromDoc, type ProgressCallback } from '../structural/structuralEngine';
import { placeFromBox, readPageSizes, removeContent, type ContentRemoval, type RemovalPlace } from './contentRemoval';

export interface RedactionRequest {
  readonly source: Uint8Array;
  readonly outputFileName: string;
  readonly dpi: 150 | 200;
  /** Places to black out. */
  readonly boxes: readonly RedactionBox[];
  /**
   * Delete what is under the boxes and leave the rest of the page as real text. Pages where that is
   * not safe (scans, drawings under a box) still become pictures.
   */
  readonly keepText: boolean;
  /** More places, where only the letters go and the page keeps its look. Needs keepText. */
  readonly textBoxes?: readonly RedactionBox[];
  /** Comments and links to take off (page → positions). */
  readonly annotationsToRemove?: ReadonlyMap<number, ReadonlySet<number>>;
  /** Pages to turn into a picture whatever is on them. */
  readonly picturePages?: ReadonlySet<number>;
  /** Keep the bookmarks that do not mention what was removed. */
  readonly keepBookmarks: boolean;
}

export interface RedactionOutcome {
  readonly artifact: OutputArtifact;
  /** 0-based pages that became pictures, and pages that kept their text although something was removed. */
  readonly picturePages: readonly number[];
  readonly textPages: readonly number[];
  readonly removedBookmarks: number;
}

export async function redactDocument(request: RedactionRequest, onProgress: ProgressCallback): Promise<RedactionOutcome> {
  const { source, boxes, dpi } = request;
  const srcDoc = await PDFDocument.load(source, { updateMetadata: false });
  const total = srcDoc.getPageCount();
  for (const box of boxes) {
    if (box.pageIndex < 0 || box.pageIndex >= total) {
      throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Redaction page ${String(box.pageIndex + 1)} is out of bounds (1-${String(total)}).`);
    }
    if (box.widthRatio <= 0 || box.heightRatio <= 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Every redaction region must have non-zero width and height.');
    }
  }
  const outlines = request.keepBookmarks ? extractRootOutlines(srcDoc) : [];

  removeAnnotations(srcDoc, request.annotationsToRemove ?? new Map());
  // Files attached to the document are left out with the rest of it; the ones pinned to a page go too.
  removeFileAttachmentAnnotations(srcDoc);

  const asPicture = new Set(request.picturePages ?? []);
  let removal: ContentRemoval | null = null;
  let working = srcDoc;
  if (request.keepText || outlines.length > 0) {
    // What a comment, a form box or a stamp shows under a box is not part of the page itself.
    if (request.keepText) removeAnnotations(srcDoc, annotationsUnder(srcDoc, boxes));
    const bytes = await savePdfClean(srcDoc);
    const sizes = await readPageSizes(bytes);
    const place = (box: RedactionBox, rest: Pick<RemovalPlace, 'black' | 'what'>): RemovalPlace => placeFromBox(box, sizes[box.pageIndex] ?? { width: 1, height: 1 }, rest);
    const places = [
      ...boxes.map((b) => place(b, { black: true, what: 'everything' })),
      ...(request.textBoxes ?? []).map((b) => place(b, { black: false, what: 'text' })),
    ];
    removal = await removeContent(bytes, places, { onlyRead: !request.keepText, leaveOut: asPicture });
    if (request.keepText) working = await PDFDocument.load(removal.bytes, { updateMetadata: false });
  }
  onProgress(10, 'redacting-pages');

  const boxesByPage = new Map<number, RedactionBox[]>();
  for (const box of boxes) boxesByPage.set(box.pageIndex, [...(boxesByPage.get(box.pageIndex) ?? []), box]);
  for (const page of request.keepText && removal !== null ? removal.otherPages : boxesByPage.keys()) asPicture.add(page);

  const copiedIndices = Array.from({ length: total }, (_, i) => i).filter((i) => !asPicture.has(i));
  const outDoc = await PDFDocument.create();
  const copied = copiedIndices.length > 0 ? await copyPagesClean(outDoc, working, copiedIndices) : [];
  const session = asPicture.size > 0 ? await openMuPdfRasterSession(source) : null;
  let cursor = 0;
  try {
    for (let i = 0; i < total; i += 1) {
      if (!asPicture.has(i)) {
        const page = copied[cursor];
        cursor += 1;
        if (page !== undefined) outDoc.addPage(page);
      } else if (session !== null) {
        const { rgba, width, height, pageWidthPt, pageHeightPt } = session.renderPageRgba(i, dpi / 72);
        for (const box of boxesByPage.get(i) ?? []) paintBlack(rgba, width, height, box);
        const image = await outDoc.embedPng(await encodeRgbaBuffer(rgba, width, height, 'image/png'));
        outDoc.addPage([pageWidthPt, pageHeightPt]).drawImage(image, { x: 0, y: 0, width: pageWidthPt, height: pageHeightPt });
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 85), 'redacting-pages');
    }
  } finally {
    session?.destroy();
  }

  // Pages can carry their own hidden copies of the text (XMP data, a design program's private data).
  purgeAllMetadataObjectsFromDoc(outDoc);

  const kept = keepSafeBookmarks(outlines, removal);
  if (kept.length > 0) attachRootOutlines(outDoc, kept);

  const saved = await savePdfClean(outDoc);
  const buffer = new Uint8Array(saved.byteLength);
  buffer.set(saved);
  onProgress(100, 'done');
  return {
    artifact: { fileName: request.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: buffer.buffer },
    picturePages: [...asPicture].sort((a, b) => a - b),
    textPages: request.keepText && removal !== null ? [...removal.donePages].sort((a, b) => a - b) : [],
    removedBookmarks: countBookmarks(outlines) - countBookmarks(kept),
  };
}

function paintBlack(rgba: Uint8ClampedArray, width: number, height: number, box: RedactionBox): void {
  const x0 = Math.max(0, Math.floor(box.xRatio * width));
  const y0 = Math.max(0, Math.floor(box.yRatio * height));
  const x1 = Math.min(width, Math.ceil((box.xRatio + box.widthRatio) * width));
  const y1 = Math.min(height, Math.ceil((box.yRatio + box.heightRatio) * height));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const p = (y * width + x) * 4;
      rgba[p] = 0; rgba[p + 1] = 0; rgba[p + 2] = 0; rgba[p + 3] = 255;
    }
  }
}

const countBookmarks = (list: readonly OutlineEntrySpec[]): number => list.reduce((n, b) => n + 1 + countBookmarks(b.children ?? []), 0);

/**
 * A bookmark often repeats a heading or a name. One that mentions removed words goes, and what stood
 * under it moves up. Where a box covered a picture, nobody knows which words were there, so the
 * bookmarks to that page go as well.
 */
function keepSafeBookmarks(list: readonly OutlineEntrySpec[], removal: ContentRemoval | null): readonly OutlineEntrySpec[] {
  if (removal === null) return list;
  const mentions = sameWordsTester(removal.removedText);
  const keep = (entries: readonly OutlineEntrySpec[]): readonly OutlineEntrySpec[] =>
    entries.flatMap((entry) => {
      const children = keep(entry.children ?? []);
      if (mentions(entry.title) || removal.unknownPages.has(entry.targetPageIndex)) return children;
      return [{ title: entry.title, targetPageIndex: entry.targetPageIndex, ...(children.length > 0 ? { children } : {}) }];
    });
  return keep(list);
}
