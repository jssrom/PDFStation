/// <reference lib="webworker" />

import { chooseArabicFontFor } from '../utils/localArabicFontLoader';
import { normalizeToToolboxError } from '../errors';
import type { DocumentId, JobId, OperationResult } from '../types';
import type {
  UnifiedToolOperation,
  UnifiedWorkerRequest,
  UnifiedWorkerResponse,
} from '../types.unified';

import { withArabicFont } from './withArabicFont';

declare const self: DedicatedWorkerGlobalScope;

const cancelledJobs = new Set<JobId>();

function postResponse(message: UnifiedWorkerResponse, transferables: Transferable[] = []): void {
  self.postMessage(message, transferables);
}

async function dispatchOperation(
  jobId: JobId,
  op: UnifiedToolOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  startedAt: number,
  onProgress: (percent: number, stage: string) => void,
): Promise<OperationResult> {
  const duration = (): number => Math.round(performance.now() - startedAt);
  // Titles, names and stamps typed in Urdu need a font of their own.
  chooseArabicFontFor(JSON.stringify(op, (_, value: unknown) => (value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? undefined : value)));

  // Core v1.0 Structural
  if (
    op.tool === 'merge' ||
    op.tool === 'split' ||
    op.tool === 'organize' ||
    op.tool === 'metadata' ||
    op.tool === 'images-to-pdf'
  ) {
    const { executeStructuralOperation } = await import('../engines/structural/structuralEngine');
    const artifacts = await executeStructuralOperation(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts, durationMs: duration() };
  }

  if (op.tool === 'pdf-to-images') {
    const { executePdfToImages } = await import('../engines/structural/pdfToImagesEngine');
    const artifacts = await executePdfToImages(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts, durationMs: duration() };
  }

  // Core v1.0 WASM
  if (op.tool === 'compress' || op.tool === 'flatten') {
    const { executeWasmOperation } = await import('../engines/wasm/wasmEngine');
    const out = await executeWasmOperation(op, sourceBuffers, onProgress);
    return {
      jobId,
      tool: op.tool,
      artifacts: out.artifacts,
      durationMs: duration(),
      ...(out.compressionReport !== undefined ? { compressionReport: out.compressionReport } : {}),
    };
  }

  // Pro v1.1 Security & Arabic Watermark
  if (op.tool === 'encrypt' || op.tool === 'unlock') {
    onProgress(20, 'loading-security-wasm');
    const { executeSecurityOperation } = await import('../engines/wasm/securityEngine');
    const out = await executeSecurityOperation(op, sourceBuffers);
    onProgress(100, 'done');
    return {
      jobId,
      tool: op.tool,
      artifacts: out.artifacts,
      durationMs: duration(),
      ...(out.generatedOwnerPassword !== undefined
        ? { generatedOwnerPassword: out.generatedOwnerPassword }
        : {}),
    };
  }

  if (op.tool === 'watermark-and-number') {
    onProgress(20, 'shaping-arabic-glyphs');
    const { executeWatermarkAndNumbering } = await import(
      '../engines/structural/arabicWatermarkEngine'
    );
    const artifacts = await executeWatermarkAndNumbering(op, sourceBuffers, onProgress);
    onProgress(100, 'done');
    return { jobId, tool: op.tool, artifacts, durationMs: duration() };
  }

  // Everyday User Features (6-16)
  if (op.tool === 'id-card-merge') {
    const { executeIdCardMerge } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeIdCardMerge(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'type-and-fill') {
    const { executeTypeAndFill } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeTypeAndFill(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'quick-stamp') {
    const { executeQuickStamp } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeQuickStamp(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'receipts-binder') {
    const { executeReceiptsBinder } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeReceiptsBinder(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'qr-stamper') {
    const { executeQrStamper } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeQrStamper(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'replace-page') {
    const { executeReplacePage } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeReplacePage(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'reverse-pages') {
    const { executeReversePages } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeReversePages(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'grayscale-pdf') {
    const { executeGrayscalePdf } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeGrayscalePdf(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'booklet-maker') {
    const { executeBookletMaker } = await import('../engines/everyday/everydayEngine');
    return { jobId, tool: op.tool, artifacts: await executeBookletMaker(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'strip-hyperlinks') {
    const { executeStripHyperlinks } = await import('../engines/everyday/everydayEngine');
    const res = await executeStripHyperlinks(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, strippedLinksCount: res.strippedLinksCount, durationMs: duration() };
  }
  if (op.tool === 'split-by-size') {
    const { executeSplitBySize } = await import('../engines/everyday/normalUserToolsEngine');
    const res = await executeSplitBySize(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, ...(res.warning !== undefined ? { extractedText: res.warning } : {}), durationMs: duration() };
  }
  if (op.tool === 'repair-pdf') {
    const { executeRepairPdf } = await import('../engines/everyday/normalUserToolsEngine');
    return { jobId, tool: op.tool, artifacts: await executeRepairPdf(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'auto-straighten') {
    const { executeAutoStraighten } = await import('../engines/everyday/normalUserToolsEngine');
    const res = await executeAutoStraighten(op, sourceBuffers, onProgress);
    const parts: string[] = [];
    if (res.rotatedPages.length > 0) parts.push(`Straightened ${String(res.rotatedPages.length)} sideways page(s): ${res.rotatedPages.join(', ')}.`);
    else parts.push('No sideways text pages needed rotation.');
    if (res.scannedNoTextPages.length > 0) parts.push(`Note: Page(s) ${res.scannedNoTextPages.join(', ')} are scanned images with no text layer — run OCR first or rotate manually in Organize.`);
    const summary = parts.join(' ');
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: summary, durationMs: duration() };
  }
  if (op.tool === 'fix-typo') {
    const { executeFixTypo } = await import('../engines/everyday/normalUserToolsEngine');
    return { jobId, tool: op.tool, artifacts: await executeFixTypo(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  // Stage 5 Normal User Errands & Everyday Suite
  if (op.tool === 'office-to-pdf') {
    const { executeOfficeToPdf } = await import('../engines/everyday/officeToPdfEngine');
    return { jobId, tool: op.tool, artifacts: await executeOfficeToPdf(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'errand-presets') {
    const { executeErrandPreset } = await import('../engines/everyday/everydayErrandsEngine');
    const res = await executeErrandPreset(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'passport-photo-sheet') {
    const { executePassportPhotoSheet } = await import('../engines/everyday/everydayErrandsEngine');
    const res = await executePassportPhotoSheet(op, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'letter-templates') {
    const { executeLetterTemplate } = await import('../engines/everyday/everydayErrandsEngine');
    return { jobId, tool: op.tool, artifacts: await executeLetterTemplate(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'photo-to-text') {
    const { executePhotoToText } = await import('../engines/everyday/everydayErrandsEngine');
    const res = await executePhotoToText(op, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'pdf-attachments') {
    const { executePdfAttachments } = await import('../engines/everyday/everydayErrandsEngine');
    const res = await executePdfAttachments(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  // v5 Stage 3 Everyday Users Pro Suite (01-06)
  if (op.tool === 'application-packet') {
    const { executeApplicationPacket } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    const res = await executeApplicationPacket(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'find-duplicate-pages') {
    const { executeFindDuplicatePages } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    const res = await executeFindDuplicatePages(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'rescue-phone-photo') {
    const { executeRescuePhonePhoto } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    return { jobId, tool: op.tool, artifacts: await executeRescuePhonePhoto(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'split-by-bookmarks') {
    const { executeSplitByBookmarks } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    const res = await executeSplitByBookmarks(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'fill-acroform') {
    const { executeFillAcroForm } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    return { jobId, tool: op.tool, artifacts: await executeFillAcroForm(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'smart-signature-lines') {
    const { executeSmartSignatureLines } = await import('../engines/everyday/packetsFormsAndSignaturesEngine');
    const res = await executeSmartSignatureLines(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }

  // Campus Features (1-25)
  if (op.tool === 'nup-handout') {
    const { executeNupHandout } = await import('../engines/campus/studyEngine');
    return { jobId, tool: op.tool, artifacts: await executeNupHandout(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'insert-note-pages') {
    const { executeInsertNotePages } = await import('../engines/campus/studyEngine');
    return { jobId, tool: op.tool, artifacts: await executeInsertNotePages(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'extract-annotated') {
    const { executeExtractAnnotated } = await import('../engines/campus/studyEngine');
    return { jobId, tool: op.tool, artifacts: await executeExtractAnnotated(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'normalize-pages') {
    const { executeNormalizePages } = await import('../engines/campus/studyEngine');
    return { jobId, tool: op.tool, artifacts: await executeNormalizePages(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'invert-dark-slides') {
    const { executeInvertDarkSlides } = await import('../engines/campus/canvasTransforms');
    return { jobId, tool: op.tool, artifacts: await executeInvertDarkSlides(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'auto-crop') {
    const { executeAutoCrop } = await import('../engines/campus/canvasTransforms');
    return { jobId, tool: op.tool, artifacts: await executeAutoCrop(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'camera-scanner') {
    const { executeCameraScanner } = await import('../engines/campus/canvasTransforms');
    return { jobId, tool: op.tool, artifacts: await executeCameraScanner(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'remove-blank-pages') {
    const { executeRemoveBlankPages } = await import('../engines/campus/canvasTransforms');
    const res = await executeRemoveBlankPages(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, removedPages: res.removedPages, durationMs: duration() };
  }
  if (op.tool === 'compress-target-size') {
    const { executeTargetSizeCompress } = await import('../engines/campus/academicEngine');
    const res = await executeTargetSizeCompress(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, compressionReport: res.compressionReport, durationMs: duration() };
  }
  if (op.tool === 'academic-cover') {
    const { executeAcademicCover } = await import('../engines/campus/academicEngine');
    return { jobId, tool: op.tool, artifacts: await executeAcademicCover(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'edit-bookmarks') {
    const { executeEditBookmarks } = await import('../engines/campus/academicEngine');
    return { jobId, tool: op.tool, artifacts: await executeEditBookmarks(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'mixed-numbering') {
    const { executeMixedNumbering } = await import('../engines/campus/academicEngine');
    return { jobId, tool: op.tool, artifacts: await executeMixedNumbering(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'sign-handwritten') {
    const { executeSignHandwritten } = await import('../engines/campus/academicEngine');
    return { jobId, tool: op.tool, artifacts: await executeSignHandwritten(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'arabic-text-fixer') {
    const { executeArabicTextFixer } = await import('../engines/campus/arabicTextFixer');
    const res = await executeArabicTextFixer(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'offline-ocr') {
    const { executeOfflineOcr } = await import('../engines/campus/ocrEngine');
    const res = await executeOfflineOcr(op, sourceBuffers, onProgress);
    return {
      jobId,
      tool: op.tool,
      artifacts: res.artifacts,
      extractedText: res.extractedText,
      ocrNetworkTelemetry: res.ocrNetworkTelemetry,
      durationMs: duration(),
    };
  }
  if (op.tool === 'extract-images') {
    const { executeExtractImages } = await import('../engines/campus/extractionEngine');
    return { jobId, tool: op.tool, artifacts: await executeExtractImages(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'pdf-to-word') {
    const { executePdfToWord } = await import('../engines/campus/pdfToWordEngine');
    const res = await executePdfToWord(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'pdf-to-powerpoint') {
    const { executePdfToPowerPoint } = await import('../engines/campus/pdfToPowerPointEngine');
    const res = await executePdfToPowerPoint(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'extract-tables-csv' && op.format === 'xlsx') {
    const { executePdfToExcel } = await import('../engines/campus/pdfToExcelEngine');
    const res = await executePdfToExcel(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'extract-tables-csv') {
    const { executeExtractTablesCsv } = await import('../engines/campus/extractionEngine');
    const res = await executeExtractTablesCsv(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'markdown-to-pdf') {
    const { executeMarkdownToPdf } = await import('../engines/campus/markdownToPdfEngine');
    return { jobId, tool: op.tool, artifacts: await executeMarkdownToPdf(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'visual-diff') {
    const { executeVisualDiff } = await import('../engines/campus/reviewPrivacyEngine');
    const res = await executeVisualDiff(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, diffSummary: res.diffReport, durationMs: duration() };
  }
  if (op.tool === 'true-redaction') {
    const { redactWithReport } = await import('../engines/campus/reviewPrivacyEngine');
    const res = await redactWithReport(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, redactionPages: res.pages, durationMs: duration() };
  }
  if (op.tool === 'check-redaction' && op.mode === 'read-pictures') {
    const source = sourceBuffers[op.documentId];
    const { recognizePages } = await import('../engines/campus/ocrPages');
    const pictureTexts = source === undefined ? [] : await recognizePages(source, op.pages ?? [], op.allowDownload === true, onProgress);
    return { jobId, tool: op.tool, artifacts: [], pictureTexts, durationMs: duration() };
  }
  if (op.tool === 'check-redaction') {
    const { executeRedactionCheck } = await import('../inspection/redactionCleanup');
    const res = await executeRedactionCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, redactionCheck: res.check, durationMs: duration() };
  }
  if (op.tool === 'fix-scan') {
    const { executeFixScan } = await import('../engines/campus/fixScanEngine');
    return { jobId, tool: op.tool, durationMs: duration(), ...(await executeFixScan(op, sourceBuffers, onProgress)) };
  }
  if (op.tool === 'fix-arabic-direction') {
    const { executeDirection } = await import('../engines/direction/directionEngine');
    return { jobId, tool: op.tool, durationMs: duration(), ...(await executeDirection(op, sourceBuffers, onProgress)) };
  }
  if (op.tool === 'edit-text') {
    const { executeEditText } = await import('../engines/paragraph/editTextEngine');
    return { jobId, tool: op.tool, durationMs: duration(), ...(await executeEditText(op, sourceBuffers, onProgress)) };
  }
  if (op.tool === 'mark-pdf' || op.tool === 'make-form') {
    const res = op.tool === 'mark-pdf'
      ? await (await import('../engines/everyday/pageMarksEngine')).executeMarkPdf(op, sourceBuffers, onProgress)
      : await (await import('../engines/everyday/makeFormEngine')).executeMakeForm(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, durationMs: duration(), ...res };
  }
  if (op.tool === 'print-preflight') {
    const { executePrintPreflight } = await import('../engines/campus/reviewPrivacyEngine');
    const preflight = await executePrintPreflight(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: [], preflightSummary: preflight, durationMs: duration() };
  }
  if (op.tool === 'strip-header-footer') {
    const { executeStripHeaderFooter } = await import('../engines/campus/reviewPrivacyEngine');
    return { jobId, tool: op.tool, artifacts: await executeStripHeaderFooter(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'share-safe-preset') {
    const { executeShareSafe } = await import('../inspection/shareSafe');
    const res = await executeShareSafe(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, ...(res.check !== undefined ? { redactionCheck: res.check } : {}), durationMs: duration() };
  }

  // Stage 5 Everyday Power & Student Academic Tools
  if (op.tool === 'browser-batch') {
    const { executeBrowserBatch } = await import('../engines/student/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeBrowserBatch(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'collate-duplex') {
    const { executeCollateDuplex } = await import('../engines/student/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeCollateDuplex(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'group-project-merge') {
    const { executeGroupProjectMerge } = await import('../engines/student/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeGroupProjectMerge(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'highlights-to-notes') {
    const { executeHighlightsToNotes } = await import('../engines/student/studentAndBatchEngine');
    const res = await executeHighlightsToNotes(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'lms-submission-check') {
    const { executeLmsSubmissionCheck } = await import('../engines/student/studentAndBatchEngine');
    const report = await executeLmsSubmissionCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: [], preflightSummary: report, durationMs: duration() };
  }
  if (op.tool === 'thesis-wizard') {
    const { executeThesisWizard } = await import('../engines/student/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeThesisWizard(op, sourceBuffers, onProgress), durationMs: duration() };
  }

  // Stage 6 Teacher Classroom Batch Suite
  if (op.tool === 'exam-builder') {
    const { executeExamBuilder } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeExamBuilder(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'class-list-personalize') {
    const { executeClassListPersonalize } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeClassListPersonalize(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'tap-to-grade') {
    const { executeTapToGrade } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeTapToGrade(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'bubble-answer-sheet') {
    const { executeBubbleAnswerSheet } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeBubbleAnswerSheet(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'accessible-handout') {
    const { executeAccessibleHandout } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeAccessibleHandout(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'redact-by-search') {
    const { executeRedactBySearch } = await import('../engines/teacher/teacherEngine');
    const res = await executeRedactBySearch(op, sourceBuffers, onProgress);
    return {
      jobId,
      tool: op.tool,
      artifacts: res.artifacts,
      extractedText: res.extractedText,
      redactionReport: res.redactionReport,
      redactionPages: res.redactionPages,
      durationMs: duration(),
    };
  }
  if (op.tool === 'per-page-qr') {
    const { executePerPageQr } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executePerPageQr(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'signin-sheet-generator') {
    const { executeSignInSheetGenerator } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeSignInSheetGenerator(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'split-submissions') {
    const { executeSplitSubmissions } = await import('../engines/teacher/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeSplitSubmissions(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  // Stage 6 Student & Teacher Expansion
  if (op.tool === 'bibtex-references') {
    const { executeBibTexReferences } = await import('../engines/student/studentExpansionEngine');
    const res = await executeBibTexReferences(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'chapter-word-count') {
    const { executeChapterWordCount } = await import('../engines/student/studentExpansionEngine');
    const res = await executeChapterWordCount(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'highlights-to-quiz') {
    const { executeHighlightsToQuiz } = await import('../engines/student/studentExpansionEngine');
    return { jobId, tool: op.tool, artifacts: await executeHighlightsToQuiz(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'anonymous-marking') {
    const { executeAnonymousMarking } = await import('../engines/teacher/teacherExpansionEngine');
    return { jobId, tool: op.tool, artifacts: await executeAnonymousMarking(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'practice-paper') {
    const { executePracticePaper } = await import('../engines/teacher/teacherExpansionEngine');
    return { jobId, tool: op.tool, artifacts: await executePracticePaper(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'exam-room-labels') {
    const { executeExamRoomLabels } = await import('../engines/teacher/teacherExpansionEngine');
    return { jobId, tool: op.tool, artifacts: await executeExamRoomLabels(op, onProgress), durationMs: duration() };
  }
  // Stage 7 Designer Print Studio
  if (op.tool === 'bleed-crop-marks') {
    const { executeBleedCropMarks } = await import('../engines/designer/designerPrintEngine');
    return { jobId, tool: op.tool, artifacts: await executeBleedCropMarks(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'color-preflight') {
    const { executeColorPreflight } = await import('../engines/designer/designerPrintEngine');
    const res = await executeColorPreflight(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'font-inspector') {
    const { executeFontInspector } = await import('../engines/designer/designerPrintEngine');
    const res = await executeFontInspector(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'export-svg-png') {
    const { executeExportSvgPng } = await import('../engines/designer/designerPrintEngine');
    return { jobId, tool: op.tool, artifacts: await executeExportSvgPng(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'step-and-repeat') {
    const { executeStepAndRepeat } = await import('../engines/designer/designerPrintEngine');
    const res = await executeStepAndRepeat(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'extract-palette') {
    const { executeExtractPalette } = await import('../engines/designer/designerPrintEngine');
    const res = await executeExtractPalette(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  // Stage 6 Student Revision Suite (6)
  if (op.tool === 'citation-crosscheck') {
    const { executeCitationCrossCheck } = await import('../engines/student/studentRevisionEngine');
    const res = await executeCitationCrossCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'thesis-format-check') {
    const { executeThesisFormatCheck } = await import('../engines/student/studentRevisionEngine');
    const res = await executeThesisFormatCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'cheat-sheet-builder') {
    const { executeCheatSheetBuilder } = await import('../engines/student/studentRevisionEngine');
    return { jobId, tool: op.tool, artifacts: await executeCheatSheetBuilder(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'course-pack-builder') {
    const { executeCoursePackBuilder } = await import('../engines/student/studentRevisionEngine');
    return { jobId, tool: op.tool, artifacts: await executeCoursePackBuilder(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'clean-notebook-scans') {
    const { executeCleanNotebookScans } = await import('../engines/student/studentRevisionEngine');
    return { jobId, tool: op.tool, artifacts: await executeCleanNotebookScans(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'past-paper-selftest') {
    const { executePastPaperSelfTest } = await import('../engines/student/studentRevisionEngine');
    return { jobId, tool: op.tool, artifacts: await executePastPaperSelfTest(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  // v5 Stage 4 Student Pro Suite (09-14)
  if (op.tool === 'source-linked-citations') {
    const { executeSourceLinkedCitations } = await import('../engines/student/thesisAndStudyAidsEngine');
    const res = await executeSourceLinkedCitations(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'image-occlusion-cards') {
    const { executeImageOcclusionCards } = await import('../engines/student/thesisAndStudyAidsEngine');
    return { jobId, tool: op.tool, artifacts: await executeImageOcclusionCards(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'thesis-consistency-check') {
    const { executeThesisConsistencyCheck } = await import('../engines/student/thesisAndStudyAidsEngine');
    const res = await executeThesisConsistencyCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'arabic-tech-glossary') {
    const { executeArabicTechGlossary } = await import('../engines/student/thesisAndStudyAidsEngine');
    const res = await executeArabicTechGlossary(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'reading-queue-builder') {
    const { executeReadingQueueBuilder } = await import('../engines/student/thesisAndStudyAidsEngine');
    const res = await executeReadingQueueBuilder(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'submission-receipt') {
    const { executeSubmissionReceipt } = await import('../engines/student/thesisAndStudyAidsEngine');
    const res = await executeSubmissionReceipt(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  // Stage 6 Teacher Assessment Suite (5 worker ops + Mark Beside Model Answer in UI)
  if (op.tool === 'question-bank-exam') {
    const { executeQuestionBankExam } = await import('../engines/teacher/teacherAssessmentEngine');
    const res = await executeQuestionBankExam(op, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'grade-report-pdf') {
    const { executeGradeReportPdf } = await import('../engines/teacher/teacherAssessmentEngine');
    const res = await executeGradeReportPdf(op, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'attendance-from-scan') {
    const { executeAttendanceFromScan } = await import('../engines/teacher/teacherAssessmentEngine');
    const res = await executeAttendanceFromScan(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'report-card-merge') {
    const { executeReportCardMerge } = await import('../engines/teacher/teacherAssessmentEngine');
    return { jobId, tool: op.tool, artifacts: await executeReportCardMerge(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'ministry-plan-template') {
    const { executeMinistryPlanTemplate } = await import('../engines/teacher/teacherAssessmentEngine');
    return { jobId, tool: op.tool, artifacts: await executeMinistryPlanTemplate(op, onProgress), durationMs: duration() };
  }
  // v5 Stage 5 Teacher Pro Suite (15-20)
  if (op.tool === 'omr-bubble-reader') {
    const { executeOmrBubbleReader } = await import('../engines/teacher/omrAndModerationEngine');
    const res = await executeOmrBubbleReader(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'moderate-rubric-grading') {
    const { executeModerateRubricGrading } = await import('../engines/teacher/omrAndModerationEngine');
    const res = await executeModerateRubricGrading(op, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'private-feedback-return') {
    const { executePrivateFeedbackReturn } = await import('../engines/teacher/omrAndModerationEngine');
    const res = await executePrivateFeedbackReturn(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'verify-scanned-split') {
    const { executeVerifyScannedSplit } = await import('../engines/teacher/omrAndModerationEngine');
    const res = await executeVerifyScannedSplit(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'accessible-exam-variants') {
    const { executeAccessibleExamVariants } = await import('../engines/teacher/omrAndModerationEngine');
    return { jobId, tool: op.tool, artifacts: await executeAccessibleExamVariants(op, onProgress), durationMs: duration() };
  }
  // Stage 7 Designer Prepress & Pro Print Studio (10 worker ops)
  if (op.tool === 'ink-coverage-check') {
    const { executeInkCoverageCheck } = await import('../engines/designer/designerPrepressEngine');
    const res = await executeInkCoverageCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'cmyk-soft-proof') {
    const { executeCmykSoftProof } = await import('../engines/designer/designerPrepressEngine');
    return { jobId, tool: op.tool, artifacts: await executeCmykSoftProof(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'low-res-map') {
    const { executeLowResMap } = await import('../engines/designer/designerPrepressEngine');
    const res = await executeLowResMap(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'rich-black-overprint') {
    const { executeRichBlackOverprintCheck } = await import('../engines/designer/designerPrepressEngine');
    const res = await executeRichBlackOverprintCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'pdfx-preflight') {
    const { executePdfXPreflight } = await import('../engines/designer/designerPrepressEngine');
    const res = await executePdfXPreflight(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'transparency-report') {
    const { executeTransparencyReport } = await import('../engines/designer/designerPrepressEngine');
    const res = await executeTransparencyReport(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'grid-guides-overlay') {
    const { executeGridGuidesOverlay } = await import('../engines/designer/designerPrepressEngine');
    return { jobId, tool: op.tool, artifacts: await executeGridGuidesOverlay(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'portfolio-builder') {
    const { executePortfolioBuilder } = await import('../engines/designer/designerPrepressEngine');
    return { jobId, tool: op.tool, artifacts: await executePortfolioBuilder(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'client-proof-sheet') {
    const { executeClientProofSheet } = await import('../engines/designer/designerPrepressEngine');
    return { jobId, tool: op.tool, artifacts: await executeClientProofSheet(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'export-spreads') {
    const { executeExportSpreads } = await import('../engines/designer/designerPrepressEngine');
    return { jobId, tool: op.tool, artifacts: await executeExportSpreads(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  // v5 Stage 6 Designers Pro Suite (Items 21-31)
  if (op.tool === 'page-box-inspector') {
    const { executePageBoxInspector } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executePageBoxInspector(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'bleed-coverage-check') {
    const { executeBleedCoverageCheck } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executeBleedCoverageCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'plate-separations') {
    const { executePlateSeparations } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executePlateSeparations(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'hairline-finder') {
    const { executeHairlineFinder } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executeHairlineFinder(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'translated-layout-check') {
    const { executeTranslatedLayoutCheck } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executeTranslatedLayoutCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'extract-vector-region') {
    const { executeExtractVectorRegion } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executeExtractVectorRegion(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'typography-audit') {
    const { executeTypographyAudit } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executeTypographyAudit(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'print-handoff-package') {
    const { executePrintHandoffPackage } = await import('../engines/designer/prepressAuditsEngine');
    const res = await executePrintHandoffPackage(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }

  const { executeCustomPipeline } = await import('../engines/campus/pipelineEngine');
  return { jobId, tool: op.tool, artifacts: await executeCustomPipeline(op, sourceBuffers, onProgress), durationMs: duration() };
}

/**
 * Suggestion 4 (v5.9): every PDF the app saves declares its language (/Lang ar or en), so screen
 * readers pick an Arabic voice. Best effort: a file that cannot be tagged is returned unchanged.
 */
async function tagPdfArtifactsWithLanguage(result: OperationResult): Promise<OperationResult> {
  if (!result.artifacts.some((a) => a.mimeType === 'application/pdf')) return result;
  const { addPdfLanguageTag } = await import('../utils/pdfLanguageTag');
  const artifacts = await Promise.all(
    result.artifacts.map(async (a) => {
      if (a.mimeType !== 'application/pdf') return a;
      try {
        const buffer = await addPdfLanguageTag(a.buffer);
        return buffer === a.buffer ? a : { ...a, buffer, byteLength: buffer.byteLength };
      } catch {
        return a;
      }
    }),
  );
  return { ...result, artifacts };
}

self.onmessage = async (event: MessageEvent<UnifiedWorkerRequest>): Promise<void> => {
  const request = event.data;
  if (request.type === 'CANCEL_JOB') {
    cancelledJobs.add(request.jobId);
    return;
  }

  const startedAt = performance.now();
  try {
    if (request.type === 'INSPECT_PDF') {
      const { inspectPdfBuffer } = await import('../inspection/pdfInspector');
      const report = await inspectPdfBuffer(request.documentId, request.fileName, request.buffer);
      if (cancelledJobs.delete(request.jobId)) return;
      postResponse({ type: 'INSPECT_SUCCESS', jobId: request.jobId, report });
      return;
    }

    const onProgress = (percent: number, stage: string): void => {
      if (!cancelledJobs.has(request.jobId)) {
        postResponse({ type: 'PROGRESS', jobId: request.jobId, percent, stage });
      }
    };

    const result = await withArabicFont(request.operation, (operation) => dispatchOperation(request.jobId, operation, request.sourceBuffers, startedAt, onProgress));

    if (cancelledJobs.delete(request.jobId)) {
      postResponse({ type: 'ERROR', jobId: request.jobId, error: { code: 'JOB_CANCELLED', message: 'Job was cancelled by user.' } });
      return;
    }

    const tagged = await tagPdfArtifactsWithLanguage(result);
    const transferables: Transferable[] = tagged.artifacts.map((a) => a.buffer);
    postResponse({ type: 'OPERATION_SUCCESS', jobId: request.jobId, result: tagged }, transferables);
  } catch (error) {
    cancelledJobs.delete(request.jobId);
    postResponse({ type: 'ERROR', jobId: request.jobId, error: normalizeToToolboxError(error) });
  }
};
