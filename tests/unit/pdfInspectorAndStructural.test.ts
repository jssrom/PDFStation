import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { asDocumentId } from '@core/types';

async function createSamplePdf(pageCount: number, title?: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  if (title !== undefined) {
    doc.setTitle(title);
  }
  for (let i = 0; i < pageCount; i += 1) {
    doc.addPage([595, 842]);
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('pdfInspector & structuralEngine', () => {
  it('inspects page count and metadata without mutating original buffer', async () => {
    const buffer = await createSamplePdf(4, 'Confidential Report');
    const snapshot = new Uint8Array(buffer.slice(0));
    const docId = asDocumentId('doc-1');

    const report = await inspectPdfBuffer(docId, 'report.pdf', buffer);
    expect(report.pageCount).toBe(4);
    expect(report.metadata.title).toBe('Confidential Report');
    expect(report.isEncrypted).toBe(false);
    expect(report.hasDigitalSignature).toBe(false);
    expect(new Uint8Array(buffer)).toEqual(snapshot);
  });

  it('detects digital signature markers and embedded JavaScript tokens', async () => {
    const synthetic = new TextEncoder().encode(
      '%PDF-1.7\n1 0 obj << /Type /Sig /ByteRange [0 10 20 30] /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF',
    );
    const report = await inspectPdfBuffer(
      asDocumentId('doc-sec'),
      'signed_with_js.pdf',
      synthetic.buffer,
    );

    expect(report.hasDigitalSignature).toBe(true);
    expect(report.hasEmbeddedScripts).toBe(true);
    expect(report.detectedScriptTokens).toContain('/JS');
    expect(report.detectedScriptTokens).toContain('/OpenAction');
    expect(report.warnings).toContain('DIGITAL_SIGNATURE_PRESENT');
    expect(report.warnings).toContain('EMBEDDED_SCRIPTS_DETECTED');
  });

  it('wipes all metadata for privacy while keeping pages intact', async () => {
    const docId = asDocumentId('doc-meta');
    const original = await createSamplePdf(2, 'Secret Author Title');

    const artifacts = await executeStructuralOperation(
      {
        tool: 'metadata',
        documentId: docId,
        mode: 'wipe-all',
        outputFileName: 'clean.pdf',
      },
      { [docId]: original },
      () => {},
    );

    expect(artifacts).toHaveLength(1);
    const cleaned = artifacts[0];
    expect(cleaned).toBeDefined();
    if (cleaned !== undefined) {
      const report = await inspectPdfBuffer(asDocumentId('doc-clean'), 'clean.pdf', cleaned.buffer);
      expect(report.pageCount).toBe(2);
      expect(report.metadata.title).toBeNull();
      expect(report.metadata.author).toBeNull();
    }
  });
});
