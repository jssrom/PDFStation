import { PDFDocument, PDFName, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executePortalLegalCleanroomExport } from '@core/engines/everyday/portalCleanroomExportEngine';
import { asDocumentId } from '@core/types';
import {
  classifyResourceLogEntries,
  computePerPageProgressCounter,
  computeProportionalBarPercent,
  computeRemainingCropAreaMm,
  detectBatchCleanupOpportunity,
  estimateCompressedOutputSize,
  evaluateDigitalSignatureGuard,
  insertPageAtSlot,
  resolveWorkspacePowerShortcut,
  saveArtifactsToDesktopFolder,
  sortItemsByQuickMode,
  suggestDocumentTitleFromPageText,
} from '@core/utils/uxPolishBatch3Utils';

describe('v5.5.0 Batch 3 Workflow Accelerators & Power Controls (#30–#35, #59–#63, #65–#68)', () => {
  it('#30–#33 & #35: compression size meter, quick-sort + proportional bars, page-1 title suggestion, per-page counter & batch cleanup', () => {
    const est = estimateCompressedOutputSize(4_000_000, 'web');
    expect(est.fits2MbPortal).toBe(true);
    expect(est.verdictEn).toContain('2 MB');

    const sorted = sortItemsByQuickMode(
      [
        { fileName: 'b.pdf', pageCount: 2 },
        { fileName: 'a.pdf', pageCount: 10 },
      ],
      'name-asc',
    );
    expect(sorted.map((x) => x.fileName)).toEqual(['a.pdf', 'b.pdf']);
    expect(computeProportionalBarPercent(5, 10)).toBe(50);

    const title = suggestDocumentTitleFromPageText('  \n2026\nAnnual Engineering Safety Report\nSubtitle text');
    expect(title?.displayTitle).toBe('Annual Engineering Safety Report');
    expect(title?.safeFileName).toContain('Annual_Engineering_Safety_Report');

    const counter = computePerPageProgressCounter(50, 20);
    expect(counter?.currentPage1).toBe(10);
    expect(counter?.labelEn).toBe('Page 10 of 20');

    const cleanup = detectBatchCleanupOpportunity([
      { fileName: 'scan1.pdf', pageCount: 6, fileSizeBytes: 500_000, estimatedHasTextLayer: false },
      { fileName: 'scan1-copy.pdf', pageCount: 6, fileSizeBytes: 500_000, estimatedHasTextLayer: false },
    ]);
    expect(cleanup?.duplicateFileCount).toBe(1);
    expect(cleanup?.suspectedScannedBatch).toBe(true);
  });

  it('#60–#62, #65–#67: digital signature guard, desktop folder save, crop area math, 2-doc page insert, shortcuts & live network proof', async () => {
    const guard = evaluateDigitalSignatureGuard([
      {
        documentId: asDocumentId('signed-1'),
        fileName: 'signed-contract.pdf',
        fileSizeBytes: 1000,
        pageCount: 2,
        pdfVersion: '1.7',
        isEncrypted: false,
        isCorrupted: false,
        hasFormFields: false,
        hasEmbeddedScripts: false,
        detectedScriptTokens: [],
        hasDigitalSignature: true,
        signatureFieldCount: 1,
        metadata: { title: null, author: null, subject: null, keywords: [], creator: null, producer: null, creationDate: null, modificationDate: null },
        warnings: [],
      },
    ]);
    expect(guard.hasSignedDocs).toBe(true);
    expect(guard.signedFileNames).toEqual(['signed-contract.pdf']);

    const writtenFiles: string[] = [];
    const mockDir = {
      name: 'Exports',
      getFileHandle: (name: string) => {
        writtenFiles.push(name);
        return Promise.resolve({
          createWritable: () =>
            Promise.resolve({
              write: () => Promise.resolve(),
              close: () => Promise.resolve(),
            }),
        });
      },
    };
    const count = await saveArtifactsToDesktopFolder(mockDir, [
      { fileName: 'part1.pdf', mimeType: 'application/pdf', byteLength: 4, buffer: new ArrayBuffer(4) },
    ]);
    expect(count).toBe(1);
    expect(writtenFiles).toEqual(['part1.pdf']);

    const cropRem = computeRemainingCropAreaMm(210, 297, { topMm: 15, bottomMm: 15, leftMm: 10, rightMm: 10, scope: 'all' });
    expect(cropRem).toEqual({ widthMm: 190, heightMm: 267, valid: true });

    const docA = asDocumentId('doc-a');
    const docB = asDocumentId('doc-b');
    const composed = insertPageAtSlot(
      [
        { documentId: docA, sourcePageIndex: 0, rotation: 0 },
        { documentId: docA, sourcePageIndex: 1, rotation: 0 },
      ],
      { documentId: docB, sourcePageIndex: 3, rotation: 0 },
      1,
    );
    expect(composed).toHaveLength(3);
    expect(composed[1]?.documentId).toBe(docB);
    expect(composed[1]?.sourcePageIndex).toBe(3);

    expect(resolveWorkspacePowerShortcut({ key: 'r', ctrlOrMeta: false, isTypingInField: false, hasSelectedPages: true })).toBe('rotate-selected');
    expect(resolveWorkspacePowerShortcut({ key: 'r', ctrlOrMeta: false, isTypingInField: true, hasSelectedPages: true })).toBeNull();
    expect(resolveWorkspacePowerShortcut({ key: 'Enter', ctrlOrMeta: true, isTypingInField: true, hasSelectedPages: false })).toBe('run-tool');

    const netLog = classifyResourceLogEntries(
      [
        { name: 'https://jssrom.github.io/PDFStation/assets/index.js', initiatorType: 'script', transferSize: 1200 },
        { name: 'blob:https://jssrom.github.io/abc', initiatorType: 'other', transferSize: 0 },
      ],
      'https://jssrom.github.io',
    );
    expect(netLog.externalEntries).toHaveLength(0);
    expect(netLog.localEntries).toHaveLength(2);
  });

  it('#68 Portal & Legal Cleanroom preset: flattens forms, purges XMP/PieceInfo/OpenAction & emits SHA-256 receipt', async () => {
    const doc = await PDFDocument.create();
    const pg = doc.addPage(PageSizes.A4);
    const tf = doc.getForm().createTextField('ApplicantName');
    tf.setText('Salim');
    tf.addToPage(pg, { x: 40, y: 740, width: 180, height: 22 });
    doc.setAuthor('Private Author');
    doc.catalog.set(PDFName.of('PieceInfo'), doc.context.obj({ Secret: '123' }));
    doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: PDFName.of('JavaScript') }));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const res = await executePortalLegalCleanroomExport(copy.buffer, 'application.pdf');
    expect(res.flattenedForms).toBe(true);
    expect(res.sha256Hex.length).toBeGreaterThanOrEqual(8);
    const outDoc = await PDFDocument.load(new Uint8Array(res.pdfArtifact.buffer));
    expect(outDoc.catalog.has(PDFName.of('PieceInfo'))).toBe(false);
    expect(outDoc.catalog.has(PDFName.of('OpenAction'))).toBe(false);
    expect(outDoc.getAuthor() ?? '').toBe('');
    const receiptText = new TextDecoder('utf-8').decode(new Uint8Array(res.receiptArtifact.buffer));
    expect(receiptText).toContain(res.sha256Hex);
  });
});
