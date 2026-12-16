import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import type { ProgressCallback } from '../structural/structuralEngine';

interface PdfJsTextItem { readonly str?: string; readonly transform?: readonly number[]; }
interface PdfJsPage { getTextContent(): Promise<{ readonly items: readonly PdfJsTextItem[] }>; cleanup(): void; }
interface PdfJsDocument { readonly numPages: number; getPage(pageNumber: number): Promise<PdfJsPage>; destroy(): Promise<void>; }
interface PdfJsModule { getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): { readonly promise: Promise<PdfJsDocument> }; }

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executeExtractImages(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-images' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }
  onProgress(10, 'scanning-image-objects');
  const doc = await PDFDocument.load(new Uint8Array(buf), { updateMetadata: false, throwOnInvalidObject: false });

  const zipInput: Zippable = {};
  let foundCount = 0;

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

    const filter = dict.get(PDFName.of('Filter'));
    if (filter === PDFName.of('DCTDecode')) {
      foundCount += 1;
      const idxLabel = String(foundCount).padStart(3, '0');
      zipInput[`${op.outputBaseName}_img_${idxLabel}.jpg`] = [obj.contents, { level: 0 }];
    } else if (filter === PDFName.of('JPXDecode')) {
      foundCount += 1;
      const idxLabel = String(foundCount).padStart(3, '0');
      zipInput[`${op.outputBaseName}_img_${idxLabel}.jp2`] = [obj.contents, { level: 0 }];
    }
  }

  if (foundCount === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No directly extractable JPEG/JP2 embedded images found.');
  }

  onProgress(85, 'archiving-images-zip');
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    { fileName: `${op.outputBaseName}_images.zip`, mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) },
  ];
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export interface PositionedTextCell { readonly x: number; readonly y: number; readonly text: string; }

export function clusterTextItemsToCsvRows(
  cells: readonly PositionedTextCell[],
  rowTolerancePt = 4,
  colGapPt = 18,
): readonly (readonly string[])[] {
  if (cells.length === 0) return [];
  const sorted = [...cells].sort((a, b) => (Math.abs(a.y - b.y) > rowTolerancePt ? b.y - a.y : a.x - b.x));
  const rows: PositionedTextCell[][] = [];
  for (const cell of sorted) {
    const lastRow = rows.at(-1);
    const anchor = lastRow?.[0];
    if (lastRow !== undefined && anchor !== undefined && Math.abs(anchor.y - cell.y) <= rowTolerancePt) {
      lastRow.push(cell);
    } else {
      rows.push([cell]);
    }
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cols: string[] = [];
    let currentCol = '';
    let prevX: number | null = null;
    for (const item of row) {
      if (prevX !== null && item.x - prevX > colGapPt) {
        cols.push(currentCol.trim());
        currentCol = item.text;
      } else {
        currentCol = currentCol.length > 0 ? `${currentCol} ${item.text}` : item.text;
      }
      prevX = item.x + item.text.length * 4.5;
    }
    if (currentCol.trim().length > 0) cols.push(currentCol.trim());
    return cols;
  });
}

export async function executeExtractTablesCsv(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-tables-csv' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }
  onProgress(10, 'loading-table-parser');
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)), useWorkerFetch: false }).promise;
  const csvLines: string[] = [];

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        const cells: PositionedTextCell[] = [];
        for (const item of content.items) {
          const text = item.str?.trim() ?? '';
          const transform = item.transform;
          if (text.length === 0 || transform === undefined) continue;
          cells.push({ x: transform[4] ?? 0, y: transform[5] ?? 0, text });
        }
        const rows = clusterTextItemsToCsvRows(cells);
        if (rows.length > 0) {
          csvLines.push(escapeCsvCell(`# Page ${String(i + 1)}`));
          for (const row of rows) csvLines.push(row.map(escapeCsvCell).join(','));
          csvLines.push('');
        }
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'extracting-tables');
    }
  } finally {
    await doc.destroy();
  }

  const csvBody = csvLines.join('\n');
  const encoded = new TextEncoder().encode(`\uFEFF${csvBody}`);
  onProgress(100, 'done');
  return {
    extractedText: csvBody,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'text/csv', byteLength: encoded.byteLength, buffer: toIndependentBuffer(encoded) }],
  };
}
