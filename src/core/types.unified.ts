import type {
  DocumentId,
  JobId,
  OperationResult,
  PdfInspectionReport,
  PdfToolboxError,
  ToolOperation,
} from './types';
import type { CampusToolOperation } from './types.campus';
import type { EverydayToolOperation } from './types.everyday';
import type { Stage5ToolOperation } from './types.student';
import type { DesignerToolOperation } from './types.designer';
import type { Stage6ToolOperation } from './types.teacher';
import type { FixScanOperation, MakeFormOperation, MarkPdfOperation } from './types.pageWork';
import type { DirectionOperation } from './types.direction';
import type { EditTextOperation } from './types.paragraph';
import type { RedactionCheckOperation } from './types.redaction';
import type { SecurityOperation, WatermarkAndNumberingOperation } from './types.securityAndBatch';

export type UnifiedToolOperation =
  | ToolOperation
  | SecurityOperation
  | WatermarkAndNumberingOperation
  | CampusToolOperation
  | EverydayToolOperation
  | Stage5ToolOperation
  | Stage6ToolOperation
  | DesignerToolOperation
  | RedactionCheckOperation
  | MarkPdfOperation
  | MakeFormOperation
  | FixScanOperation
  | DirectionOperation
  | EditTextOperation;

export type ActiveWorkspaceTool =
  | UnifiedToolOperation['tool']
  | 'desktop-batch'
  | 'bayan-arabic-studio'
  | 'drawing-measure'
  | 'multi-pdf-search'
  | 'verify-signature';

/** Jobs that a panel starts by itself. */
export type PanelOperation = RedactionCheckOperation | MarkPdfOperation | MakeFormOperation | FixScanOperation | DirectionOperation | EditTextOperation;

/** Tools whose panel does all the work itself: no shared run button. */
export type PanelOnlyTool = 'desktop-batch' | 'bayan-arabic-studio' | 'drawing-measure' | 'multi-pdf-search' | 'verify-signature' | 'check-redaction' | 'mark-pdf' | 'make-form' | 'fix-scan' | 'fix-arabic-direction' | 'edit-text';

export function isPanelOnlyTool(tool: ActiveWorkspaceTool): tool is PanelOnlyTool {
  return (
    tool === 'desktop-batch' ||
    tool === 'bayan-arabic-studio' ||
    tool === 'drawing-measure' ||
    tool === 'multi-pdf-search' ||
    tool === 'verify-signature' ||
    tool === 'check-redaction' ||
    tool === 'mark-pdf' ||
    tool === 'make-form' ||
    tool === 'fix-scan' ||
    tool === 'fix-arabic-direction' ||
    tool === 'edit-text'
  );
}

export type UnifiedWorkerRequest =
  | {
      readonly type: 'INSPECT_PDF';
      readonly jobId: JobId;
      readonly documentId: DocumentId;
      readonly fileName: string;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly type: 'EXECUTE_OPERATION';
      readonly jobId: JobId;
      readonly operation: UnifiedToolOperation;
      readonly sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>;
    }
  | {
      readonly type: 'CANCEL_JOB';
      readonly jobId: JobId;
    };

export type UnifiedWorkerResponse =
  | {
      readonly type: 'PROGRESS';
      readonly jobId: JobId;
      readonly percent: number;
      readonly stage: string;
    }
  | {
      readonly type: 'INSPECT_SUCCESS';
      readonly jobId: JobId;
      readonly report: PdfInspectionReport;
    }
  | {
      readonly type: 'OPERATION_SUCCESS';
      readonly jobId: JobId;
      readonly result: OperationResult;
    }
  | {
      readonly type: 'ERROR';
      readonly jobId: JobId;
      readonly error: PdfToolboxError;
    };

export function extractUnifiedTransferables(request: UnifiedWorkerRequest): Transferable[] {
  const seen = new Set<ArrayBuffer>();

  if (request.type === 'INSPECT_PDF') {
    seen.add(request.buffer);
  } else if (request.type === 'EXECUTE_OPERATION') {
    for (const buf of Object.values<ArrayBuffer>(request.sourceBuffers)) {
      seen.add(buf);
    }
    const op = request.operation;
    if (op.tool === 'images-to-pdf') {
      for (const img of op.images) seen.add(img.buffer);
    } else if (op.tool === 'watermark-and-number') {
      seen.add(op.arabicFontBytes);
    } else if (op.tool === 'academic-cover') {
      if (op.arabicFontBytes !== undefined) seen.add(op.arabicFontBytes);
      if (op.logoBytes !== undefined) seen.add(op.logoBytes);
    } else if (
      op.tool === 'mixed-numbering' ||
      op.tool === 'markdown-to-pdf' ||
      op.tool === 'share-safe-preset' ||
      op.tool === 'type-and-fill' ||
      op.tool === 'quick-stamp' ||
      op.tool === 'group-project-merge' ||
      op.tool === 'thesis-wizard' ||
      op.tool === 'exam-builder' ||
      op.tool === 'class-list-personalize' ||
      op.tool === 'tap-to-grade' ||
      op.tool === 'signin-sheet-generator' ||
      op.tool === 'offline-ocr' ||
      op.tool === 'bubble-answer-sheet' ||
      op.tool === 'fix-typo' ||
      op.tool === 'bibtex-references' ||
      op.tool === 'highlights-to-quiz' ||
      op.tool === 'practice-paper' ||
      op.tool === 'exam-room-labels' ||
      op.tool === 'office-to-pdf' ||
      op.tool === 'course-pack-builder' ||
      op.tool === 'question-bank-exam' ||
      op.tool === 'report-card-merge' ||
      op.tool === 'ministry-plan-template' ||
      op.tool === 'arabic-tech-glossary' ||
      op.tool === 'private-feedback-return' ||
      op.tool === 'accessible-exam-variants'
    ) {
      if (op.arabicFontBytes !== undefined) seen.add(op.arabicFontBytes);
    } else if (op.tool === 'sign-handwritten') {
      seen.add(op.signaturePngBytes);
    } else if (op.tool === 'camera-scanner') {
      for (const frame of op.frames) seen.add(frame.buffer);
    } else if (op.tool === 'id-card-merge') {
      seen.add(op.frontImage.buffer);
      seen.add(op.backImage.buffer);
    } else if (op.tool === 'receipts-binder') {
      for (const r of op.receipts) seen.add(r.buffer);
      if (op.arabicFontBytes !== undefined) seen.add(op.arabicFontBytes);
    } else if (op.tool === 'passport-photo-sheet' || op.tool === 'photo-to-text') {
      seen.add(op.photoBuffer);
    } else if (op.tool === 'letter-templates') {
      if (op.signaturePngBytes !== undefined) seen.add(op.signaturePngBytes);
      if (op.arabicFontBytes !== undefined) seen.add(op.arabicFontBytes);
    } else if (op.tool === 'pdf-attachments' && op.attachmentsToAdd !== undefined) {
      for (const att of op.attachmentsToAdd) seen.add(att.buffer);
    } else if (op.tool === 'portfolio-builder' && op.images !== undefined) {
      for (const img of op.images) seen.add(img.buffer);
    } else if (op.tool === 'rescue-phone-photo') {
      seen.add(op.rectifiedImageBuffer);
    } else if (op.tool === 'smart-signature-lines' && op.signaturePngBytes !== undefined) {
      seen.add(op.signaturePngBytes);
    }
    if (op.tool === 'office-to-pdf') {
      seen.add(op.fileBuffer);
    }
  }

  return Array.from(seen);
}
