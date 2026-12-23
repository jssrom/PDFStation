/** Design 1 (v5.9): the tools suggested for the files just added. */
import { describe, expect, it } from 'vitest';
import type { PdfInspectionReport } from '@core/types';
import { asDocumentId } from '@core/types';
import { suggestToolsForFiles } from '@ui/components/FileStartPanel';

function report(over: Partial<PdfInspectionReport>): PdfInspectionReport {
  return {
    documentId: asDocumentId('d'),
    fileName: 'f.pdf',
    fileSizeBytes: 100_000,
    pageCount: 3,
    pdfVersion: '1.7',
    isEncrypted: false,
    isCorrupted: false,
    hasDigitalSignature: false,
    signatureFieldCount: 0,
    hasEmbeddedScripts: false,
    detectedScriptTokens: [],
    hasFormFields: false,
    estimatedHasTextLayer: true,
    metadata: { title: null, author: null, subject: null, keywords: [], creator: null, producer: null, creationDate: null, modificationDate: null },
    warnings: [],
    ...over,
  };
}

describe('file-first suggestions', () => {
  it('puts fixing and reading a scan first and never suggests PDF to Word for it', () => {
    const tools = suggestToolsForFiles([report({ estimatedHasTextLayer: false })]).map((s) => s.tool);
    expect(tools.slice(0, 2)).toEqual(['fix-scan', 'offline-ocr']);
    expect(tools).not.toContain('pdf-to-word');
    expect(tools).toHaveLength(6);
  });

  it('suggests Merge first for several files, then signature check and compress when they apply', () => {
    const tools = suggestToolsForFiles([
      report({ hasDigitalSignature: true }),
      report({ fileSizeBytes: 3 * 1024 * 1024 }),
    ]).map((s) => s.tool);
    expect(tools.slice(0, 3)).toEqual(['merge', 'verify-signature', 'compress']);
  });

  it('suggests Unlock for a password-protected file', () => {
    expect(suggestToolsForFiles([report({ isEncrypted: true })])[0]?.tool).toBe('unlock');
  });
});
