import { executeShareSafePreset } from '../engines/campus/reviewPrivacyEngine';
import type { DocumentId, OutputArtifact } from '../types';
import type { CampusToolOperation } from '../types.campus';
import type { RedactionCheckResult, RedactionLeak, RedactionLeakKind } from '../types.redaction';
import { checkRedaction } from './redactionCheck';
import { executeRedactionCheck } from './redactionCleanup';

type ShareSafeOperation = Extract<CampusToolOperation, { readonly tool: 'share-safe-preset' }>;

/** Hidden parts that nobody would want to send along. Text of a searchable scan is not among them. */
const REMOVED_ALWAYS: ReadonlySet<RedactionLeakKind> = new Set(['covered-text', 'covered-picture', 'unapplied-mark', 'hidden-layer', 'hidden-field', 'outside-page']);

const only = (id: DocumentId, buffer: ArrayBuffer): Readonly<Record<DocumentId, ArrayBuffer>> => Object.fromEntries([[id, buffer]]) as Record<DocumentId, ArrayBuffer>;

/**
 * "Share-safe copy" with its promise kept: first the redaction check, then what it finds is deleted
 * and checked again, and only then the comments, details, scripts and attachments go.
 */
export async function executeShareSafe(
  op: ShareSafeOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: (percent: number, stage: string) => void,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly check?: RedactionCheckResult }> {
  const source = sourceBuffers[op.documentId];
  if (op.removeHidden === false || source === undefined) return { artifacts: await executeShareSafePreset(op, sourceBuffers, onProgress) };

  const before = await checkRedaction(source.slice(0), (pct, stage) => { onProgress(Math.round(pct * 0.3), stage); });
  const found = before.leaks.filter((l) => REMOVED_ALWAYS.has(l.kind));
  let buffer = source;
  let check: RedactionCheckResult = { mode: 'remove', report: before, removedCount: 0, picturePages: [], textPages: [], stillVisibleOnPages: [] };
  if (found.length > 0) {
    const cleaned = await executeRedactionCheck(
      { tool: 'check-redaction', documentId: op.documentId, mode: 'remove', leaks: found, dpi: 200, outputFileName: op.outputFileName },
      only(op.documentId, source.slice(0)),
      (pct, stage) => { onProgress(30 + Math.round(pct * 0.4), stage); },
    );
    buffer = cleaned.artifacts[0]?.buffer ?? source;
    check = cleaned.check;
  }
  const artifacts = await executeShareSafePreset(op, only(op.documentId, buffer), (pct, stage) => { onProgress(70 + Math.round(pct * 0.3), stage); });

  // Comments, details and older versions leave in the last step, so only the rest is worth a mention.
  const stays = (l: RedactionLeak): boolean => l.kind === 'invisible-text' || (l.kind === 'attachments' && op.stripAttachments === false);
  return { artifacts, check: { ...check, report: { ...check.report, leaks: check.report.leaks.filter(stays) } } };
}
