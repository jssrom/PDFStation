import type { MuPdfDocument, MuPdfObject } from './wasmLoader';
import { PdfToolboxDomainError } from '../../errors';
import type { CompressionReport, DocumentId, OutputArtifact, ToolOperation } from '../../types';
import { buildCompressionReport } from './compressionProfiles';
import { downsampleEmbeddedImages } from './imageDownsampler';
import { loadMuPdfWasm } from './wasmLoader';

export type WasmProgressCallback = (percent: number, stage: string) => void;

export interface WasmExecutionOutput {
  readonly artifacts: readonly OutputArtifact[];
  readonly compressionReport?: CompressionReport;
}

const DANGEROUS_ROOT_KEYS = ['OpenAction', 'AA', 'JavaScript', 'JS'] as const;
const DANGEROUS_PAGE_KEYS = ['AA', 'JS', 'JavaScript'] as const;

function toIndependentArrayBuffer(bytes: Uint8Array): ArrayBuffer {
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

function sanitizeEmbeddedScripts(doc: MuPdfDocument): void {
  const trailer = doc.getTrailer();
  const root = trailer.get('Root');

  if (root !== null && root.isDictionary()) {
    for (const key of DANGEROUS_ROOT_KEYS) {
      root.delete(key);
    }

    const names = root.get('Names');
    if (names !== null && names.isDictionary()) {
      names.delete('JavaScript');
    }
  }

  const pageCount = doc.countPages();
  for (let i = 0; i < pageCount; i += 1) {
    const page = doc.loadPage(i);
    try {
      const pageObj: MuPdfObject = page.getObject();
      if (pageObj.isDictionary()) {
        for (const key of DANGEROUS_PAGE_KEYS) {
          pageObj.delete(key);
        }
      }
    } finally {
      page.destroy();
    }
  }
}

function stripDocumentMetadata(doc: MuPdfDocument): void {
  const trailer = doc.getTrailer();
  trailer.delete('Info');
  const root = trailer.get('Root');
  if (root !== null && root.isDictionary()) {
    root.delete('Metadata');
  }
}

async function executeCompress(
  op: Extract<ToolOperation, { readonly tool: 'compress' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: WasmProgressCallback,
): Promise<WasmExecutionOutput> {
  const originalBytes = getSourceBytes(sourceBuffers, op.documentId);

  onProgress(15, 'downsampling-images');
  const downsampledBytes = await downsampleEmbeddedImages(originalBytes, op.profile);

  onProgress(40, 'loading-wasm-engine');
  const mupdf = await loadMuPdfWasm();

  onProgress(55, 'optimizing-pdf-streams');
  const doc = mupdf.PDFDocument.openDocument(downsampledBytes, 'application/pdf');

  try {
    if (op.profile.stripMetadata) {
      stripDocumentMetadata(doc);
    }

    const saveOptions = [
      'garbage=4',
      'compress=yes',
      'compress-images=yes',
      'compress-fonts=yes',
      'clean=yes',
      'sanitize=yes',
      'linearize=no',
    ].join(',');

    const compressedBytes = doc.saveToBuffer(saveOptions).asUint8Array();

    onProgress(90, 'evaluating-savings');
    const report = buildCompressionReport(
      originalBytes.byteLength,
      compressedBytes.byteLength,
      op.profile.keepOriginalIfLarger,
    );

    const finalBytes = report.keptOriginal ? originalBytes : compressedBytes;
    onProgress(100, 'done');

    return {
      artifacts: [
        {
          fileName: op.outputFileName,
          mimeType: 'application/pdf',
          byteLength: finalBytes.byteLength,
          buffer: toIndependentArrayBuffer(finalBytes),
        },
      ],
      compressionReport: report,
    };
  } finally {
    doc.destroy();
  }
}

async function executeFlatten(
  op: Extract<ToolOperation, { readonly tool: 'flatten' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: WasmProgressCallback,
): Promise<WasmExecutionOutput> {
  onProgress(10, 'loading-wasm-engine');
  const mupdf = await loadMuPdfWasm();

  onProgress(25, 'opening-document');
  const originalBytes = getSourceBytes(sourceBuffers, op.documentId);
  const doc = mupdf.PDFDocument.openDocument(originalBytes, 'application/pdf');

  try {
    if (op.flattenForms || op.flattenAnnotations) {
      onProgress(50, 'flattening-forms-and-annotations');
      doc.bake(op.flattenAnnotations, op.flattenForms);
    }

    if (op.removeScripts) {
      onProgress(70, 'sanitizing-embedded-scripts');
      sanitizeEmbeddedScripts(doc);
    }

    onProgress(85, 'rebuilding-clean-pdf');
    const flattenedBytes = doc
      .saveToBuffer('garbage=4,compress=yes,clean=yes,sanitize=yes')
      .asUint8Array();

    onProgress(100, 'done');
    return {
      artifacts: [
        {
          fileName: op.outputFileName,
          mimeType: 'application/pdf',
          byteLength: flattenedBytes.byteLength,
          buffer: toIndependentArrayBuffer(flattenedBytes),
        },
      ],
    };
  } finally {
    doc.destroy();
  }
}

export async function executeWasmOperation(
  operation: ToolOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: WasmProgressCallback,
): Promise<WasmExecutionOutput> {
  switch (operation.tool) {
    case 'compress':
      return executeCompress(operation, sourceBuffers, onProgress);
    case 'flatten':
      return executeFlatten(operation, sourceBuffers, onProgress);
    default:
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `Operation "${operation.tool}" is not handled by the WASM engine.`,
      );
  }
}
