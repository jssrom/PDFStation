import { PDFDocument, PDFName, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeAcademicCover, executeMixedNumbering } from '@core/engines/campus/academicEngine';
import { escapeCsvCell } from '@core/engines/campus/extractionEngine';
import { executeTrueRedaction } from '@core/engines/campus/reviewPrivacyEngine';
import { executeStripHyperlinks } from '@core/engines/everyday/everydayEngine';
import { generateQrMatrix } from '@core/engines/everyday/qrEncoder';
import { parseRangeExpression } from '@core/engines/structural/pageRangeParser';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';
import {
  MAX_CANVAS_DIM,
  MAX_CANVAS_PIXELS,
  clampCanvasDimensions,
  generateSecureRandomPassword,
  neutralizeCsvFormula,
  prepareArabicPdfText,
  sanitizeFileName,
} from '@core/utils/securityUtils';

describe('Security & Hardening Regression Suite (v1.4)', () => {
  it('strips XMP /Metadata stream and trailer /Info during wipe-all privacy mode', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    doc.setAuthor('Sensitive Real Name');
    const xmpStream = doc.context.flateStream('<x:xmpmeta>SecretLocalPath</x:xmpmeta>', {
      Type: PDFName.of('Metadata'),
      Subtype: PDFName.of('XML'),
    });
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const id = asDocumentId('sec-meta');
    const out = await executeStructuralOperation(
      { tool: 'metadata', documentId: id, mode: 'wipe-all', outputFileName: 'clean.pdf' },
      { [id]: copy.buffer },
      () => {},
    );
    const cleanedDoc = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(cleanedDoc.catalog.has(PDFName.of('Metadata'))).toBe(false);
    expect(cleanedDoc.getAuthor() ?? '').toBe('');
  });

  it('detects /Launch actions inside compressed object streams via parsed indirect object inspection', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const launchAction = doc.context.register(doc.context.obj({ S: PDFName.of('Launch'), F: PDFString.of('cmd.exe') }));
    doc.catalog.set(PDFName.of('OpenAction'), launchAction);
    const bytes = await doc.save({ useObjectStreams: true });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await inspectPdfBuffer(asDocumentId('sec-launch'), 'evil.pdf', copy.buffer);
    expect(report.hasEmbeddedScripts).toBe(true);
    expect(report.warnings).toContain('EMBEDDED_SCRIPTS_DETECTED');
  });

  it('neutralizes CSV Formula Injection (DDE) payloads', () => {
    expect(neutralizeCsvFormula('=CMD|" /C calc"!A0')).toBe('\'=CMD|" /C calc"!A0');
    expect(escapeCsvCell('+SUM(A1:A10)')).toBe("'+SUM(A1:A10)");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell('Normal Text')).toBe('Normal Text');
  });

  it('sanitizes Zip-Slip paths, BiDi RLO spoofing filenames, and preserves extensions', () => {
    expect(sanitizeFileName('../../evil/report', '.pdf')).toBe('evil_report.pdf');
    expect(sanitizeFileName('invoice\u202Efdp.exe', '.pdf')).not.toContain('\u202E');
    expect(sanitizeFileName('my_contract', '.pdf')).toBe('my_contract.pdf');
    expect(sanitizeFileName('my_contract.pdf', '.pdf')).toBe('my_contract.pdf');
  });

  it('clamps oversized canvas dimensions and caps pageRangeParser amplification DoS', () => {
    const clamped = clampCanvasDimensions(60_000, 60_000);
    expect(clamped.width).toBeLessThanOrEqual(MAX_CANVAS_DIM);
    expect(clamped.height).toBeLessThanOrEqual(MAX_CANVAS_DIM);
    expect(clamped.width * clamped.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    const hugeExpr = Array.from({ length: 30 }, () => '1-100').join(', ');
    expect(() => parseRangeExpression(hugeExpr, 100)).toThrow(PdfToolboxDomainError);
  });

  it('rejects oversized QR payloads instead of silently truncating URLs', () => {
    const hugeUrl = `https://example.com/${'a'.repeat(150)}`;
    expect(() => generateQrMatrix(hugeUrl)).toThrow(PdfToolboxDomainError);
  });

  it('generates unique 48-char cryptographic random passwords', () => {
    const p1 = generateSecureRandomPassword(24);
    const p2 = generateSecureRandomPassword(24);
    expect(p1).toHaveLength(48);
    expect(p1).not.toBe(p2);
  });

  it('fails closed on invalid out-of-bounds True Redaction boxes', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('sec-redact');

    await expect(
      executeTrueRedaction(
        { tool: 'true-redaction', documentId: id, boxes: [{ pageIndex: 5, xRatio: 0.1, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.1 }], dpi: 150, outputFileName: 'r.pdf' },
        { [id]: copy.buffer },
        () => {},
      ),
    ).rejects.toThrow();
  });

  it('guards Arabic cover without TTF (no silent stripping) and handles mixed numbering gracefully without crashing WinAnsi', async () => {
    await expect(
      executeAcademicCover(
        { tool: 'academic-cover', direction: 'rtl', university: 'جامعة السلطان قابوس', department: 'علوم الحاسوب', course: 'CS301 — Algorithms', title: 'تقرير المشروع', studentName: 'جلال', studentId: '12345', instructor: 'د. أحمد', dateText: '2026-12-17', outputFileName: 'cover.pdf' },
        {},
        () => {},
      ),
    ).rejects.toThrow();

    const coverOut = await executeAcademicCover(
      { tool: 'academic-cover', direction: 'ltr', university: 'Sultan Qaboos University', department: 'Computer Science', course: 'CS301 — Algorithms', title: 'Project Report', studentName: 'Jalal', studentId: '12345', instructor: 'Dr. Ahmed', dateText: '2026-12-17', outputFileName: 'cover.pdf' },
      {},
      () => {},
    );
    expect(coverOut[0]?.byteLength).toBeGreaterThan(0);

    const id = asDocumentId('mix-fallback');
    const numbered = await executeMixedNumbering(
      { tool: 'mixed-numbering', documentId: id, skipFirstPages: 0, frontMatterEndPage: 1, frontMatterStyle: 'arabic-abjad', mainDigitStyle: 'arabic-indic', outputFileName: 'num.pdf' },
      { [id]: coverOut[0]?.buffer ?? new ArrayBuffer(0) },
      () => {},
    );
    expect(numbered[0]?.byteLength).toBeGreaterThan(0);
    expect(prepareArabicPdfText('مرحبا بالعالم 2026')).toBe('مرحبا بالعالم 2026');
  });

  it('strips /URI actions attached to non-Link annotations as well', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage(PageSizes.A4);
    const widgetRef = doc.context.register(doc.context.obj({ Type: PDFName.of('Annot'), Subtype: PDFName.of('Widget'), Rect: [10, 10, 100, 30], A: { S: PDFName.of('URI'), URI: PDFString.of('https://tracker.example/leak') } }));
    p.node.set(PDFName.of('Annots'), doc.context.obj([widgetRef]));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('sec-uri');

    const res = await executeStripHyperlinks({ tool: 'strip-hyperlinks', documentId: id, outputFileName: 'clean.pdf' }, { [id]: copy.buffer }, () => {});
    expect(res.strippedLinksCount).toBe(1);
  });
});
