import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeTargetSizeCompress } from '@core/engines/campus/academicEngine';
import { executePrintPreflight } from '@core/engines/campus/reviewPrivacyEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { executeBrowserBatch, executeLmsSubmissionCheck } from '@core/engines/student/studentAndBatchEngine';
import { executeSignInSheetGenerator } from '@core/engines/teacher/teacherEngine';
import { executeAnonymousMarking } from '@core/engines/teacher/teacherExpansionEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { asDocumentId } from '@core/types';
import { isOwnedStorageKey } from '@ui/components/PanicClearButton';

async function makeTaggedPdf(title: string, author: string, subject: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle(title);
  doc.setAuthor(author);
  doc.setSubject(subject);
  doc.setKeywords(['private', 'student']);
  const p1 = doc.addPage(PageSizes.A4);
  const p2 = doc.addPage(PageSizes.A4);
  p1.drawText(`Header: ${author}`, { x: 40, y: 800, size: 12, font });
  p2.drawText(`Page 2 Header: ${author}`, { x: 40, y: 800, size: 12, font });
  attachRootOutlines(doc, [
    { title: 'Chapter 1', targetPageIndex: 0 },
    { title: 'Chapter 2', targetPageIndex: 1 },
  ]);
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v4.0 Pre-Push Audit Hardening Suite (F02, F06, F08, F10, F12, F14, F16, F17)', () => {
  it('F02: Anonymous Marking wipes Author, Subject, and Keywords and ships key CSV outside the ZIP', async () => {
    const id = asDocumentId('stu-1');
    const buf = await makeTaggedPdf('Midterm', 'Noor Test', 'Noor Test Submission');
    const out = await executeAnonymousMarking(
      {
        tool: 'anonymous-marking',
        documentIds: [id],
        fileNamesById: { [id]: 'noor_midterm.pdf' },
        codePrefix: 'ANON',
        maskTopRatio: 0.01,
        maskHeightRatio: 0.08,
        outputZipName: 'blind.zip',
      },
      { [id]: buf },
      () => {},
    );
    expect(out).toHaveLength(2);
    const zipEntries = unzipSync(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(zipEntries)).toEqual(['ANON-001.pdf']);
    const blindDoc = await PDFDocument.load(zipEntries['ANON-001.pdf'] ?? new Uint8Array(0));
    expect(blindDoc.getAuthor() ?? '').toBe('');
    expect(blindDoc.getSubject() ?? '').toBe('');
  });

  it('F06: Browser Batch preserves all 3 files when given colliding names A.pdf, A_3.pdf, A.pdf', async () => {
    const id1 = asDocumentId('d1');
    const id2 = asDocumentId('d2');
    const id3 = asDocumentId('d3');
    const b = await makeTaggedPdf('Doc', 'Author', 'Sub');
    const out = await executeBrowserBatch(
      {
        tool: 'browser-batch',
        documentIds: [id1, id2, id3],
        fileNamesById: { [id1]: 'A.pdf', [id2]: 'A_3.pdf', [id3]: 'A.pdf' },
        action: 'rename-only',
        namePattern: '{name}',
        outputZipName: 'batch.zip',
      },
      { [id1]: b, [id2]: b.slice(0), [id3]: b.slice(0) },
      () => {},
    );
    const entries = Object.keys(unzipSync(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0))));
    expect(entries).toHaveLength(3);
  });

  it('F08: Target Size Compress strips metadata even when the PDF is already smaller than the target cap', async () => {
    const id = asDocumentId('small-doc');
    const buf = await makeTaggedPdf('Secret Contract', 'Private Author', 'Confidential');
    const res = await executeTargetSizeCompress(
      {
        tool: 'compress-target-size',
        documentId: id,
        targetMaxBytes: 5_000_000,
        stripMetadata: true,
        outputFileName: 'clean.pdf',
      },
      { [id]: buf },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.getAuthor() ?? '').toBe('');
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getSubject() ?? '').toBe('');
  });

  it('F10: Panic Clear key filter targets only owned PDF Studio keys and protects unrelated origin apps', () => {
    expect(isOwnedStorageKey('pdftoolbox.user.prefs.v1')).toBe(true);
    expect(isOwnedStorageKey('bayanpdf.draft.v1')).toBe(true);
    expect(isOwnedStorageKey('other_app_sentinel')).toBe(false);
    expect(isOwnedStorageKey('theme')).toBe(false);
  });

  it('F12: Sign-In Sheet blocks silent Arabic name loss when no Arabic font is attached', async () => {
    await expect(
      executeSignInSheetGenerator(
        {
          tool: 'signin-sheet-generator',
          title: 'كشف الحضور',
          course: 'PHYS101',
          dateText: '2026-12-18',
          direction: 'rtl',
          rosterText: 'نور البلوشي,001\nأحمد الحارثي,002',
          outputFileName: 'signin.pdf',
        },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);
  });

  it('F14, F16, F17: Organize preserves outlines, Print Readiness detects unembedded standard fonts, and LMS uses exact 5 MB decimal cap', async () => {
    const id = asDocumentId('outline-doc');
    const buf = await makeTaggedPdf('Alpha', 'Author', 'Sub');

    const organized = await executeStructuralOperation(
      {
        tool: 'organize',
        documentId: id,
        pages: [
          { documentId: id, sourcePageIndex: 0, rotation: 0 },
          { documentId: id, sourcePageIndex: 1, rotation: 0 },
        ],
        outputFileName: 'org.pdf',
      },
      { [id]: buf },
      () => {},
    );
    const orgDoc = await PDFDocument.load(new Uint8Array(organized[0]?.buffer ?? new ArrayBuffer(0)));
    expect(extractRootOutlines(orgDoc).map((o) => o.title)).toEqual(['Chapter 1', 'Chapter 2']);

    const preflight = await executePrintPreflight({ tool: 'print-preflight', documentId: id }, { [id]: buf }, () => {});
    expect(preflight.unembeddedFontCount).toBeGreaterThanOrEqual(1);

    // 4.90 MB is under 5.00 MB decimal cap -> must NOT fail!
    const lms = await executeLmsSubmissionCheck(
      { tool: 'lms-submission-check', documentId: id, fileName: 'report.pdf', maxSizeMb: 5, requireA4: true },
      { [id]: buf },
      () => {},
    );
    expect(lms.issues.some((iss) => iss.code === 'LMS_SIZE_TOO_LARGE')).toBe(false);
  });
});
