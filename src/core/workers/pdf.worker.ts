/// <reference lib="webworker" />

import { normalizeToToolboxError } from '../errors';
import { inspectPdfBuffer } from '../inspection/pdfInspector';
import { executeStructuralOperation } from '../engines/structural/structuralEngine';
import type { JobId, OperationResult } from '../types';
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

function isWasmOperation(op: UnifiedToolOperation): boolean {
  return op.tool === 'compress' || op.tool === 'flatten';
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
      const report = await inspectPdfBuffer(
        request.documentId,
        request.fileName,
        request.buffer,
      );
      if (cancelledJobs.delete(request.jobId)) return;
      postResponse({
        type: 'INSPECT_SUCCESS',
        jobId: request.jobId,
        report,
      });
      return;
    }

    const onProgress = (percent: number, stage: string): void => {
      if (!cancelledJobs.has(request.jobId)) {
        postResponse({
          type: 'PROGRESS',
          jobId: request.jobId,
          percent,
          stage,
        });
      }
    };

    let result: OperationResult;
    const op = request.operation;

    if (op.tool === 'encrypt' || op.tool === 'unlock') {
      onProgress(20, 'loading-security-wasm');
      const { executeSecurityOperation } = await import('../engines/wasm/securityEngine');
      const artifacts = await executeSecurityOperation(op, request.sourceBuffers);
      onProgress(100, 'done');
      result = {
        jobId: request.jobId,
        tool: op.tool,
        artifacts,
        durationMs: Math.round(performance.now() - startedAt),
      };
    } else if (op.tool === 'watermark-and-number') {
      onProgress(20, 'shaping-arabic-glyphs');
      const { executeWatermarkAndNumbering } = await import(
        '../engines/structural/arabicWatermarkEngine'
      );
      const artifacts = await executeWatermarkAndNumbering(op, request.sourceBuffers);
      onProgress(100, 'done');
      result = {
        jobId: request.jobId,
        tool: op.tool,
        artifacts,
        durationMs: Math.round(performance.now() - startedAt),
      };
    } else if (isWasmOperation(op)) {
      const { executeWasmOperation } = await import('../engines/wasm/wasmEngine');
      const wasmOut = await executeWasmOperation(op, request.sourceBuffers, onProgress);
      result = {
        jobId: request.jobId,
        tool: op.tool,
        artifacts: wasmOut.artifacts,
        durationMs: Math.round(performance.now() - startedAt),
        ...(wasmOut.compressionReport !== undefined
          ? { compressionReport: wasmOut.compressionReport }
          : {}),
      };
    } else if (op.tool === 'pdf-to-images') {
      const { executePdfToImages } = await import('../engines/structural/pdfToImagesEngine');
      const artifacts = await executePdfToImages(op, request.sourceBuffers, onProgress);
      result = {
        jobId: request.jobId,
        tool: op.tool,
        artifacts,
        durationMs: Math.round(performance.now() - startedAt),
      };
    } else {
      const artifacts = await executeStructuralOperation(op, request.sourceBuffers, onProgress);
      result = {
        jobId: request.jobId,
        tool: op.tool,
        artifacts,
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    if (cancelledJobs.delete(request.jobId)) {
      postResponse({
        type: 'ERROR',
        jobId: request.jobId,
        error: { code: 'JOB_CANCELLED', message: 'Job was cancelled by user.' },
      });
      return;
    }

    const transferables: Transferable[] = result.artifacts.map((a) => a.buffer);
    postResponse(
      {
        type: 'OPERATION_SUCCESS',
        jobId: request.jobId,
        result,
      },
      transferables,
    );
  } catch (error) {
    cancelledJobs.delete(request.jobId);
    postResponse({
      type: 'ERROR',
      jobId: request.jobId,
      error: normalizeToToolboxError(error),
    });
  }
};
