import fs from 'node:fs';
import path from 'node:path';
import { zipSync, zlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executePrintPreflight } from '@core/engines/campus/reviewPrivacyEngine';
import { parseOfficeOoxmlBuffer } from '@core/engines/everyday/officeToPdfEngine';
import {
  auditBrochureFoldLayout,
  auditQrBarcodePrintQuality,
  exportClientMockupPreviewPdf,
  isRgbaFrameChromatic,
  lintArabicTypographyAndDigits,
} from '@core/engines/designer/designerChecksAndExportsEngine';
import { buildExamTimetableIcsArtifact, parseExamTimetableRows } from '@core/engines/student/examTimetableAndRubricEngine';
import { computeOmrItemAnalysis, prepareDoubleBlindManuscriptPdf } from '@core/engines/teacher/lecturerReviewEngine';
import { inspectPdfSafetyTrafficLight, searchNormalizedPagesInMemory } from '@core/engines/everyday/pdfSafetyAndSearchEngine';
import { asDocumentId } from '@core/types';
import { safeUnzlibSync } from '@core/utils/safeInflate';
import { neutralizeCsvFormula } from '@core/utils/securityUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.8.3 Deep Security & Logic Audit Fixes', () => {
  it('Security #1: blocks disguised CSV DDE/formula payloads inside -/+ cells while keeping plain prose & phone numbers', () => {
    expect(neutralizeCsvFormula("- cmd|' /C calc'!A0")).toBe("'- cmd|' /C calc'!A0");
    expect(neutralizeCsvFormula('- SUM(A1:A9)')).toBe("'- SUM(A1:A9)");
    expect(neutralizeCsvFormula('- HYPERLINK("http://evil","x")')).toBe('\'- HYPERLINK("http://evil","x")');
    expect(neutralizeCsvFormula('+1(2-3)')).toBe("'+1(2-3)");
    expect(neutralizeCsvFormula('-12.50')).toBe('-12.50');
    expect(neutralizeCsvFormula('+968 9123 4567')).toBe('+968 9123 4567');
    expect(neutralizeCsvFormula('- Breadth First Search')).toBe('- Breadth First Search');
  });

  it('Security #2: safeUnzlibSync aborts FlateDecode decompression bombs above maxOutputBytes', () => {
    const bigZeros = new Uint8Array(256 * 1024);
    const bomb = zlibSync(bigZeros, { level: 9 });
    expect(bomb.byteLength).toBeLessThan(2048);
    expect(() => safeUnzlibSync(bomb, 64 * 1024)).toThrow(/safety ceiling/i);
    expect(safeUnzlibSync(bomb, 512 * 1024).byteLength).toBe(256 * 1024);
  });

  it('Security #3: Rust Tauri IPC checks approved_by_native_dialog on read/write, rejects symlinks before create_dir_all & validates Files copy name', () => {
    const rustSrc = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect((rustSrc.match(/approved_by_native_dialog/g) ?? []).length).toBeGreaterThanOrEqual(7);
    expect(rustSrc).toContain('symbolic links are disallowed in output paths');
    expect(rustSrc).toContain('destination copy name must be a plain .pdf filename');
  });

  it('Security #4 & #5: Safety auditor catches /Widget URI spoofs (uppercase HTTP://) & Double-Blind purges /Info + /StrikeOut comments', async () => {
    const doc = await PDFDocument.create();
    doc.setAuthor('Dr. Real Author');
    const pg = doc.addPage(PageSizes.A4);
    const widgetSpoof = doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Widget'),
        Rect: [10, 10, 100, 30],
        Contents: PDFString.of('HTTP://bankmuscat.com/account'),
        A: { S: PDFName.of('URI'), URI: PDFString.of('https://phish.example/steal') },
      }),
    );
    const strikeAnnot = doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('StrikeOut'),
        Rect: [10, 50, 100, 70],
        T: PDFString.of('Reviewer Name'),
      }),
    );
    pg.node.set(PDFName.of('Annots'), doc.context.obj([widgetSpoof, strikeAnnot]));
    const saved = await doc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const safety = await inspectPdfSafetyTrafficLight(copy.buffer, 'widget-spoof.pdf');
    expect(safety.verdict).toBe('red');
    expect(safety.spoofedLinkCount).toBe(1);

    const blind = await prepareDoubleBlindManuscriptPdf(copy.buffer, {
      authorNames: ['Real Author'],
      affiliations: [],
      outputBaseName: 'ms.pdf',
      extractedPageTexts: ['By Real Author'],
      extractedPageNumbers: [215],
    });
    expect(blind.removedCommentsCount).toBe(1);
    expect(blind.flaggedIdentityMatches[0]).toContain('Page 215');
    // updateMetadata: false, because pdf-lib otherwise writes a fresh /Info dict while loading.
    const cleanDoc = await PDFDocument.load(new Uint8Array(blind.sanitizedPdf.buffer), { updateMetadata: false });
    expect(cleanDoc.context.trailerInfo.Info).toBeUndefined();
    expect(cleanDoc.getAuthor()).toBeUndefined();
  });

  it('Bug #6: .docx parser actually extracts word/header1.xml and word/footer1.xml (escaped regex fix)', () => {
    const enc = new TextEncoder();
    const zipBytes = zipSync({
      'word/document.xml': enc.encode('<w:document><w:body><w:p><w:r><w:t>Body text</w:t></w:r></w:p></w:body></w:document>'),
      'word/header1.xml': enc.encode('<w:hdr><w:p><w:r><w:t>SQU Official Header</w:t></w:r></w:p></w:hdr>'),
      'word/footer1.xml': enc.encode('<w:ftr><w:p><w:r><w:t>Confidential Footer 2026</w:t></w:r></w:p></w:ftr>'),
    });
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    const sections = parseOfficeOoxmlBuffer('thesis.docx', copy.buffer);
    expect(sections[0]?.headerText).toBe('SQU Official Header');
    expect(sections[0]?.footerText).toBe('Confidential Footer 2026');
  });

  it('Logic #7–#15: RFC 5545 .ics midnight rollover (no BOM), OMR too-easy/too-hard priority + Arabic options, vocalized search snippet, QR polarity, mockup aspect ratio, transparent chroma & Preflight SMask filter', async () => {
    const lateEvents = parseExamTimetableRows('COMP9999 | 2026-12-31 | 23:00 | Hall A\nBAD | 2026-99-99 | 10:00');
    expect(lateEvents).toHaveLength(1);
    const ics = buildExamTimetableIcsArtifact(lateEvents, 'late');
    const icsStr = new TextDecoder('utf-8').decode(new Uint8Array(ics.buffer));
    expect(icsStr.startsWith('BEGIN:VCALENDAR')).toBe(true);
    expect(icsStr).toContain('DTSTAMP:');
    expect(icsStr).toContain('DTSTART:20261231T230000');
    expect(icsStr).toContain('DTEND:20270101T010000');

    const omr = computeOmrItemAnalysis(['أ', 'ب'], [
      ['أ', 'ج'],
      ['أ', 'د'],
      ['أ', 'ج'],
      ['أ', 'د'],
    ]);
    expect(omr.items[0]?.qualityFlag).toBe('too-easy');
    expect(omr.items[1]?.qualityFlag).toBe('too-hard');
    const csvStr = new TextDecoder('utf-8').decode(new Uint8Array(omr.csvArtifact.buffer));
    expect(csvStr).toContain('أ');

    const vocalized = `${'بِسْمِ اللَّهِ الرَّحْمٰنِ الرَّحِيمِ '.repeat(8)}الكَلِمَةُ المَطْلُوبَةُ جَامِعَةُ السُّلْطَانِ قَابُوسَ`;
    const hits = searchNormalizedPagesInMemory([{ fileName: 'v.pdf', pageTexts: [vocalized] }], 'جامعه السلطان قابوس');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.snippet).toContain('قَابُوسَ');

    expect(lintArabicTypographyAndDigits('زيارة الرابط https://example.com/q?lang=ar اليوم').passed).toBe(true);
    const invQr = auditQrBarcodePrintQuality({ kind: 'qr', printedWidthMm: 25, moduleCount: 25, quietZoneMm: 5, foregroundHex: '#ffffff', backgroundHex: '#000000' });
    expect(invQr.passed).toBe(false);
    expect(invQr.issues.some((x) => x.includes('polarity'))).toBe(true);
    const invalidHexQr = auditQrBarcodePrintQuality({ kind: 'qr', printedWidthMm: 25, moduleCount: 25, quietZoneMm: 5, foregroundHex: 'nothex', backgroundHex: '#ffffff' });
    expect(invalidHexQr.passed).toBe(false);

    const transparentRed = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < transparentRed.length; i += 4) { transparentRed[i] = 255; transparentRed[i + 3] = 0; }
    expect(isRgbaFrameChromatic(transparentRed)).toBe(false);

    expect(auditBrochureFoldLayout({ foldType: 'tri-fold', sheetWidthMm: 297, panelWidthsMm: [100, 100, 97], isRtlArabic: true }).passed).toBe(true);
    expect(auditBrochureFoldLayout({ foldType: 'tri-fold', sheetWidthMm: 297, panelWidthsMm: [97, 100, 100], isRtlArabic: false }).passed).toBe(true);

    const pfDoc = await PDFDocument.create();
    const pg = pfDoc.addPage(PageSizes.A4);
    const smRef = pfDoc.context.register(
      PDFRawStream.of(
        pfDoc.context.obj({ Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'), Width: PDFNumber.of(200), Height: PDFNumber.of(200), ColorSpace: PDFName.of('DeviceGray'), BitsPerComponent: PDFNumber.of(8) }),
        new Uint8Array(64),
      ),
    );
    const hiResRef = pfDoc.context.register(
      PDFRawStream.of(
        pfDoc.context.obj({ Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'), Width: PDFNumber.of(2000), Height: PDFNumber.of(2000), ColorSpace: PDFName.of('DeviceRGB'), BitsPerComponent: PDFNumber.of(8), SMask: smRef }),
        new Uint8Array(64),
      ),
    );
    pg.node.set(PDFName.of('Resources'), pfDoc.context.obj({ XObject: { Im1: hiResRef } }));
    const savedPf = await pfDoc.save();
    const pfCopy = new Uint8Array(savedPf.byteLength);
    pfCopy.set(savedPf);

    const pf = await executePrintPreflight(
      { tool: 'print-preflight', documentId: asDocumentId('pf-smask') },
      { [asDocumentId('pf-smask')]: pfCopy.buffer },
      () => {},
    );
    expect(pf.lowDpiImageCount).toBe(0);

    const mockup = await exportClientMockupPreviewPdf(pfCopy.buffer, 'desk-a4', 'a4');
    expect(mockup.byteLength).toBeGreaterThan(400);
  });
});
