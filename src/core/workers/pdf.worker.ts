/// <reference lib="webworker" />

import { normalizeToToolboxError } from '../errors';
import { inspectPdfBuffer } from '../inspection/pdfInspector';
import { executeStructuralOperation } from '../engines/structural/structuralEngine';
import type { DocumentId, JobId, OperationResult } from '../types';
import type {
  UnifiedToolOperation,
  UnifiedWorkerRequest,
  UnifiedWorkerResponse,
} from '../types.unified';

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

  // Core v1.0 Structural
  if (
    op.tool === 'merge' ||
    op.tool === 'split' ||
    op.tool === 'organize' ||
    op.tool === 'metadata' ||
    op.tool === 'images-to-pdf'
  ) {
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
    const artifacts = await executeWatermarkAndNumbering(op, sourceBuffers);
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
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'extract-images') {
    const { executeExtractImages } = await import('../engines/campus/extractionEngine');
    return { jobId, tool: op.tool, artifacts: await executeExtractImages(op, sourceBuffers, onProgress), durationMs: duration() };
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
    const { executeTrueRedaction } = await import('../engines/campus/reviewPrivacyEngine');
    return { jobId, tool: op.tool, artifacts: await executeTrueRedaction(op, sourceBuffers, onProgress), durationMs: duration() };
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
    const { executeShareSafePreset } = await import('../engines/campus/reviewPrivacyEngine');
    return { jobId, tool: op.tool, artifacts: await executeShareSafePreset(op, sourceBuffers, onProgress), durationMs: duration() };
  }

  // Stage 5 Everyday Power & Student Academic Tools
  if (op.tool === 'browser-batch') {
    const { executeBrowserBatch } = await import('../engines/stage5/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeBrowserBatch(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'collate-duplex') {
    const { executeCollateDuplex } = await import('../engines/stage5/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeCollateDuplex(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'group-project-merge') {
    const { executeGroupProjectMerge } = await import('../engines/stage5/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeGroupProjectMerge(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'highlights-to-notes') {
    const { executeHighlightsToNotes } = await import('../engines/stage5/studentAndBatchEngine');
    const res = await executeHighlightsToNotes(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, extractedText: res.extractedText, durationMs: duration() };
  }
  if (op.tool === 'lms-submission-check') {
    const { executeLmsSubmissionCheck } = await import('../engines/stage5/studentAndBatchEngine');
    const report = await executeLmsSubmissionCheck(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: [], preflightSummary: report, durationMs: duration() };
  }
  if (op.tool === 'thesis-wizard') {
    const { executeThesisWizard } = await import('../engines/stage5/studentAndBatchEngine');
    return { jobId, tool: op.tool, artifacts: await executeThesisWizard(op, sourceBuffers, onProgress), durationMs: duration() };
  }

  // Stage 6 Teacher Classroom Batch Suite
  if (op.tool === 'exam-builder') {
    const { executeExamBuilder } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeExamBuilder(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'class-list-personalize') {
    const { executeClassListPersonalize } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeClassListPersonalize(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'tap-to-grade') {
    const { executeTapToGrade } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeTapToGrade(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'bubble-answer-sheet') {
    const { executeBubbleAnswerSheet } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeBubbleAnswerSheet(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'accessible-handout') {
    const { executeAccessibleHandout } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeAccessibleHandout(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'redact-by-search') {
    const { executeRedactBySearch } = await import('../engines/stage6/teacherEngine');
    const res = await executeRedactBySearch(op, sourceBuffers, onProgress);
    return { jobId, tool: op.tool, artifacts: res.artifacts, durationMs: duration() };
  }
  if (op.tool === 'per-page-qr') {
    const { executePerPageQr } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executePerPageQr(op, sourceBuffers, onProgress), durationMs: duration() };
  }
  if (op.tool === 'signin-sheet-generator') {
    const { executeSignInSheetGenerator } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeSignInSheetGenerator(op, onProgress), durationMs: duration() };
  }
  if (op.tool === 'split-submissions') {
    const { executeSplitSubmissions } = await import('../engines/stage6/teacherEngine');
    return { jobId, tool: op.tool, artifacts: await executeSplitSubmissions(op, sourceBuffers, onProgress), durationMs: duration() };
  }

  const { executeCustomPipeline } = await import('../engines/campus/pipelineEngine');
  return { jobId, tool: op.tool, artifacts: await executeCustomPipeline(op, sourceBuffers, onProgress), durationMs: duration() };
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

    const result = await dispatchOperation(
      request.jobId,
      request.operation,
      request.sourceBuffers,
      startedAt,
      onProgress,
    );

    if (cancelledJobs.delete(request.jobId)) {
      postResponse({ type: 'ERROR', jobId: request.jobId, error: { code: 'JOB_CANCELLED', message: 'Job was cancelled by user.' } });
      return;
    }

    const transferables: Transferable[] = result.artifacts.map((a) => a.buffer);
    postResponse({ type: 'OPERATION_SUCCESS', jobId: request.jobId, result }, transferables);
  } catch (error) {
    cancelledJobs.delete(request.jobId);
    postResponse({ type: 'ERROR', jobId: request.jobId, error: normalizeToToolboxError(error) });
  }
};
