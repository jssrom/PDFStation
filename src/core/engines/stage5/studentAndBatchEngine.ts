import fontkit from '@pdf-lib/fontkit';
import { zipSync, type Zippable } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { asDocumentId, type DocumentId, type OutputArtifact } from '../../types';
import type { PreflightIssue, PreflightReport } from '../../types.campus';
import type { Stage5ToolOperation } from '../../types.stage5';
import {
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { executeAcademicCover, executeMixedNumbering } from '../campus/academicEngine';
import { escapeCsvCell } from '../campus/extractionEngine';
import { executePrintPreflight } from '../campus/reviewPrivacyEngine';
import { attachRootOutlines, type OutlineEntrySpec } from '../structural/outlineBuilder';
import { executeStructuralOperation, type ProgressCallback } from '../structural/structuralEngine';
import { COMPRESSION_PRESETS } from '../wasm/compressionProfiles';
import { executeWasmOperation } from '../wasm/wasmEngine';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  return new Uint8Array(buf);
}

/**
 * Normal User 13: Parses currency amounts like "14.50 OMR", "$24.99", "120 SAR", "35.00 EUR", "10 ر.ع"
 * and computes totals grouped by currency code.
 */
export function computeCurrencyTotals(amountStrings: readonly string[]): Readonly<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const raw of amountStrings) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;

    const numMatch = /(\d+(?:[.,]\d+)?)/.exec(trimmed);
    if (numMatch?.[1] === undefined) continue;
    const val = Number.parseFloat(numMatch[1].replace(',', '.'));
    if (!Number.isFinite(val)) continue;

    let currency = 'OTHER';
    if (/\$|USD/i.test(trimmed)) currency = 'USD';
    else if (/€|EUR/i.test(trimmed)) currency = 'EUR';
    else if (/£|GBP/i.test(trimmed)) currency = 'GBP';
    else if (/OMR|ر\.ع|ريال عماني/i.test(trimmed)) currency = 'OMR';
    else if (/SAR|ر\.س|ريال سعودي/i.test(trimmed)) currency = 'SAR';
    else if (/AED|د\.إ|درهم/i.test(trimmed)) currency = 'AED';
    else {
      const codeMatch = /\b([A-Z]{3})\b/.exec(trimmed.toUpperCase());
      if (codeMatch?.[1] !== undefined) currency = codeMatch[1];
    }

    totals[currency] = Number(((totals[currency] ?? 0) + val).toFixed(2));
  }
  return totals;
}

/**
 * Normal User 9: Multi-file Browser Batch (compress / wipe-metadata / flatten / rename pattern -> single ZIP)
 */
export async function executeBrowserBatch(
  op: Extract<Stage5ToolOperation, { readonly tool: 'browser-batch' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one PDF for batch processing.');
  }

  const zipInput: Zippable = {};
  const usedNames = new Set<string>();
  const pattern = op.namePattern.trim() || '{name}';

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const rawName = op.fileNamesById[docId] ?? `document_${String(i + 1)}.pdf`;
    const stem = rawName.replace(/\.pdf$/i, '');

    let outName = sanitizeZipEntryName(
      pattern
        .replace(/\{name\}/gi, stem)
        .replace(/\{n\}/gi, String(i + 1).padStart(2, '0'))
        .replace(/\{date\}/gi, getLocalIsoDate()),
    );
    if (!outName.toLowerCase().endsWith('.pdf')) outName = `${outName}.pdf`;
    if (usedNames.has(outName)) {
      outName = outName.replace(/\.pdf$/i, `_${String(i + 1)}.pdf`);
    }
    usedNames.add(outName);

    const singleMap: Record<DocumentId, ArrayBuffer> = { [docId]: toIndependentBuffer(getBytes(sourceBuffers, docId)) };
    let outBytes: Uint8Array;

    if (op.action === 'rename-only') {
      outBytes = getBytes(sourceBuffers, docId);
    } else if (op.action === 'wipe-metadata') {
      const arts = await executeStructuralOperation(
        { tool: 'metadata', documentId: docId, mode: 'wipe-all', outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(arts[0]?.buffer ?? new ArrayBuffer(0));
    } else if (op.action === 'flatten-sanitize') {
      const res = await executeWasmOperation(
        { tool: 'flatten', documentId: docId, flattenForms: true, flattenAnnotations: true, removeScripts: true, outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    } else {
      const res = await executeWasmOperation(
        { tool: 'compress', documentId: docId, profile: COMPRESSION_PRESETS.balanced, outputFileName: outName },
        singleMap,
        () => {},
      );
      outBytes = new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    }

    zipInput[outName] = [outBytes, { level: 0 }];
    onProgress(10 + Math.round(((i + 1) / op.documentIds.length) * 80), 'batch-processing');
  }

  onProgress(95, 'archiving-zip');
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [
    {
      fileName: sanitizeFileName(op.outputZipName, '.zip'),
      mimeType: 'application/zip',
      byteLength: zipBytes.byteLength,
      buffer: toIndependentBuffer(zipBytes),
    },
  ];
}

/**
 * Student 6: Collate One-Sided Scans (interleave Fronts PDF and Backs PDF into correct page order)
 */
export async function executeCollateDuplex(
  op: Extract<Stage5ToolOperation, { readonly tool: 'collate-duplex' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-scan-batches');
  const frontsDoc = await PDFDocument.load(getBytes(sourceBuffers, op.frontsDocumentId), { updateMetadata: false });
  const backsDoc = await PDFDocument.load(getBytes(sourceBuffers, op.backsDocumentId), { updateMetadata: false });

  const outDoc = await PDFDocument.create();
  const frontIndices = Array.from({ length: frontsDoc.getPageCount() }, (_, i) => i);
  const backCount = backsDoc.getPageCount();
  const backIndices = op.reverseBacks
    ? Array.from({ length: backCount }, (_, i) => backCount - 1 - i)
    : Array.from({ length: backCount }, (_, i) => i);

  const [copiedFronts, copiedBacks] = await Promise.all([
    frontIndices.length > 0 ? outDoc.copyPages(frontsDoc, frontIndices) : Promise.resolve([]),
    backIndices.length > 0 ? outDoc.copyPages(backsDoc, backIndices) : Promise.resolve([]),
  ]);

  const maxLen = Math.max(copiedFronts.length, copiedBacks.length);
  for (let i = 0; i < maxLen; i += 1) {
    const f = copiedFronts[i];
    if (f !== undefined) outDoc.addPage(f);
    const b = copiedBacks[i];
    if (b !== undefined) outDoc.addPage(b);
    onProgress(25 + Math.round(((i + 1) / Math.max(1, maxLen)) * 65), 'collating-pages');
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 7: Group Project Merge (clean divider page per member + bookmarks + continuous page numbering)
 */
export async function executeGroupProjectMerge(
  op: Extract<Stage5ToolOperation, { readonly tool: 'group-project-merge' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.members.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one team member PDF.');
  }
  const outDoc = await PDFDocument.create();
  const unicodeBytes = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0 ? op.arabicFontBytes : null;
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  if (unicodeBytes !== null) {
    outDoc.registerFontkit(fontkit);
    regularFont = await outDoc.embedFont(new Uint8Array(unicodeBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    boldFont = regularFont;
  } else {
    regularFont = await outDoc.embedFont(StandardFonts.Helvetica);
    boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (unicodeBytes !== null ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  const outlines: OutlineEntrySpec[] = [];

  for (let i = 0; i < op.members.length; i += 1) {
    const member = op.members[i];
    if (member === undefined) continue;

    // Insert clean divider page for this team member
    const dividerIdx = outDoc.getPageCount();
    const divider = outDoc.addPage(PageSizes.A4);
    const { width, height } = divider.getSize();
    divider.drawRectangle({ x: 0, y: height * 0.56, width, height: 6, color: rgb(0.08, 0.32, 0.62) });

    const projLabel = fmt(op.projectTitle || 'Group Project');
    const secLabel = fmt(`Section ${String(i + 1)}: ${member.sectionTitle || member.memberName}`);
    const byLabel = fmt(`Prepared by: ${member.memberName}`);

    divider.drawText(projLabel, { x: 56, y: height * 0.62, size: 13, font: regularFont, color: rgb(0.35, 0.42, 0.52) });
    divider.drawText(secLabel, { x: 56, y: height * 0.49, size: 22, font: boldFont, color: rgb(0.06, 0.14, 0.3) });
    divider.drawText(byLabel, { x: 56, y: height * 0.43, size: 14, font: regularFont, color: rgb(0.2, 0.28, 0.4) });

    outlines.push({ title: `${String(i + 1)}. ${member.sectionTitle || member.memberName}`, targetPageIndex: dividerIdx });

    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, member.documentId), { updateMetadata: false });
    const indices = Array.from({ length: srcDoc.getPageCount() }, (_, idx) => idx);
    const copied = await outDoc.copyPages(srcDoc, indices);
    for (const p of copied) outDoc.addPage(p);

    onProgress(10 + Math.round(((i + 1) / op.members.length) * 75), 'merging-group-sections');
  }

  attachRootOutlines(outDoc, outlines);

  if (op.addContinuousNumbers) {
    const allPages = outDoc.getPages();
    allPages.forEach((p, idx) => {
      const label = `${String(idx + 1)} / ${String(allPages.length)}`;
      const w = regularFont.widthOfTextAtSize(label, 10);
      p.drawText(label, { x: (p.getWidth() - w) / 2, y: 20, size: 10, font: regularFont, color: rgb(0.3, 0.35, 0.42) });
    });
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Student 5: Highlights to Study Notes (extracts /Highlight, /Text, /FreeText, /Underline annotations -> Markdown + Anki CSV flashcards)
 */
export async function executeHighlightsToNotes(
  op: Extract<Stage5ToolOperation, { readonly tool: 'highlights-to-notes' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'extracting-study-notes');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = doc.getPages();

  const notes: { readonly page: number; readonly kind: string; readonly content: string }[] = [];
  const studyTypes = new Set(['Highlight', 'Text', 'FreeText', 'Underline', 'Squiggly']);

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (annots === undefined) continue;

    for (let j = 0; j < annots.size(); j += 1) {
      const dict = annots.lookupMaybe(j, PDFDict);
      if (dict === undefined) continue;
      const subtypeObj = dict.get(PDFName.of('Subtype'));
      const subtype = subtypeObj instanceof PDFName ? subtypeObj.decodeText() : '';
      if (!studyTypes.has(subtype)) continue;

      const contentsObj = dict.get(PDFName.of('Contents'));
      const text =
        contentsObj instanceof PDFString || contentsObj instanceof PDFHexString
          ? contentsObj.decodeText().trim()
          : '';
      notes.push({
        page: i + 1,
        kind: subtype,
        content: text.length > 0 ? text : `[${subtype} on Page ${String(i + 1)}]`,
      });
    }
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'scanning-notes');
  }

  if (notes.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No highlights or study annotations were found in this PDF.');
  }

  const mdLines: string[] = ['# Study Notes & Highlights', ''];
  const csvLines: string[] = ['Front,Back'];

  for (const n of notes) {
    mdLines.push(`- **Page ${String(n.page)} (${n.kind}):** ${n.content}`);
    csvLines.push(`${escapeCsvCell(`Page ${String(n.page)} — ${n.kind}`)},${escapeCsvCell(n.content)}`);
  }

  const mdText = mdLines.join('\n');
  const csvText = csvLines.join('\n');
  const mdBytes = new TextEncoder().encode(`\uFEFF${mdText}`);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvText}`);

  onProgress(100, 'done');
  return {
    extractedText: mdText,
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-study-notes`, '.md'), mimeType: 'text/markdown', byteLength: mdBytes.byteLength, buffer: toIndependentBuffer(mdBytes) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-anki-cards`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

/**
 * Student 3: Moodle / Blackboard Submission Checker (Size, A4, Fonts, Unencrypted, Filename, PDF/A indicator)
 */
export async function executeLmsSubmissionCheck(
  op: Extract<Stage5ToolOperation, { readonly tool: 'lms-submission-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<PreflightReport> {
  const base = await executePrintPreflight({ tool: 'print-preflight', documentId: op.documentId }, sourceBuffers, onProgress);
  const bytes = getBytes(sourceBuffers, op.documentId);
  const maxBytes = Math.round(op.maxSizeMb * 1_000_000 * 0.97);
  const sizeOk = bytes.byteLength <= maxBytes;
  const cleanFileName = /^[A-Za-z0-9._-]+\.pdf$/i.test(op.fileName);

  const rawHead = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.byteLength, 32768)));
  const hasPdfA = rawHead.includes('pdfaid:part');

  const extraIssues: PreflightIssue[] = [
    sizeOk
      ? { severity: 'pass', code: 'PAGE_SIZES_UNIFORM', message: `File size (${(bytes.byteLength / 1_000_000).toFixed(2)} MB) passes the ${String(op.maxSizeMb)} MB LMS limit.` }
      : { severity: 'fail', code: 'MIXED_PAGE_SIZES', message: `File size (${(bytes.byteLength / 1_000_000).toFixed(2)} MB) exceeds the ${String(op.maxSizeMb)} MB LMS limit. Run Target Size Compress.` },
    cleanFileName
      ? { severity: 'pass', code: 'FONTS_OK', message: `Filename "${op.fileName}" is safe for Moodle & Blackboard portals.` }
      : { severity: 'warn', code: 'LOW_DPI_IMAGES', message: `Filename "${op.fileName}" contains spaces or special characters; some portals reject non-ASCII filenames.` },
    hasPdfA
      ? { severity: 'pass', code: 'IMAGES_PRINT_READY', message: 'PDF/A archival metadata tag detected.' }
      : { severity: 'warn', code: 'LOW_DPI_IMAGES', message: 'Standard PDF (not PDF/A). Accepted by most Moodle/Blackboard courses unless PDF/A is explicitly required.' },
  ];

  if (op.requireA4 && !base.uniquePageSizes.every((s) => s === '210×297 mm' || s === '297×210 mm')) {
    extraIssues.push({
      severity: 'fail',
      code: 'MIXED_PAGE_SIZES',
      message: `Non-A4 pages detected (${base.uniquePageSizes.join(', ')}). Run Normalize Page Sizes -> A4.`,
    });
  }

  const allIssues = [...extraIssues, ...base.issues];
  return {
    ...base,
    issues: allIssues,
    readyForPrint: allIssues.every((i) => i.severity !== 'fail'),
  };
}

/**
 * Student 1 & 2: Thesis-Ready Wizard (Cover + Declaration + Auto-Generated TOC + Mixed Numbering + /PageLabels + Bookmarks)
 */
export async function executeThesisWizard(
  op: Extract<Stage5ToolOperation, { readonly tool: 'thesis-wizard' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'building-thesis-cover');
  const stageDocId = asDocumentId('thesis-stage');

  // Step 1: Prepend Academic Cover Page in place
  const coveredArts = await executeAcademicCover(
    {
      tool: 'academic-cover',
      documentId: op.documentId,
      direction: op.direction,
      template: op.template,
      accentColorHex: op.accentColorHex,
      university: op.university,
      department: op.department,
      course: op.department,
      title: op.title,
      studentName: op.studentName,
      studentId: op.studentId,
      instructor: op.supervisor,
      dateText: op.dateText,
      ...(op.arabicFontBytes !== undefined ? { arabicFontBytes: op.arabicFontBytes } : {}),
      outputFileName: op.outputFileName,
    },
    sourceBuffers,
    () => {},
  );

  const doc = await PDFDocument.load(new Uint8Array(coveredArts[0]?.buffer ?? new ArrayBuffer(0)), { updateMetadata: false });
  const unicodeBytes = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0 ? op.arabicFontBytes : null;
  let regularFont: PDFFont;
  let boldFont: PDFFont;
  if (unicodeBytes !== null) {
    doc.registerFontkit(fontkit);
    regularFont = await doc.embedFont(new Uint8Array(unicodeBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    boldFont = regularFont;
  } else {
    regularFont = await doc.embedFont(StandardFonts.Helvetica);
    boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const fmt = (t: string): string => (unicodeBytes !== null ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  let frontPagesInserted = 1; // Cover = page 1 (idx 0)

  // Step 2: Optional Academic Integrity Declaration Page
  if (op.includeDeclarationPage) {
    onProgress(35, 'inserting-declaration');
    const decl = doc.insertPage(frontPagesInserted, PageSizes.A4);
    const { width, height } = decl.getSize();
    const heading = fmt(op.direction === 'rtl' && unicodeBytes !== null ? 'إقرار الأمانة العلمية' : 'Declaration of Originality');
    decl.drawText(heading, { x: 56, y: height - 96, size: 18, font: boldFont, color: rgb(0.08, 0.2, 0.4) });
    const bodyText = fmt(
      op.declarationText.trim() ||
        'I hereby declare that this thesis/report is my own original work and all external sources have been properly cited.',
    );
    decl.drawText(bodyText, { x: 56, y: height - 146, size: 12, font: regularFont, maxWidth: width - 112, lineHeight: 20, color: rgb(0.15, 0.18, 0.24) });
    decl.drawText(fmt(`${op.studentName} (${op.studentId}) — ${op.dateText}`), { x: 56, y: 120, size: 11, font: boldFont, color: rgb(0.15, 0.2, 0.3) });
    frontPagesInserted += 1;
  }

  // Step 3: Optional Auto-Generated Table of Contents Page from chapters
  if (op.includeTocPage) {
    onProgress(55, 'generating-toc');
    const tocPage = doc.insertPage(frontPagesInserted, PageSizes.A4);
    const { width, height } = tocPage.getSize();
    const tocHeading = fmt(op.direction === 'rtl' && unicodeBytes !== null ? 'فهرس المحتويات' : 'Table of Contents');
    tocPage.drawText(tocHeading, { x: 56, y: height - 90, size: 18, font: boldFont, color: rgb(0.08, 0.2, 0.4) });

    let y = height - 135;
    for (const ch of op.chapters) {
      if (y < 70 || ch.title.trim().length === 0) continue;
      const titleLabel = fmt(ch.title.trim());
      const pageStr = String(ch.pageNumber);
      tocPage.drawText(titleLabel, { x: 56, y, size: 12, font: regularFont, color: rgb(0.1, 0.14, 0.22) });
      tocPage.drawText(pageStr, { x: width - 76, y, size: 12, font: boldFont, color: rgb(0.1, 0.14, 0.22) });
      tocPage.drawLine({ start: { x: 56, y: y - 6 }, end: { x: width - 56, y: y - 6 }, thickness: 0.4, color: rgb(0.82, 0.85, 0.9) });
      y -= 28;
    }
    frontPagesInserted += 1;
  }

  // Step 4: Attach clickable PDF Outlines (offset by inserted front pages!)
  const outlineSpecs: OutlineEntrySpec[] = op.chapters
    .filter((c) => c.title.trim().length > 0)
    .map((c) => ({
      title: c.title.trim(),
      targetPageIndex: Math.max(0, Math.min(doc.getPageCount() - 1, frontPagesInserted + c.pageNumber - 1)),
    }));
  attachRootOutlines(doc, outlineSpecs);

  const intermediate = await doc.save({ useObjectStreams: true });
  onProgress(75, 'applying-mixed-numbering-and-labels');

  // Step 5: Mixed Academic Numbering + real PDF /PageLabels (skip cover, roman/abjad for declaration+TOC, 1,2,3 for main chapters!)
  return await executeMixedNumbering(
    {
      tool: 'mixed-numbering',
      documentId: stageDocId,
      skipFirstPages: 1,
      frontMatterEndPage: frontPagesInserted > 1 ? frontPagesInserted : 0,
      frontMatterStyle: op.frontMatterStyle,
      mainDigitStyle: op.mainDigitStyle,
      ...(op.arabicFontBytes !== undefined ? { arabicFontBytes: op.arabicFontBytes } : {}),
      outputFileName: op.outputFileName,
    },
    { [stageDocId]: toIndependentBuffer(intermediate) },
    onProgress,
  );
}
