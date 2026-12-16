import { PdfToolboxDomainError } from '../../errors';
import { asDocumentId, type DocumentId, type OutputArtifact } from '../../types';
import type { CampusToolOperation, PipelineStepKind, SavedPipeline } from '../../types.campus';
import { executeStructuralOperation, type ProgressCallback } from '../structural/structuralEngine';
import { COMPRESSION_PRESETS } from '../wasm/compressionProfiles';
import { executeWasmOperation } from '../wasm/wasmEngine';
import { executeMixedNumbering, executeTargetSizeCompress } from './academicEngine';
import { executeAutoCrop, executeRemoveBlankPages } from './canvasTransforms';
import { executeNormalizePages } from './studyEngine';

const PIPELINE_STORAGE_KEY = 'pdftoolbox.campus.pipelines.v1';

export const DEFAULT_CAMPUS_PIPELINES: readonly SavedPipeline[] = [
  { id: 'moodle-submit', name: 'Moodle / Blackboard Ready (A4 + Clean + <5MB)', steps: ['normalize-a4', 'wipe-metadata', 'compress-target-5mb'] },
  { id: 'exam-print', name: 'Exam Study Pack (Auto-Crop + Remove Blanks + Numbering)', steps: ['remove-blank-pages', 'auto-crop', 'mixed-numbering'] },
];

export function loadSavedPipelines(): readonly SavedPipeline[] {
  try {
    const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
    if (raw === null) return DEFAULT_CAMPUS_PIPELINES;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as readonly SavedPipeline[]) : DEFAULT_CAMPUS_PIPELINES;
  } catch {
    return DEFAULT_CAMPUS_PIPELINES;
  }
}

export function savePipelines(pipelines: readonly SavedPipeline[]): void {
  try { window.localStorage.setItem(PIPELINE_STORAGE_KEY, JSON.stringify(pipelines)); } catch { /* ignore */ }
}

async function runSingleStep(
  step: PipelineStepKind,
  docId: DocumentId,
  buffer: ArrayBuffer,
  outputFileName: string,
  onProgress: ProgressCallback,
): Promise<ArrayBuffer> {
  const map: Record<DocumentId, ArrayBuffer> = { [docId]: buffer };
  switch (step) {
    case 'normalize-a4': return (await executeNormalizePages({ tool: 'normalize-pages', documentId: docId, targetSize: 'A4', orientation: 'auto', marginMm: 8, outputFileName }, map, onProgress))[0]?.buffer ?? buffer;
    case 'auto-crop': return (await executeAutoCrop({ tool: 'auto-crop', documentId: docId, paddingPt: 10, whiteThreshold: 242, outputFileName }, map, onProgress))[0]?.buffer ?? buffer;
    case 'remove-blank-pages': return (await executeRemoveBlankPages({ tool: 'remove-blank-pages', documentId: docId, whiteRatioThreshold: 0.992, outputFileName }, map, onProgress)).artifacts[0]?.buffer ?? buffer;
    case 'mixed-numbering': return (await executeMixedNumbering({ tool: 'mixed-numbering', documentId: docId, skipFirstPages: 1, frontMatterEndPage: 0, frontMatterStyle: 'roman', mainDigitStyle: 'western', outputFileName }, map, onProgress))[0]?.buffer ?? buffer;
    case 'wipe-metadata': return (await executeStructuralOperation({ tool: 'metadata', documentId: docId, mode: 'wipe-all', outputFileName }, map, onProgress))[0]?.buffer ?? buffer;
    case 'compress-balanced': return (await executeWasmOperation({ tool: 'compress', documentId: docId, profile: COMPRESSION_PRESETS.balanced, outputFileName }, map, onProgress)).artifacts[0]?.buffer ?? buffer;
    case 'compress-target-5mb': return (await executeTargetSizeCompress({ tool: 'compress-target-size', documentId: docId, targetMaxBytes: 5 * 1024 * 1024, stripMetadata: true, outputFileName }, map, onProgress)).artifacts[0]?.buffer ?? buffer;
    case 'flatten-sanitize': return (await executeWasmOperation({ tool: 'flatten', documentId: docId, flattenForms: true, flattenAnnotations: true, removeScripts: true, outputFileName }, map, onProgress)).artifacts[0]?.buffer ?? buffer;
  }
}

export async function executeCustomPipeline(
  op: Extract<CampusToolOperation, { readonly tool: 'run-pipeline' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const initial = sourceBuffers[op.documentId];
  if (initial === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  if (op.steps.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Select at least one pipeline step.');

  let currentBuffer = initial.slice(0);
  const tempDocId = asDocumentId('pipeline-stage');
  for (let i = 0; i < op.steps.length; i += 1) {
    const step = op.steps[i];
    if (step === undefined) continue;
    const basePct = Math.round((i / op.steps.length) * 95);
    const spanPct = Math.round(95 / op.steps.length);
    currentBuffer = await runSingleStep(step, tempDocId, currentBuffer, op.outputFileName, (subPct, stage) => {
      onProgress(basePct + Math.round((subPct / 100) * spanPct), `${step}:${stage}`);
    });
  }
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: currentBuffer.byteLength, buffer: currentBuffer }];
}
