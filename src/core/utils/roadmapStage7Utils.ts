import type { OutputArtifact } from '../types';
import { getLocalIsoDate } from './securityUtils';

/* ============================================================================
 * Roadmap #57 (Apple): iPad Multi-Window Isolated Focus & Undo Scope
 * ============================================================================ */

export interface WindowWorkspaceScope {
  readonly windowId: string;
  readonly undoDepth: number;
  readonly focusedPageIndex0: number | null;
}

export function createWindowWorkspaceScope(windowId: string): WindowWorkspaceScope {
  return {
    windowId: windowId.trim() || `win-${String(Date.now())}`,
    undoDepth: 0,
    focusedPageIndex0: null,
  };
}

/* ============================================================================
 * Roadmap #61 (Google Play): Android Shared Batch Order & Expired Content URI Check
 * ============================================================================ */

export interface AndroidSharedUriItem {
  readonly uri: string;
  readonly displayName: string;
  readonly orderIndex0: number;
  readonly permissionValid: boolean;
}

export interface AndroidSharedBatchValidation {
  readonly orderedValidItems: readonly AndroidSharedUriItem[];
  readonly expiredUris: readonly AndroidSharedUriItem[];
  readonly requiresFreshAccessPrompt: boolean;
}

export function validateAndroidSharedBatchUris(
  items: readonly AndroidSharedUriItem[],
): AndroidSharedBatchValidation {
  const sorted = [...items].sort((a, b) => a.orderIndex0 - b.orderIndex0);
  const orderedValidItems = sorted.filter((i) => i.permissionValid);
  const expiredUris = sorted.filter((i) => !i.permissionValid);
  return {
    orderedValidItems,
    expiredUris,
    requiresFreshAccessPrompt: expiredUris.length > 0,
  };
}

/* ============================================================================
 * Roadmap #62 (Google Play): Process-Death Recovery Without Duplicate Downloads
 * ============================================================================ */

export interface ProcessDeathCheckpoint {
  readonly jobId: string;
  readonly tool: string;
  readonly alreadySavedToDisk: boolean;
  readonly permissionsValid: boolean;
}

export interface ProcessDeathRecoveryDecision {
  readonly action: 'resume-export' | 'request-permission' | 'skip-already-saved';
  readonly reasonEn: string;
  readonly reasonAr: string;
}

export function evaluateProcessDeathRecovery(
  checkpoint: ProcessDeathCheckpoint,
): ProcessDeathRecoveryDecision {
  if (checkpoint.alreadySavedToDisk) {
    return {
      action: 'skip-already-saved',
      reasonEn: 'Export already completed before interruption — skipped to prevent duplicate downloads.',
      reasonAr: 'اكتمل التصدير قبل التوقف — تم التخطي لمنع تكرار التنزيل.',
    };
  }
  if (!checkpoint.permissionsValid) {
    return {
      action: 'request-permission',
      reasonEn: 'Source document access expired after process restart — request fresh file access before resuming.',
      reasonAr: 'انتهت صلاحية الوصول للملف بعد إعادة التشغيل — أعد اختيار الملف للمتابعة.',
    };
  }
  return {
    action: 'resume-export',
    reasonEn: 'Valid checkpoint and file permissions — safe to resume interrupted export.',
    reasonAr: 'نقطة الاستئناف والصلاحيات صالحة — يمكن استئناف التصدير بأمان.',
  };
}

/* ============================================================================
 * Roadmap #63 (Google Play): Foldable Posture Layout (Keep Hinge Clear)
 * ============================================================================ */

export interface FoldablePostureLayout {
  readonly mode: 'single-pane' | 'dual-pane-side-by-side';
  readonly hingeGapPx: number;
  readonly previewPaneWidthPct: number;
  readonly controlsPaneWidthPct: number;
}

export function computeFoldablePostureLayout(
  viewportWidthPx: number,
  isUnfolded: boolean,
  hingeWidthPx = 24,
): FoldablePostureLayout {
  if (!isUnfolded || viewportWidthPx < 680) {
    return { mode: 'single-pane', hingeGapPx: 0, previewPaneWidthPct: 100, controlsPaneWidthPct: 100 };
  }
  const safeHinge = Math.max(16, Math.min(64, Math.round(hingeWidthPx)));
  return {
    mode: 'dual-pane-side-by-side',
    hingeGapPx: safeHinge,
    previewPaneWidthPct: 50,
    controlsPaneWidthPct: 50,
  };
}

/* ============================================================================
 * Roadmap #66 (Visual): Proportional Thumbnail Dimensions at One Shared Height
 * ============================================================================ */

export interface ProportionalThumbSize {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly paperProfile: 'portrait' | 'landscape' | 'receipt';
}

export function computeProportionalThumbDimensions(
  pageWidthPt: number,
  pageHeightPt: number,
  fixedHeightPx = 156,
): ProportionalThumbSize {
  const w = Math.max(1, pageWidthPt);
  const h = Math.max(1, pageHeightPt);
  const ratio = w / h;
  const clampedW = Math.round(Math.max(54, Math.min(230, fixedHeightPx * ratio)));
  const paperProfile: 'portrait' | 'landscape' | 'receipt' =
    ratio > 1.12 ? 'landscape' : ratio < 0.52 ? 'receipt' : 'portrait';
  return {
    widthPx: clampedW,
    heightPx: fixedHeightPx,
    paperProfile,
  };
}

/* ============================================================================
 * Roadmap #73 (Visual): Visible Revision Bars Beside Edited Thumbnails
 * ============================================================================ */

export interface ThumbnailRevisionState {
  readonly editedPageIndices0: readonly number[];
  readonly baselineAcceptedAtIso: string | null;
}

export function markThumbnailPageEdited(
  state: ThumbnailRevisionState,
  pageIndex0: number,
): ThumbnailRevisionState {
  if (state.editedPageIndices0.includes(pageIndex0)) return state;
  return {
    ...state,
    editedPageIndices0: [...state.editedPageIndices0, pageIndex0].sort((a, b) => a - b),
  };
}

export function acceptRevisionBaseline(): ThumbnailRevisionState {
  return {
    editedPageIndices0: [],
    baselineAcceptedAtIso: new Date().toISOString(),
  };
}

/* ============================================================================
 * Roadmap #74 (Visual): Proof Strip (Original, Edited & Diff at Identical Scale)
 * ============================================================================ */

export interface ProofStripPanelSpec {
  readonly role: 'original' | 'edited' | 'difference';
  readonly labelEn: string;
  readonly labelAr: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly scaleRatio: number;
}

export function buildProofStripPanels(
  widthMm: number,
  heightMm: number,
  scaleRatio = 1,
): readonly ProofStripPanelSpec[] {
  const w = Number(Math.max(1, widthMm).toFixed(1));
  const h = Number(Math.max(1, heightMm).toFixed(1));
  const s = Number(Math.max(0.1, scaleRatio).toFixed(2));
  return [
    { role: 'original', labelEn: 'Original', labelAr: 'الأصلي', widthMm: w, heightMm: h, scaleRatio: s },
    { role: 'edited', labelEn: 'Edited', labelAr: 'المعدّل', widthMm: w, heightMm: h, scaleRatio: s },
    { role: 'difference', labelEn: 'Difference', labelAr: 'الفروق', widthMm: w, heightMm: h, scaleRatio: s },
  ];
}

/* ============================================================================
 * Roadmap #75 (Visual): Distinguish Intentional Blank Sheets vs No-Text Pages
 * ============================================================================ */

export type SheetVisualBlankKind = 'normal-text' | 'intentional-blank' | 'no-detected-text';

export function classifySheetBlankKind(input: {
  readonly isIntentionalBlank?: boolean;
  readonly hasDetectedText: boolean;
}): {
  readonly kind: SheetVisualBlankKind;
  readonly borderStyle: 'solid' | 'dashed';
  readonly badgeEn: string;
  readonly badgeAr: string;
} {
  if (input.isIntentionalBlank === true) {
    return {
      kind: 'intentional-blank',
      borderStyle: 'dashed',
      badgeEn: 'Intentional blank',
      badgeAr: 'ورقة فارغة مقصودة',
    };
  }
  if (!input.hasDetectedText) {
    return {
      kind: 'no-detected-text',
      borderStyle: 'solid',
      badgeEn: 'No detected text',
      badgeAr: 'بدون نص مكتشف',
    };
  }
  return {
    kind: 'normal-text',
    borderStyle: 'solid',
    badgeEn: 'Text page',
    badgeAr: 'صفحة نصية',
  };
}

/* ============================================================================
 * Roadmap #76 (Visual): Separate Warning Layers (One Active Overlay + Hidden Count)
 * ============================================================================ */

export type InspectionOverlayLayerId = 'bleed' | 'low-res' | 'ink-tac' | 'overprint' | 'margins';

export interface InspectionOverlaySummary {
  readonly activeLayer: InspectionOverlayLayerId;
  readonly activeCount: number;
  readonly hiddenLayers: readonly { readonly layer: InspectionOverlayLayerId; readonly warningCount: number }[];
  readonly totalHiddenWarnings: number;
}

export function resolveActiveInspectionLayer(
  activeLayer: InspectionOverlayLayerId,
  warningsByLayer: Readonly<Partial<Record<InspectionOverlayLayerId, number>>>,
): InspectionOverlaySummary {
  const allLayers: readonly InspectionOverlayLayerId[] = ['bleed', 'low-res', 'ink-tac', 'overprint', 'margins'];
  const activeCount = warningsByLayer[activeLayer] ?? 0;
  const hiddenLayers = allLayers
    .filter((l) => l !== activeLayer && (warningsByLayer[l] ?? 0) > 0)
    .map((l) => ({ layer: l, warningCount: warningsByLayer[l] ?? 0 }));
  const totalHiddenWarnings = hiddenLayers.reduce((s, x) => s + x.warningCount, 0);
  return { activeLayer, activeCount, hiddenLayers, totalHiddenWarnings };
}

/* ============================================================================
 * Roadmap #78 (Visual): Group Export Variants (Archive / Portal / Preview)
 * ============================================================================ */

export type ExportVariantRole = 'archive' | 'portal' | 'preview' | 'data';

export interface GroupedExportVariantItem {
  readonly artifactIndex: number;
  readonly artifact: OutputArtifact;
  readonly role: ExportVariantRole;
  readonly roleLabelEn: string;
  readonly roleLabelAr: string;
}

export function classifyExportVariantRole(fileName: string, mimeType: string): {
  readonly role: ExportVariantRole;
  readonly roleLabelEn: string;
  readonly roleLabelAr: string;
} {
  const low = fileName.toLowerCase();
  if (low.includes('archive') || low.includes('-hq') || low.includes('press')) {
    return { role: 'archive', roleLabelEn: 'Archive / HQ', roleLabelAr: 'نسخة أرشيف عالية الدقة' };
  }
  if (low.includes('under-') || low.includes('portal') || low.includes('compressed') || low.includes('client')) {
    return { role: 'portal', roleLabelEn: 'Portal / Send', roleLabelAr: 'نسخة إرسال / بوابة' };
  }
  if (mimeType === 'text/csv' || mimeType === 'text/markdown' || mimeType === 'application/json') {
    return { role: 'data', roleLabelEn: 'Report / Data', roleLabelAr: 'تقرير / بيانات' };
  }
  return { role: 'preview', roleLabelEn: 'Output / Preview', roleLabelAr: 'النسخة الناتجة' };
}

export function groupExportArtifactsByDocument(
  artifacts: readonly OutputArtifact[],
): readonly GroupedExportVariantItem[] {
  return artifacts.map((artifact, artifactIndex) => {
    const cls = classifyExportVariantRole(artifact.fileName, artifact.mimeType);
    return {
      artifactIndex,
      artifact,
      role: cls.role,
      roleLabelEn: cls.roleLabelEn,
      roleLabelAr: cls.roleLabelAr,
    };
  });
}

/* ============================================================================
 * Roadmap #79 (Visual): Printable Task Receipt (Private Filenames Omitted by Default)
 * ============================================================================ */

export interface PrintableTaskReceiptInput {
  readonly toolName: string;
  readonly inputFileCount: number;
  readonly outputCount: number;
  readonly durationMs: number;
  readonly outstandingChecks: readonly string[];
  readonly includePrivateFilenames?: boolean;
  readonly privateFileNames?: readonly string[];
}

export function buildPrintableTaskReceipt(input: PrintableTaskReceiptInput): string {
  const lines: string[] = [
    `# PDF Station — Local Task Receipt (${getLocalIsoDate()})`,
    `- Tool: **${input.toolName}**`,
    `- Inputs processed: **${String(input.inputFileCount)} file(s)**`,
    `- Outputs produced: **${String(input.outputCount)} artifact(s)**`,
    `- Processing time: **${String(input.durationMs)} ms** (100% on-device)`,
  ];

  if (input.includePrivateFilenames === true && input.privateFileNames !== undefined && input.privateFileNames.length > 0) {
    lines.push(`- Filenames (user opted in): ${input.privateFileNames.join(', ')}`);
  } else {
    lines.push('- Private filenames: **Omitted by default for privacy**');
  }

  lines.push('');
  lines.push('## Outstanding Checks');
  if (input.outstandingChecks.length === 0) {
    lines.push('- None — all automated checks passed.');
  } else {
    for (const chk of input.outstandingChecks) lines.push(`- [ ] ${chk}`);
  }

  return lines.join('\n');
}
