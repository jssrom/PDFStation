import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditScannedBatchHealth,
  buildExplainedPageLabels,
  classifySettingOverrideSource,
  compareReopenedExportCopy,
  computeFilteredSelectionSummary,
  createExperimentBranch,
  filterInstalledOfflineVoices,
  maskFilenameForPresentationMode,
  parseSettingsOnlyJobTicket,
  parseSpokenPageRangePhrase,
  predictLostCapabilitiesBeforeRasterizing,
  previewPairedDimensions,
  proposeWorkflowFromConstraint,
  remapKeyboardLayoutQuery,
  resolvePhysicalPageByPrintedLabel,
  serializeSettingsOnlyJobTicket,
  tagNumericProvenance,
  togglePerPageCropRestore,
  verifyJobTicketAgainstLoadedDocs,
} from '@core/utils/workspacePowerUserUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('Clip + Draft Stage 6 Roadmap Suite — UI, UX & Ease of Use (#32–#56)', () => {
  it('#32–#36 UI Specialists: filtered selection summary, override sources, paired ratio lock, provenance tags & aspect-ratio reservation', () => {
    const sel = computeFilteredSelectionSummary(10, [0, 1, 2, 3], new Set([1, 2, 7]));
    expect(sel.selectedVisible).toBe(2);
    expect(sel.hiddenSelected).toBe(1);
    expect(sel.labelEn).toContain('2 selected of 4 shown');

    expect(classifySettingOverrideSource(1, 1).source).toBe('inherited');
    expect(classifySettingOverrideSource(3, 1, 3).source).toBe('suggested');
    expect(classifySettingOverrideSource(5, 1, 3).source).toBe('manual');

    const locked = previewPairedDimensions(210, 297, 'width', 105, true);
    expect(locked.height).toBe(148.5);
    expect(locked.dependentChanged).toBe('height');
    const unlocked = previewPairedDimensions(210, 297, 'width', 105, false);
    expect(unlocked.height).toBe(297);

    const metric = tagNumericProvenance('Measured', '1.42 MB', 'Actual bytes', 'حجم فعلي');
    expect(metric.kind).toBe('Measured');
    expect(metric.labelAr).toBe('مقاس فعلياً');

    const gridSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/VirtualizedThumbnailGrid.tsx'), 'utf8');
    expect(gridSrc).toContain("aspectRatio: '210 / 297'");
  });

  it('#37–#41 UX Specialists: constraint workflow, raster loss predictor, in-memory branch, recipient view & settings-only job ticket', () => {
    const plan = proposeWorkflowFromConstraint('file-size-limit', 2);
    expect(plan.steps[0]?.tool).toBe('compress-target-size');
    expect(plan.verifyAgainstLimit(1_800_000, true, true).passed).toBe(true);
    expect(plan.verifyAgainstLimit(2_500_000, true, true).passed).toBe(false);

    const loss = predictLostCapabilitiesBeforeRasterizing('grayscale-pdf', {
      pageCount: 5,
      estimatedHasTextLayer: true,
      hasFormFields: true,
    });
    expect(loss?.willRasterize).toBe(true);
    expect(loss?.searchablePagesAffected).toBe(5);
    expect(loss?.fillableFieldsAffected).toBe(1);
    expect(predictLostCapabilitiesBeforeRasterizing('merge', { pageCount: 5, hasFormFields: false })).toBeNull();

    const branch = createExperimentBranch('Test A', 'compress', 'web preset', 0);
    expect(branch.label).toBe('Test A');

    const viewerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/QuickViewerModal.tsx'), 'utf8');
    expect(viewerSrc).toContain('phone-recipient-frame');
    expect(viewerSrc).toContain('reading-ruler-band');

    const json = serializeSettingsOnlyJobTicket('split', [4, 6], { splitInterval: 2 });
    const parsed = parseSettingsOnlyJobTicket(json);
    expect(parsed).not.toBeNull();
    if (parsed !== null) {
      expect(verifyJobTicketAgainstLoadedDocs(parsed, [4, 6]).matches).toBe(true);
      expect(verifyJobTicketAgainstLoadedDocs(parsed, [4, 8]).matches).toBe(false);
    }
  });

  it('#42–#49 Ease of Use: spoken Arabic ranges, Roman page labels, keyboard layout mismatch, dwell protection, offline voices & motion controls', () => {
    const first3 = parseSpokenPageRangePhrase('أول ثلاث صفحات', 10);
    expect(first3?.rangeExpression).toBe('1-3');
    expect(first3?.isDestructiveRemoval).toBe(false);

    const removeLast2 = parseSpokenPageRangePhrase('احذف آخر صفحتين', 10);
    expect(removeLast2?.rangeExpression).toBe('9-10');
    expect(removeLast2?.isDestructiveRemoval).toBe(true);

    const labels = buildExplainedPageLabels(8, 3);
    expect(labels[0]?.printedLabel).toBe('i');
    expect(labels[2]?.printedLabel).toBe('iii');
    expect(labels[3]?.printedLabel).toBe('1');
    expect(resolvePhysicalPageByPrintedLabel(labels, '1')).toBe(4);

    // Typing "دمج" on an English keyboard produces "]l["
    const remapped = remapKeyboardLayoutQuery(']l[');
    expect(remapped.direction).toBe('en-to-ar');
    expect(remapped.remapped).toBe('دمج');

    const offlineAr = filterInstalledOfflineVoices(
      [
        { name: 'Cloud Voice', lang: 'ar-SA', localService: false },
        { name: 'Local Arabic', lang: 'ar-SA', localService: true },
      ],
      'ar',
    );
    expect(offlineAr.available).toBe(true);
    expect(offlineAr.voices).toHaveLength(1);

    const noLocalEn = filterInstalledOfflineVoices([{ name: 'Cloud EN', lang: 'en-US', localService: false }], 'en');
    expect(noLocalEn.available).toBe(false);

    const numSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/NumericUnitField.tsx'), 'utf8');
    expect(numSrc).toContain('dwellProtectionMs');
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('stopProgressMotion');
  });

  it('#50–#56 Ease of Use: bad scan/missing reverse audit, per-page crop restore, presentation mode, reopen verification & guided help clips', () => {
    const scanRep = auditScannedBatchHealth(
      [
        { pageNumber1: 1, inkCoveragePercent: 14 },
        { pageNumber1: 2, inkCoveragePercent: 0.2 },
        { pageNumber1: 3, inkCoveragePercent: 18 },
      ],
      true,
    );
    expect(scanRep.almostEmptyPages1).toEqual([2]);
    expect(scanRep.possibleMissingReverse).toBe(true);

    expect(togglePerPageCropRestore([], 3)).toEqual([3]);
    expect(togglePerPageCropRestore([1, 3], 3)).toEqual([1]);

    expect(maskFilenameForPresentationMode('salary-secret.pdf', 0, true, false)).toBe('Document #1');
    expect(maskFilenameForPresentationMode('salary-secret.pdf', 0, true, true)).toBe('مستند #1');
    expect(maskFilenameForPresentationMode('salary-secret.pdf', 0, false, false)).toBe('salary-secret.pdf');

    const okVerify = compareReopenedExportCopy(45000, 45000, 4, 4);
    expect(okVerify.verifiedSafeToCleanOriginals).toBe(true);
    const badVerify = compareReopenedExportCopy(45000, 12000, 4, 2);
    expect(badVerify.verifiedSafeToCleanOriginals).toBe(false);

    const clipSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/GuidedHelpClip.tsx'), 'utf8');
    expect(clipSrc).toContain("'omr-bubble-reader'");
    expect(clipSrc).toContain('split:');
    expect(clipSrc).toContain("'true-redaction':");
  });
});
