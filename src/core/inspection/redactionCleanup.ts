import { PDFDocument } from 'pdf-lib';
import { redactDocument } from '../engines/campus/redactDocument';
import { PdfToolboxDomainError } from '../errors';
import type { DocumentId, OutputArtifact } from '../types';
import type { RedactionBox } from '../types.campus';
import type { RedactionCheckOperation, RedactionCheckReport, RedactionCheckResult, RedactionLeak, RedactionLeakKind } from '../types.redaction';
import { checkRedaction, positionsToRemove } from './redactionCheck';

type Progress = (percent: number, stage: string) => void;

/** These leave with the old file whatever is ticked: the new copy is written without them. */
export const ALWAYS_REMOVED: ReadonlySet<RedactionLeakKind> = new Set(['older-version', 'attachments', 'file-details']);

/** Letters are deleted where they stand. Only what cannot be done that way turns its page into a picture. */
export function planRemoval(leaks: readonly RedactionLeak[]): {
  readonly picturePages: ReadonlySet<number>;
  readonly boxes: readonly RedactionBox[];
  readonly textBoxes: readonly RedactionBox[];
} {
  const picturePages = new Set<number>();
  const boxes: RedactionBox[] = [];
  const textBoxes: RedactionBox[] = [];
  for (const leak of leaks) {
    const { pageIndex } = leak;
    if (pageIndex === null) continue;
    if (leak.asPicture) picturePages.add(pageIndex);
    // A cover that lets nothing through stays as it is; anything else gets a black box.
    if (leak.needsBlackBox) boxes.push(...(leak.places.length > 0 || leak.box === null ? leak.places : [leak.box]));
    else textBoxes.push(...leak.places);
  }
  return { picturePages, boxes, textBoxes };
}

/** What should be gone from the new copy but is still there. */
export function leftAfterRemoval(removed: readonly RedactionLeak[], after: RedactionCheckReport): readonly RedactionLeak[] {
  const pages = new Set(removed.map((l) => l.pageIndex).filter((p) => p !== null));
  const kinds = new Set(removed.map((l) => l.kind));
  return after.leaks.filter((l) => (l.pageIndex !== null ? pages.has(l.pageIndex) : kinds.has(l.kind) || ALWAYS_REMOVED.has(l.kind)));
}

export async function executeRedactionCheck(
  op: RedactionCheckOperation,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: Progress,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly check: RedactionCheckResult }> {
  const source = sourceBuffers[op.documentId];
  if (source === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  if (op.mode === 'check') {
    const report = await checkRedaction(source, onProgress);
    onProgress(100, 'done');
    return { artifacts: [], check: { mode: 'check', report, removedCount: 0, picturePages: [], textPages: [], stillVisibleOnPages: [] } };
  }

  if (op.leaks.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Nothing was chosen to remove.');
  const { picturePages, boxes, textBoxes } = planRemoval(op.leaks);
  const kinds = new Set(op.leaks.map((l) => l.kind));
  const annotationsToRemove = positionsToRemove(await PDFDocument.load(source.slice(0), { updateMetadata: false }), {
    comments: kinds.has('comments'),
    hiddenFields: kinds.has('hidden-field'),
    marks: kinds.has('unapplied-mark'),
  });
  const outcome = await redactDocument(
    {
      source: new Uint8Array(source.slice(0)), outputFileName: op.outputFileName, dpi: op.dpi,
      boxes, textBoxes, picturePages, annotationsToRemove, keepText: true, keepBookmarks: true,
    },
    (pct, stage) => { onProgress(Math.round(pct * 0.6), stage); },
  );

  // The new copy is checked the same way, so the answer does not rest on the removal alone.
  const report = await checkRedaction(outcome.artifact.buffer.slice(0), (pct) => { onProgress(60 + Math.round(pct * 0.4), 'verifying-redaction'); });
  const left = leftAfterRemoval(op.leaks, report)[0];
  if (left !== undefined || report.unreadablePages.length > 0) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Redaction verification failed: ${left?.kind ?? 'unreadable page'} still present on page ${String((left?.pageIndex ?? report.unreadablePages[0] ?? 0) + 1)}. Output aborted for safety.`,
    );
  }
  onProgress(100, 'done');
  return {
    artifacts: [outcome.artifact],
    check: {
      mode: 'remove',
      report,
      removedCount: op.leaks.length,
      picturePages: outcome.picturePages.map((p) => p + 1),
      textPages: outcome.textPages.map((p) => p + 1),
      stillVisibleOnPages: [...new Set(op.leaks.flatMap((l) => l.alsoVisibleOnPages))].sort((a, b) => a - b),
    },
  };
}
