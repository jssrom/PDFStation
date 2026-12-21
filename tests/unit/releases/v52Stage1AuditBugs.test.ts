import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { PDFDocument, PDFName, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeExtractImages } from '@core/engines/campus/extractionEngine';
import {
  PINNED_OCR_ASSETS,
  validateOcrAssetBytes,
} from '@core/engines/campus/ocrAssetCache';
import { executeShareSafePreset } from '@core/engines/campus/reviewPrivacyEngine';
import {
  splitMixedFontRuns,
  validateOfficeZipLimits,
} from '@core/engines/everyday/officeToPdfEngine';
import {
  attachRootOutlines,
  extractRootOutlines,
  type OutlineEntrySpec,
} from '@core/engines/structural/outlineBuilder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { evaluateThesisFormatMetrics } from '@core/engines/student/studentRevisionEngine';
import { analyzeThesisConsistency } from '@core/engines/student/thesisAndStudyAidsEngine';
import { executeSecurityOperation } from '@core/engines/wasm/securityEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { INITIAL_CAMPUS, INITIAL_STAGE6 } from '@core/state/workspaceDefaults';
import { asDocumentId } from '@core/types';

const REPO_ROOT = path.resolve(__dirname, '../../..');

async function makePdfWithXmpAndAttachment(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage(PageSizes.A4);
  p.drawText('Sensitive Audit Document', { x: 48, y: 760, size: 14, font });

  // Attach explicit XMP Metadata stream with a test marker (Bug 08)
  const xmpXml = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta><dc:title>XMP_SECRET_MARKER_991</dc:title></x:xmpmeta>';
  const xmpStream = doc.context.flateStream(xmpXml, {
    Type: PDFName.of('Metadata'),
    Subtype: PDFName.of('XML'),
  });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));
  doc.setAuthor('Private Author 2026');

  // Attach an embedded file `notes.txt` (Bug 09)
  await doc.attach(new TextEncoder().encode('INTERNAL_ATTACHMENT_NOTE_772'), 'notes.txt', {
    mimeType: 'text/plain',
    description: 'Internal note',
  });

  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.2.0 Stage 1 Review Bug Fixes Suite (Bugs 01–17)', () => {
  it('Bug 01 & Bug 12: keeps real .js corePath and rejects truncated/HTML/non-WASM OCR payloads', async () => {
    expect(PINNED_OCR_ASSETS.coreJsUrl.endsWith('.js')).toBe(true);
    expect(PINNED_OCR_ASSETS.workerUrl.endsWith('.js')).toBe(true);

    // Reject HTML error page pretending to be worker.min.js
    const htmlBytes = new TextEncoder().encode('<!DOCTYPE html><html>404</html>'.padEnd(6000, ' '));
    await expect(
      validateOcrAssetBytes(PINNED_OCR_ASSETS.workerUrl, htmlBytes, { kind: 'js', minBytes: 5000 }),
    ).rejects.toThrow(PdfToolboxDomainError);

    // Reject non-WASM bytes for core.wasm
    const badWasm = new Uint8Array(120_000);
    await expect(
      validateOcrAssetBytes(PINNED_OCR_ASSETS.coreWasmUrl, badWasm, { kind: 'wasm', minBytes: 100_000 }),
    ).rejects.toThrow(PdfToolboxDomainError);

    // Accept valid WASM magic header (\0asm)
    badWasm[0] = 0x00; badWasm[1] = 0x61; badWasm[2] = 0x73; badWasm[3] = 0x6d;
    await expect(
      validateOcrAssetBytes(PINNED_OCR_ASSETS.coreWasmUrl, badWasm, { kind: 'wasm', minBytes: 100_000 }),
    ).resolves.toBeUndefined();
  });

  it('Bug 02: decodes CCITT/special-filter scanned image PDFs via MuPDF fallback and includes extraction note', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage(PageSizes.A4);
    // Register a synthetic CCITTFaxDecode Image XObject on the page
    const ccittStream = doc.context.stream(new Uint8Array([0x00, 0x01, 0x02, 0x03]), {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: 16,
      Height: 16,
      BitsPerComponent: 1,
      ColorSpace: PDFName.of('DeviceGray'),
      Filter: PDFName.of('CCITTFaxDecode'),
    });
    const ref = doc.context.register(ccittStream);
    p.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im0: ref } }));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const id = asDocumentId('ccitt-scan');
    const out = await executeExtractImages(
      { tool: 'extract-images', documentId: id, outputBaseName: 'scan' },
      { [id]: copy.buffer },
      () => {},
    );
    const entries = Object.keys(unzipSync(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0))));
    expect(entries.some((e) => e.endsWith('.png'))).toBe(true);
    expect(entries.some((e) => e.endsWith('_extraction_note.txt'))).toBe(true);
  });

  it('Bug 03 & Bug 13: splits mixed-script runs across fallback font and enforces Office ZIP safety limits', async () => {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    // Simulate a font that fails to encode Latin 'A'
    const fakeArabicOnly = {
      encodeText: (ch: string) => {
        if (/[A-Za-z]/.test(ch)) throw new Error('WinAnsi/Arabic missing glyph');
        return helv.encodeText(' ');
      },
    } as unknown as typeof helv;

    const runs = splitMixedFontRuns('نموذج PDF Station ٢٠٢٦', fakeArabicOnly, helv);
    expect(runs.some((r) => r.isFallback && r.text.includes('PDF'))).toBe(true);
    expect(runs.some((r) => !r.isFallback)).toBe(true);

    // Bug 13: Block archive exceeding entry limit
    const smallZip = zipSync({ 'a.txt': new Uint8Array([1]), 'b.txt': new Uint8Array([2]), 'c.txt': new Uint8Array([3]) });
    expect(() =>
      validateOfficeZipLimits(smallZip, { maxEntries: 2, maxTotalUncompressedBytes: 1024, maxCompressionRatio: 50 }),
    ).toThrow(PdfToolboxDomainError);
  });

  it('Bug 04 & Bug 05: distinguishes compliant-within-tolerance / strict mode in Thesis Checker and insufficient-data in Consistency Checker', () => {
    // 1.15 vs min 1.20 -> compliant-within-tolerance in standard mode, non-compliant in strict mode
    const std = evaluateThesisFormatMetrics(22, 12, 1.15, {
      minMarginMm: 20,
      minFontSizePt: 11,
      maxFontSizePt: 14,
      minLineSpacingRatio: 1.2,
    });
    expect(std.status).toBe('compliant-within-tolerance');
    expect(std.toleranceNotes.length).toBeGreaterThan(0);

    const strict = evaluateThesisFormatMetrics(22, 12, 1.15, {
      minMarginMm: 20,
      minFontSizePt: 11,
      maxFontSizePt: 14,
      minLineSpacingRatio: 1.2,
      strictMode: true,
    });
    expect(strict.status).toBe('non-compliant');
    expect(strict.passed).toBe(false);

    const unmeasurable = evaluateThesisFormatMetrics(0, 0, 0, {
      minMarginMm: 20,
      minFontSizePt: 11,
      maxFontSizePt: 14,
      minLineSpacingRatio: 1.2,
    });
    expect(unmeasurable.status).toBe('unable-to-measure');
    expect(unmeasurable.passed).toBe(false);

    // Bug 05: 0 headings, 0 TOC, 0 bookmarks -> insufficient-data (never "consistent"!)
    const emptyConsistency = analyzeThesisConsistency(['نص عربي عادي بدون عناوين فصول'], []);
    expect(emptyConsistency.status).toBe('insufficient-data');
    expect(emptyConsistency.consistent).toBe(false);
    expect(emptyConsistency.comparableSources).toBe(0);
  });

  it('Bug 06: preserves multi-level nested bookmarks across Merge PDFs', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    doc.addPage(PageSizes.A4);
    doc.addPage(PageSizes.A4);
    const tree: readonly OutlineEntrySpec[] = [
      {
        title: 'الفصل الأول',
        targetPageIndex: 0,
        children: [{ title: '1.1 المقدمة الفرعية', targetPageIndex: 1 }],
      },
      { title: 'الفصل الثاني', targetPageIndex: 2 },
    ];
    attachRootOutlines(doc, tree);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('nested-outline-doc');

    const merged = await executeStructuralOperation(
      {
        tool: 'merge',
        pages: [
          { documentId: id, sourcePageIndex: 0, rotation: 0 },
          { documentId: id, sourcePageIndex: 1, rotation: 0 },
          { documentId: id, sourcePageIndex: 2, rotation: 0 },
        ],
        preserveOutline: true,
        outputFileName: 'merged-nested.pdf',
      },
      { [id]: copy.buffer },
      () => {},
    );
    const outDoc = await PDFDocument.load(new Uint8Array(merged[0]?.buffer ?? new ArrayBuffer(0)));
    const extracted = extractRootOutlines(outDoc);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]?.title).toBe('الفصل الأول');
    expect(extracted[0]?.children?.[0]?.title).toBe('1.1 المقدمة الفرعية');
    expect(extracted[0]?.children?.[0]?.targetPageIndex).toBe(1);
  });

  it('Bug 07, Bug 08, Bug 09: blocks Unlock on open PDFs, physically purges XMP streams, and strips attachments in Share Safe', async () => {
    const richBuf = await makePdfWithXmpAndAttachment();
    const id = asDocumentId('xmp-att-doc');

    // Inspect sees the attachment first
    const insp = await inspectPdfBuffer(id, 'secret.pdf', richBuf);
    expect(insp.attachmentCount).toBe(1);
    expect(insp.attachmentNames).toContain('notes.txt');

    // Bug 07: Unlocking an unencrypted PDF throws ALREADY_UNLOCKED
    await expect(
      executeSecurityOperation(
        { tool: 'unlock', documentId: id, password: '', outputFileName: 'unlocked.pdf' },
        { [id]: richBuf },
      ),
    ).rejects.toThrow(PdfToolboxDomainError);

    // Bug 08: Wipe metadata physically eliminates XMP stream & marker bytes
    const wiped = await executeStructuralOperation(
      { tool: 'metadata', documentId: id, mode: 'wipe-all', outputFileName: 'wiped.pdf' },
      { [id]: richBuf },
      () => {},
    );
    const wipedBytes = new Uint8Array(wiped[0]?.buffer ?? new ArrayBuffer(0));
    const wipedRawText = new TextDecoder('latin1').decode(wipedBytes);
    expect(wipedRawText).not.toContain('XMP_SECRET_MARKER_991');
    expect(wipedRawText).not.toContain('Private Author 2026');

    // Bug 09: Share Safe Preset strips both XMP and embedded attachment notes.txt by default
    const safeOut = await executeShareSafePreset(
      {
        tool: 'share-safe-preset',
        documentId: id,
        watermarkText: '',
        ownerPassword: 'OwnerLock2026',
        stripAttachments: true,
        outputFileName: 'safe.pdf',
      },
      { [id]: richBuf },
      () => {},
    );
    const safeInsp = await inspectPdfBuffer(asDocumentId('safe-out'), 'safe.pdf', safeOut[0]?.buffer ?? new ArrayBuffer(0));
    expect(safeInsp.attachmentCount ?? 0).toBe(0);
    expect(INITIAL_CAMPUS.shareStripAttachments).toBe(true);
  });

  it('Bugs 14, 15, 16, 17: keeps PrivacyBadge visible on mobile, unifies All Tools label, aligns OMR default to 40, and adds context box hints', () => {
    expect(INITIAL_STAGE6.omrReadQuestionCount).toBe(INITIAL_STAGE6.bubbleQuestionCount);
    expect(INITIAL_STAGE6.omrReadQuestionCount).toBe(40);

    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    // v5.9: the privacy badge moved from the header into the header menu (design 2).
    expect(appSrc).toContain('className="menu-privacy-line"');
    expect(appSrc).toContain("if (activeTool === 'sign-handwritten') return docs.length > 0 && signaturePng !== null;");

    const intentSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/IntentHome.tsx'), 'utf8');
    expect(intentSrc).toContain('dict.app.allToolsMode');

    const canvasSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/InteractivePageCanvas.tsx'), 'utf8');
    expect(canvasSrc).toContain('boxHintAr');
    expect(canvasSrc).toContain('boxHintEn');
  });
});
