import type {
  DocumentId,
  JobId,
  OperationResult,
  PdfInspectionReport,
  PdfToolboxError,
  ToolOperation,
} from './types';
import type { SecurityOperation, WatermarkAndNumberingOperation } from './types.v2';

export type UnifiedToolOperation =
  | ToolOperation
  | SecurityOperation
  | WatermarkAndNumberingOperation;

export type ActiveWorkspaceTool = UnifiedToolOperation['tool'] | 'desktop-batch';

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
    for (const buf of Object.values(request.sourceBuffers) as ArrayBuffer[]) {
      seen.add(buf);
    }
    if (request.operation.tool === 'images-to-pdf') {
      for (const img of request.operation.images) {
        seen.add(img.buffer);
      }
    } else if (request.operation.tool === 'watermark-and-number') {
      seen.add(request.operation.arabicFontBytes);
    }
  }

  return Array.from(seen);
}
