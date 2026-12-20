import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { detectDuplicateReceipts } from '@core/engines/everyday/everydayEngine';
import {
  executeApplicationPacket,
  executeFillAcroForm,
  executeFindDuplicatePages,
  executeSmartSignatureLines,
  executeSplitByBookmarks,
} from '@core/engines/everyday/packetsFormsAndSignaturesEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { computeCurrencyTotals, formatCurrencyTotal } from '@core/engines/student/studentAndBatchEngine';
import { asDocumentId } from '@core/types';
import { computeInverseHomography, warpPerspectiveRgba } from '@core/utils/perspectiveWarp';

async function makeTextPdf(lines: readonly string[]): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const l of lines) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(l, { x: 48, y: 740, size: 14, font });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0 Stage 3 Everyday Users Pro Suite (Items 01–08)', () => {
  it('Everyday 01 & 02: builds ordered Application Packet with missing-slot report and deduplicates repeated pages', async () => {
    const idCv = asDocumentId('cv');
    const idCert = asDocumentId('cert');
    const cvBuf = await makeTextPdf(['Curriculum Vitae — Jalal Al-Harthi Engineering Portfolio']);
    const certBuf = await makeTextPdf([
      'Curriculum Vitae — Jalal Al-Harthi Engineering Portfolio',
      'BSc Mechanical Engineering Honors Certificate',
    ]);

    const pkt = await executeApplicationPacket(
      {
        tool: 'application-packet',
        packetTitle: 'Scholarship 2026',
        slots: [
          { id: '1', label: 'CV', required: true, assignedDocId: idCv },
          { id: '2', label: 'National ID', required: true, assignedDocId: null },
          { id: '3', label: 'Certificate', required: false, assignedDocId: idCert },
        ],
        addBookmarks: true,
        outputFileName: 'packet.pdf',
      },
      { [idCv]: cvBuf, [idCert]: certBuf },
      () => {},
    );
    expect(pkt.extractedText).toContain('MISSING (Required): **National ID**');
    const loadedPkt = await PDFDocument.load(new Uint8Array(pkt.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loadedPkt.getPageCount()).toBe(3);
    expect(extractRootOutlines(loadedPkt)).toHaveLength(2);

    const dedup = await executeFindDuplicatePages(
      {
        tool: 'find-duplicate-pages',
        documentIds: [idCv, idCert],
        fileNamesById: { [idCv]: 'cv.pdf', [idCert]: 'cert.pdf' },
        mode: 'remove-duplicates',
        similarityThreshold: 0.85,
        outputFileName: 'clean.pdf',
      },
      { [idCv]: cvBuf, [idCert]: certBuf },
      () => {},
    );
    expect(dedup.duplicates).toHaveLength(1);
    const dedupDoc = await PDFDocument.load(new Uint8Array(dedup.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(dedupDoc.getPageCount()).toBe(2);
  });

  it('Everyday 03: computes inverse projective homography and warps 4-corner image cleanly', () => {
    const H = computeInverseHomography(
      [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
      10,
      10,
    );
    expect(H).not.toBeNull();
    const src = new Uint8ClampedArray(10 * 10 * 4).fill(200);
    const out = warpPerspectiveRgba(
      src,
      10,
      10,
      [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }],
      6,
      6,
    );
    expect(out.byteLength).toBe(6 * 6 * 4);
  });

  it('Everyday 04 & 05: splits PDF by bookmarks into named ZIP chapters and fills real AcroForm fields (editable + flattened)', async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage(PageSizes.A4);
    doc.addPage(PageSizes.A4);
    doc.addPage(PageSizes.A4);
    const form = doc.getForm();
    const nameField = form.createTextField('FullName');
    nameField.addToPage(p1, { x: 48, y: 700, width: 200, height: 24 });
    const agree = form.createCheckBox('AgreeBox');
    agree.addToPage(p1, { x: 48, y: 650, width: 18, height: 18 });
    attachRootOutlines(doc, [
      { title: 'Introduction', targetPageIndex: 1 },
      { title: 'Results', targetPageIndex: 2 },
    ]);
    const raw = await doc.save();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const id = asDocumentId('book-form');

    const splitOut = await executeSplitByBookmarks(
      { tool: 'split-by-bookmarks', documentId: id, includeFrontMatter: true, outputZipName: 'chapters.zip' },
      { [id]: copy.buffer },
      () => {},
    );
    const splitFiles = Object.keys(unzipSync(new Uint8Array(splitOut.artifacts[0]?.buffer ?? new ArrayBuffer(0))));
    expect(splitFiles).toHaveLength(3); // Front matter + 2 chapters

    const filledZip = await executeFillAcroForm(
      {
        tool: 'fill-acroform',
        documentId: id,
        values: [
          { name: 'FullName', kind: 'text', value: 'Noor Al-Balushi' },
          { name: 'AgreeBox', kind: 'checkbox', value: true },
        ],
        exportMode: 'both-zip',
        outputBaseName: 'application',
      },
      { [id]: copy.buffer },
      () => {},
    );
    const formEntries = unzipSync(new Uint8Array(filledZip[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(formEntries)).toContain('application-editable.pdf');
    expect(Object.keys(formEntries)).toContain('application-flattened.pdf');

    const editableDoc = await PDFDocument.load(formEntries['application-editable.pdf'] ?? new Uint8Array(0));
    expect(editableDoc.getForm().getTextField('FullName').getText()).toBe('Noor Al-Balushi');
  });

  it('Everyday 06 & 07: detects signature lines and reconciles duplicate receipts with 3-decimal OMR precision', async () => {
    const id = asDocumentId('sig-doc');
    const buf = await makeTextPdf(['Applicant Signature: _______________', 'Witness Signature: _______________']);
    const det = await executeSmartSignatureLines(
      { tool: 'smart-signature-lines', documentId: id, mode: 'detect-only', includeDateStamp: true, widthPt: 120, outputFileName: 'out.pdf' },
      { [id]: buf },
      () => {},
    );
    expect(det.detected.length).toBeGreaterThanOrEqual(2);

    const dups = detectDuplicateReceipts([
      { purchaseDate: '2026-12-18', amountText: '12.500 OMR' },
      { purchaseDate: '2026-12-18', amountText: '12.500 OMR' },
      { purchaseDate: '2026-12-19', amountText: '4.125 OMR' },
    ]);
    expect(dups).toHaveLength(1);

    const totals = computeCurrencyTotals(['12.500 OMR', '4.125 OMR']);
    expect(formatCurrencyTotal(totals['OMR'] ?? 0, 'OMR')).toBe('16.625');
  });
});
