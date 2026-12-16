import type { DocumentId, WorkerRequest } from '../types';

export function cloneBufferForTransfer(source: ArrayBuffer): ArrayBuffer {
  return source.slice(0);
}

export function extractTransferables(request: WorkerRequest): Transferable[] {
  const seen = new Set<ArrayBuffer>();

  if (request.type === 'INSPECT_PDF') {
    seen.add(request.buffer);
  } else if (request.type === 'EXECUTE_OPERATION') {
    const entries = Object.values(request.sourceBuffers) as ArrayBuffer[];
    for (const buf of entries) {
      seen.add(buf);
    }

    if (request.operation.tool === 'images-to-pdf') {
      for (const img of request.operation.images) {
        seen.add(img.buffer);
      }
    }
  }

  return Array.from(seen);
}

export function buildTransferableSourceMap(
  registry: ReadonlyMap<DocumentId, ArrayBuffer>,
  requiredIds: readonly DocumentId[],
): Record<DocumentId, ArrayBuffer> {
  const result = {} as Record<DocumentId, ArrayBuffer>;
  for (const id of requiredIds) {
    const original = registry.get(id);
    if (original === undefined) {
      throw new Error(`Missing source buffer for document: ${id}`);
    }
    result[id] = cloneBufferForTransfer(original);
  }
  return result;
}
