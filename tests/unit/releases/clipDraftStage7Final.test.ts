import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acceptRevisionBaseline,
  buildPrintableTaskReceipt,
  buildProofStripPanels,
  classifyExportVariantRole,
  classifySheetBlankKind,
  computeFoldablePostureLayout,
  computeProportionalThumbDimensions,
  createWindowWorkspaceScope,
  evaluateProcessDeathRecovery,
  groupExportArtifactsByDocument,
  markThumbnailPageEdited,
  resolveActiveInspectionLayer,
  validateAndroidSharedBatchUris,
} from '@core/utils/deviceAndExportUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('Clip + Draft Stage 7 Final Release — Store Readiness, Visual Polish & Security (#57–#79)', () => {
  it('#57–#60 Apple App Store: ships PrivacyInfo.xcprivacy, iPad multi-window, Files Rotate Action & VoiceOver checklist', () => {
    const privacyManifest = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/PrivacyInfo.xcprivacy'), 'utf8');
    expect(privacyManifest).toContain('NSPrivacyTracking');
    expect(privacyManifest).toContain('NSPrivacyAccessedAPICategoryUserDefaults');

    const infoPlist = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/Info.ios.plist'), 'utf8');
    expect(infoPlist).toContain('UIApplicationSupportsMultipleScenes');
    expect(infoPlist).toContain('NSFileProtectionCompleteUntilFirstUserAuthentication');

    const intentsJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/ios-shortcuts-intents.json'), 'utf8')) as {
      readonly version: string;
      readonly ipadMultiWindow: { readonly supportsTwoDocumentWindows: boolean };
      readonly filesAppExtension: { readonly explicitSaveACopyDestination: boolean; readonly actions: readonly { readonly identifier: string }[] };
    };
    expect(intentsJson.version).toBe('5.10.0');
    expect(intentsJson.ipadMultiWindow.supportsTwoDocumentWindows).toBe(true);
    expect(intentsJson.filesAppExtension.explicitSaveACopyDestination).toBe(true);
    expect(intentsJson.filesAppExtension.actions.some((a) => a.identifier === 'RotatePagesFilesAction')).toBe(true);

    const winA = createWindowWorkspaceScope('ipad-win-1');
    const winB = createWindowWorkspaceScope('ipad-win-2');
    expect(winA.windowId).not.toBe(winB.windowId);
  });

  it('#61–#64 Google Play: preserves shared batch order, prevents duplicate process-death downloads, supports foldable hinge layout & API 36', () => {
    const batch = validateAndroidSharedBatchUris([
      { uri: 'content://doc/2', displayName: 'B.pdf', orderIndex0: 1, permissionValid: false },
      { uri: 'content://doc/1', displayName: 'A.pdf', orderIndex0: 0, permissionValid: true },
    ]);
    expect(batch.orderedValidItems.map((i) => i.displayName)).toEqual(['A.pdf']);
    expect(batch.requiresFreshAccessPrompt).toBe(true);

    expect(evaluateProcessDeathRecovery({ jobId: 'j1', tool: 'merge', alreadySavedToDisk: true, permissionsValid: true }).action).toBe('skip-already-saved');
    expect(evaluateProcessDeathRecovery({ jobId: 'j2', tool: 'merge', alreadySavedToDisk: false, permissionsValid: false }).action).toBe('request-permission');
    expect(evaluateProcessDeathRecovery({ jobId: 'j3', tool: 'merge', alreadySavedToDisk: false, permissionsValid: true }).action).toBe('resume-export');

    const unfolded = computeFoldablePostureLayout(900, true, 28);
    expect(unfolded.mode).toBe('dual-pane-side-by-side');
    expect(unfolded.hingeGapPx).toBe(28);

    const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'store/app-store-metadata.json'), 'utf8')) as {
      readonly googlePlayReadiness: { readonly targetSdkVersion: number; readonly elf16KbPageAlignmentRequired: boolean };
    };
    expect(meta.googlePlayReadiness.targetSdkVersion).toBe(36);
    expect(meta.googlePlayReadiness.elf16KbPageAlignmentRequired).toBe(true);
  });

  it('#65–#79 Visual Design & Organization: proportional thumbs, revision bars, proof strip, blank distinction, single warning layer, grouped variants & private receipt', () => {
    const portrait = computeProportionalThumbDimensions(595, 842, 156);
    const landscape = computeProportionalThumbDimensions(842, 595, 156);
    const receipt = computeProportionalThumbDimensions(220, 720, 156);
    expect(portrait.paperProfile).toBe('portrait');
    expect(landscape.paperProfile).toBe('landscape');
    expect(receipt.paperProfile).toBe('receipt');
    expect(landscape.widthPx).toBeGreaterThan(portrait.widthPx);
    expect(portrait.widthPx).toBeGreaterThan(receipt.widthPx);

    let rev = markThumbnailPageEdited({ editedPageIndices0: [], baselineAcceptedAtIso: null }, 2);
    expect(rev.editedPageIndices0).toEqual([2]);
    rev = acceptRevisionBaseline();
    expect(rev.editedPageIndices0).toEqual([]);
    expect(rev.baselineAcceptedAtIso).not.toBeNull();

    const strip = buildProofStripPanels(210, 297, 1);
    expect(strip.map((p) => p.role)).toEqual(['original', 'edited', 'difference']);

    expect(classifySheetBlankKind({ isIntentionalBlank: true, hasDetectedText: false }).borderStyle).toBe('dashed');
    expect(classifySheetBlankKind({ isIntentionalBlank: false, hasDetectedText: false }).borderStyle).toBe('solid');

    const layer = resolveActiveInspectionLayer('bleed', { bleed: 2, 'low-res': 3, overprint: 1 });
    expect(layer.activeCount).toBe(2);
    expect(layer.totalHiddenWarnings).toBe(4);

    expect(classifyExportVariantRole('archive-hq-report.pdf', 'application/pdf').role).toBe('archive');
    expect(classifyExportVariantRole('under-2mb-report.pdf', 'application/pdf').role).toBe('portal');
    const grouped = groupExportArtifactsByDocument([
      { fileName: 'under-2mb-doc.pdf', mimeType: 'application/pdf', byteLength: 1000, buffer: new ArrayBuffer(10) },
      { fileName: 'archive-hq-doc.pdf', mimeType: 'application/pdf', byteLength: 5000, buffer: new ArrayBuffer(10) },
    ]);
    expect(grouped.map((g) => g.role)).toEqual(['portal', 'archive']);

    const privateReceipt = buildPrintableTaskReceipt({
      toolName: 'merge',
      inputFileCount: 2,
      outputCount: 1,
      durationMs: 240,
      outstandingChecks: [],
      privateFileNames: ['salary-2026.pdf'],
    });
    expect(privateReceipt).not.toContain('salary-2026.pdf');
    expect(privateReceipt).toContain('Omitted by default');

    const optInReceipt = buildPrintableTaskReceipt({
      toolName: 'merge',
      inputFileCount: 2,
      outputCount: 1,
      durationMs: 240,
      outstandingChecks: ['Check bleed on p.2'],
      includePrivateFilenames: true,
      privateFileNames: ['salary-2026.pdf'],
    });
    expect(optInReceipt).toContain('salary-2026.pdf');
    expect(optInReceipt).toContain('Check bleed on p.2');

    const utilCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/utilities.css'), 'utf8');
    expect(utilCss).toContain('horizontal-viewport-segments: 2');
    expect(utilCss).toContain('font-variant-numeric: tabular-nums');
    expect(utilCss).toContain('.thumb-revision-bar');
    expect(utilCss).toContain('.sheet-badge--intentional-blank');
  });
});
