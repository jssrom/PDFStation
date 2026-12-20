import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PageSizes, StandardFonts, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeTargetSizeCompress } from '@core/engines/campus/academicEngine';
import { executePdfXPreflight } from '@core/engines/designer/designerPrepressEngine';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { isTabLeaseExpired } from '@core/memory/opfsStorage';
import { asDocumentId } from '@core/types';
import {
  buildPrivateProblemReportDraft,
  buildPrivateProblemReportUrl,
  sanitizeDiagnosticText,
} from '@core/utils/issueReportUrl';
import { resolveToolFromQueryString } from '@core/utils/toolDeepLink';
import {
  isOwnedCacheName,
  isOwnedIdbName,
  isOwnedStorageKey,
} from '@ui/components/PanicClearButton';

const REPO_ROOT = path.resolve(__dirname, '../../..');

const TINY_RGB_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83,
  222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 96, 96, 248, 15, 0, 1, 4, 1, 3, 210, 112, 198, 232, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
]);

async function makeFormPdf(fieldValue: string, extraPage = true): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage(PageSizes.A4);
  const form = doc.getForm();
  const field = form.createTextField('StudentID');
  field.setText(fieldValue);
  field.addToPage(p1, { x: 48, y: 740, width: 160, height: 24, font });
  if (extraPage) {
    const p2 = doc.addPage(PageSizes.A4);
    p2.drawText('Page 2 body', { x: 48, y: 740, size: 12, font });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0.3 Stage B Privacy, Storage, Structure & Prepress Audit Suite (F07–F12, F25–F31)', () => {
  it('F08 & F09: expires abandoned tab leases and scopes Panic Clear strictly to PDF Station stores', () => {
    expect(isTabLeaseExpired(null, 100_000)).toBe(true);
    expect(isTabLeaseExpired(90_000, 100_000, 60_000)).toBe(false);
    expect(isTabLeaseExpired(10_000, 100_000, 60_000)).toBe(true);

    expect(isOwnedStorageKey('pdftoolbox.prefs.v1')).toBe(true);
    expect(isOwnedStorageKey('pdfstation.prefs.v1')).toBe(true);
    expect(isOwnedStorageKey('otherapp.prefs.v1')).toBe(false);

    // Exact audit reproduction: unrelated same-origin stores MUST survive Panic Clear
    expect(isOwnedIdbName('otherapp-keyval-v9')).toBe(false);
    expect(isOwnedIdbName('keyval-store')).toBe(false);
    expect(isOwnedIdbName('pdftoolbox-session-v1')).toBe(true);

    expect(isOwnedCacheName('otherapp-workbox-v9', '/PDFStation/')).toBe(false);
    expect(isOwnedCacheName('workbox-precache-v2-https://jssrom.github.io/otherapp/', '/PDFStation/')).toBe(false);
    expect(isOwnedCacheName('workbox-precache-v2-https://jssrom.github.io/PDFStation/', '/PDFStation/')).toBe(true);
    expect(isOwnedCacheName('pdftoolbox-wasm-v1', '/PDFStation/')).toBe(true);
    expect(isOwnedCacheName('pdfstation-cache-v1', '/PDFStation/')).toBe(true);
  });

  it('F10 & F11: scrubs Arabic/DOCX/spaced filenames from issue URLs by default and disables unbacked share_target POST', () => {
    const leakyError = 'Failed to read ملف سارة.pdf and Sara Test.pdf and Scores.docx';
    const defaultUrl = buildPrivateProblemReportUrl({
      appVersion: '5.0.0',
      toolId: 'office-to-pdf',
      locale: 'ar',
      errorSummary: leakyError,
    });
    expect(defaultUrl).not.toContain('Sara');
    expect(defaultUrl).not.toContain('Scores');
    expect(defaultUrl).not.toContain('%D8%B3%D8%A7%D8%B1%D8%A9');
    expect(defaultUrl).toContain('PROCESSING_ERROR');

    const scrubbed = sanitizeDiagnosticText(leakyError);
    expect(scrubbed).not.toContain('سارة');
    expect(scrubbed).not.toContain('Sara');
    expect(scrubbed).not.toContain('Scores.docx');

    const optInDraft = buildPrivateProblemReportDraft({
      appVersion: '5.0.0',
      toolId: 'office-to-pdf',
      locale: 'en',
      errorSummary: leakyError,
      includeDiagnostics: true,
    });
    expect(optInDraft.body).not.toContain('Sara');
    expect(optInDraft.body).not.toContain('Scores.docx');

    const viteCfg = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteCfg).not.toMatch(/share_target\s*:\s*\{/);
  });

  it('F12: separates unverified raw byte matches from confirmed parsed PDF script objects', async () => {
    // Build a valid PDF with no /JS or /JavaScript dictionary action, but containing raw "/JS" bytes inside plain text
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('Documentation mentions /JS token as literal prose text only', { x: 48, y: 760, size: 12, font });
    const bytes = await doc.save({ useObjectStreams: false });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await inspectPdfBuffer(asDocumentId('benign-js-prose'), 'guide.pdf', copy.buffer);
    expect(report.hasEmbeddedScripts).toBe(false);
    expect(report.confirmedScriptTokens ?? []).toHaveLength(0);
  });

  it('F25: keeps exact user decimal MB cap separate from internal compression margin', async () => {
    const id = asDocumentId('cap-doc');
    const buf = await makeFormPdf('104201', false);
    const res = await executeTargetSizeCompress(
      {
        tool: 'compress-target-size',
        documentId: id,
        targetMaxBytes: 2_000_000,
        stripMetadata: false,
        outputFileName: 'under-2mb-doc.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(res.compressionReport.targetBytes).toBe(2_000_000);
    expect(res.compressionReport.internalTargetBytes).toBe(1_940_000);
    expect(res.compressionReport.targetMet).toBe(true);
  });

  it('F26 & F27: Split preserves AcroForm field registration and Merge namespaces colliding StudentID fields', async () => {
    const idA = asDocumentId('alpha-form');
    const idB = asDocumentId('beta-form');
    const bufA = await makeFormPdf('ALPHA-001', true);
    const bufB = await makeFormPdf('BETA-002', false);

    // F26: Split page 1 of Alpha -> output MUST still register AcroForm field StudentID
    const splitOut = await executeStructuralOperation(
      {
        tool: 'split',
        documentId: idA,
        mode: { kind: 'ranges', expression: '1' },
        outputAsZip: false,
        outputBaseName: 'alpha',
      },
      { [idA]: bufA },
      () => {},
    );
    const splitDoc = await PDFDocument.load(new Uint8Array(splitOut[0]?.buffer ?? new ArrayBuffer(0)));
    const splitFields = splitDoc.getForm().getFields().map((f) => f.getName());
    expect(splitFields).toEqual(['StudentID']);
    expect(splitDoc.getForm().getTextField('StudentID').getText()).toBe('ALPHA-001');

    // F27: Merge Alpha + Beta -> two colliding StudentID fields become uniquely addressable!
    const mergedOut = await executeStructuralOperation(
      {
        tool: 'merge',
        pages: [
          { documentId: idA, sourcePageIndex: 0, rotation: 0 },
          { documentId: idB, sourcePageIndex: 0, rotation: 0 },
        ],
        preserveOutline: true,
        outputFileName: 'merged.pdf',
      },
      { [idA]: bufA, [idB]: bufB },
      () => {},
    );
    const mergedDoc = await PDFDocument.load(new Uint8Array(mergedOut[0]?.buffer ?? new ArrayBuffer(0)));
    const mergedNames = mergedDoc.getForm().getFields().map((f) => f.getName()).sort();
    expect(mergedNames).toEqual(['doc1__StudentID', 'doc2__StudentID']);
    expect(mergedDoc.getForm().getTextField('doc1__StudentID').getText()).toBe('ALPHA-001');
    expect(mergedDoc.getForm().getTextField('doc2__StudentID').getText()).toBe('BETA-002');
  });

  it('F29, F30, F31: inspects actual non-A4 TrimBox geometry, rejects fake OutputIntents & RGB images in PDF/X-1a, and resolves ?tool= deep links', async () => {
    // F29: 300x200 pt landscape postcard -> ~105.8 x 70.6 mm
    const cardDoc = await PDFDocument.create();
    cardDoc.addPage([300, 200]);
    const p2 = cardDoc.addPage([300, 200]);
    p2.setRotation(degrees(90));
    const cardBytes = await cardDoc.save();
    const cardCopy = new Uint8Array(cardBytes.byteLength);
    cardCopy.set(cardBytes);
    const cardReport = await inspectPdfBuffer(asDocumentId('postcard'), 'solid.pdf', cardCopy.buffer);
    expect(cardReport.firstPageGeometryMm?.widthMm).toBeCloseTo(105.8, 0);
    expect(cardReport.firstPageGeometryMm?.heightMm).toBeCloseTo(70.6, 0);
    expect(cardReport.firstPageGeometryMm?.mixedSizes).toBe(true); // page 2 rotated 90° -> swapped dimensions

    // F30: Non-empty bogus OutputIntents dict without /GTS_PDFX must FAIL, and embedded RGB image must FAIL PDF/X-1a
    const pdfxDoc = await PDFDocument.create();
    const pg = pdfxDoc.addPage(PageSizes.A4);
    pg.setTrimBox(0, 0, PageSizes.A4[0], PageSizes.A4[1]);
    const rgbImg = await pdfxDoc.embedPng(TINY_RGB_PNG);
    pg.drawImage(rgbImg, { x: 20, y: 20, width: 40, height: 40 });
    pdfxDoc.catalog.set(PDFName.of('OutputIntents'), pdfxDoc.context.obj([pdfxDoc.context.obj({ Type: PDFName.of('OutputIntent') })]));
    const pdfxBytes = await pdfxDoc.save();
    const pdfxCopy = new Uint8Array(pdfxBytes.byteLength);
    pdfxCopy.set(pdfxBytes);

    const pdfxId = asDocumentId('pdfx-check');
    const pdfxRes = await executePdfXPreflight(
      { tool: 'pdfx-preflight', documentId: pdfxId, targetStandard: 'PDF/X-1a', outputBaseName: 'check' },
      { [pdfxId]: pdfxCopy.buffer },
      () => {},
    );
    expect(pdfxRes.compliance.compliant).toBe(false);
    expect(pdfxRes.compliance.failedRules.some((r) => r.includes('GTS_PDFX'))).toBe(true);
    expect(pdfxRes.compliance.failedRules.some((r) => r.includes('RGB image'))).toBe(true);
    expect(pdfxRes.extractedText).toContain('Prepress Estimate');

    // F31: Android TWA `?tool=compress` resolves to 'compress', unknown tool falls back safely to 'merge'
    expect(resolveToolFromQueryString('?tool=compress')).toBe('compress');
    expect(resolveToolFromQueryString('?tool=omr-bubble-reader')).toBe('omr-bubble-reader');
    expect(resolveToolFromQueryString('?tool=not-a-real-tool')).toBe('merge');
    expect(resolveToolFromQueryString('')).toBe('merge');
  });
});
