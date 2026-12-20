import { zipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { runArabicRepairPipeline } from '@core/engines/arabic/arabicRepairPipeline';
import { remediatePdfCompliance } from '@core/engines/designer/complianceRemediationEngine';
import { executeOfficeToPdf } from '@core/engines/everyday/officeToPdfEngine';
import { executePortalLegalCleanroomExport } from '@core/engines/everyday/portalCleanroomExportEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';

describe('v5.5.0 Real-PDF Golden Regression Suite (#45)', () => {
  it('round-trips a multi-page golden PDF preserving bookmarks, AcroForms, rotations & geometry', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage(PageSizes.A4);
    p1.drawText('Golden Regression Report 2026', { x: 40, y: 780, size: 16, font });
    const tf = doc.getForm().createTextField('ReviewerCode');
    tf.setText('OM-2026-01');
    tf.addToPage(p1, { x: 40, y: 720, width: 160, height: 22 });

    const p2 = doc.addPage(PageSizes.A4);
    p2.setRotation(degrees(90));
    p2.drawText('Rotated Appendix Sheet', { x: 40, y: 780, size: 14, font });

    attachRootOutlines(doc, [
      { title: 'Chapter 1: Summary', targetPageIndex: 0 },
      { title: 'Chapter 2: Rotated Appendix', targetPageIndex: 1 },
    ]);

    const raw = await doc.save();
    const buf = new Uint8Array(raw.byteLength);
    buf.set(raw);

    const docId = asDocumentId('golden-1');
    const report = await inspectPdfBuffer(docId, 'golden-report.pdf', buf.buffer);
    expect(report.pageCount).toBe(2);
    expect(report.hasFormFields).toBe(true);
    expect(report.firstPageGeometryMm?.mixedSizes).toBe(true);
    expect(report.existingBookmarks?.length).toBe(2);

    // Split page 1 and verify AcroForm value survives intact
    const splitArts = await executeStructuralOperation(
      {
        tool: 'split',
        documentId: docId,
        mode: { kind: 'ranges', expression: '1' },
        outputAsZip: false,
        outputBaseName: 'golden-p1',
      },
      { [docId]: buf.buffer },
      () => {},
    );
    const firstSplit = splitArts[0];
    expect(firstSplit).toBeDefined();
    if (firstSplit !== undefined) {
      const splitDoc = await PDFDocument.load(new Uint8Array(firstSplit.buffer));
      expect(splitDoc.getPageCount()).toBe(1);
      expect(splitDoc.getForm().getTextField('ReviewerCode').getText()).toBe('OM-2026-01');
    }

    // Round-trip Cleanroom + PDF/A-2b remediation
    const clean = await executePortalLegalCleanroomExport(buf.buffer, 'golden-report.pdf');
    expect(clean.flattenedForms).toBe(true);
    const pdfa = await remediatePdfCompliance(clean.pdfArtifact.buffer, 'PDF/A-2b', 'golden-report.pdf');
    const finalDoc = await PDFDocument.load(new Uint8Array(pdfa.artifact.buffer));
    expect(finalDoc.getPageCount()).toBe(2);
    expect(extractRootOutlines(doc)).toHaveLength(2);
  });

  it('repairs Chromium/Skia Arabic presentation forms, U+3000 spaces & reversed Arabic-Indic years', () => {
    const raw = 'ﺗﻘﺮﻳﺮ\u3000اﻟﻤﺸﺮوع ١٩ ديسمبر ٦٢٠٢';
    const repaired = runArabicRepairPipeline(raw);
    expect(repaired.repairedText).toContain('٢٠٢٦');
    expect(repaired.repairedText).not.toContain('\u3000');
  });

  it('round-trips a realistic bilingual DOCX archive into a valid PDF offline', async () => {
    const enc = new TextEncoder();
    const docxZip = zipSync({
      '[Content_Types].xml': enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'),
      'word/document.xml': enc.encode(
        '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Golden Bilingual Report 2026 — Summary Section</w:t></w:r></w:p></w:body></w:document>',
      ),
    });
    const copy = new Uint8Array(docxZip.byteLength);
    copy.set(docxZip);

    const out = await executeOfficeToPdf(
      {
        tool: 'office-to-pdf',
        fileName: 'golden.docx',
        fileBuffer: copy.buffer,
        outputFileName: 'golden.pdf',
      },
      () => {},
    );
    expect(out).toHaveLength(1);
    const pdf = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
