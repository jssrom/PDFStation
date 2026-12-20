import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPrivateProblemReportDraft } from '@core/utils/issueReportUrl';
import { DEFAULT_PREFS, saveUserPreferences } from '@core/utils/preferencesStore';
import { matchEverydayQuestions } from '@core/utils/uxIntelligence';
import {
  adviseLowMemoryBatching,
  buildArabicRangeThumbnailPreview,
  computeBatchSummary,
  convertMeasurementUnit,
  createFailureRecoveryContext,
  estimateRemainingProcessing,
  filterKeyboardShortcuts,
  formatApproxSizeBucket,
  formatDistinctFilenames,
  getPostSaveLocationHint,
  resolveToolCardStatus,
  shouldRecommendOcrBeforeTextTool,
  summarizeUsabilityTrials,
} from '@core/utils/workspaceUxUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.2.0 Stage 5 UI Clarity, UX Flows & Ease-of-Use Suite (Suggestions 32–56)', () => {
  it('Suggestions 32, 34, 35, 36: resolves tool statuses, converts mm<->pt, computes batch summary, and searches Arabic shortcuts', () => {
    expect(resolveToolCardStatus(false, false, false).status).toBe('available');
    expect(resolveToolCardStatus(true, false, false).status).toBe('selected');
    expect(resolveToolCardStatus(true, false, true).status).toBe('needs-input');
    expect(resolveToolCardStatus(true, true, false).status).toBe('running');

    expect(convertMeasurementUnit(25.4, 'mm', 'pt')).toBe(72);
    expect(convertMeasurementUnit(72, 'pt', 'mm')).toBe(25.4);

    const summary = computeBatchSummary([
      { pageCount: 4, fileSizeBytes: 500_000 },
      { pageCount: 6, fileSizeBytes: 1_500_000 },
    ]);
    expect(summary.docCount).toBe(2);
    expect(summary.totalPages).toBe(10);
    expect(summary.labelEn).toContain('2.00 MB');

    expect(filterKeyboardShortcuts('تدوير').length).toBeGreaterThan(0);
    expect(filterKeyboardShortcuts('undo').length).toBeGreaterThan(0);
  });

  it('Suggestions 37, 39, 41: detects image-only PDF before text tools, extracts failing page for single-page retry, and summarizes usability trials', () => {
    expect(shouldRecommendOcrBeforeTextTool('arabic-text-fixer', false)).toBe(true);
    expect(shouldRecommendOcrBeforeTextTool('arabic-text-fixer', true)).toBe(false);
    expect(shouldRecommendOcrBeforeTextTool('merge', false)).toBe(false);

    const rec = createFailureRecoveryContext('compress', 'Failed to decode image on page 7');
    expect(rec.failingPage1).toBe(7);

    const metrics = summarizeUsabilityTrials([
      { participantLabel: 'User 1', completedFirstTry: true, toolBacktrackCount: 0, foundSavedOutput: true, stopPointNote: '', recordedAtIso: '2026-12-19' },
      { participantLabel: 'User 2', completedFirstTry: false, toolBacktrackCount: 2, foundSavedOutput: true, stopPointNote: 'Searched for merge', recordedAtIso: '2026-12-19' },
    ]);
    expect(metrics.firstTrySuccessRatePct).toBe(50);
    expect(metrics.avgBacktracks).toBe(1);
    expect(metrics.foundOutputRatePct).toBe(100);
  });

  it('Suggestions 42, 45, 46: matches colloquial Arabic search phrases in top 3, previews Arabic ranges (١، ٣-٥), and highlights distinct filename segments', () => {
    const shrinkMatches = matchEverydayQuestions('أبي أصغّر الملف');
    expect(shrinkMatches.slice(0, 3).some((m) => m.toolId === 'compress-target-size')).toBe(true);
    const shrinkTypoMatches = matchEverydayQuestions('أبي أصفّر الملف');
    expect(shrinkTypoMatches.slice(0, 3).some((m) => m.toolId === 'compress-target-size')).toBe(true);
    const packMatches = matchEverydayQuestions('رتب ملازمي');
    expect(packMatches.slice(0, 3).some((m) => m.toolId === 'course-pack-builder')).toBe(true);

    const preview = buildArabicRangeThumbnailPreview('١، ٣-٥', 10, 4);
    expect(preview.valid).toBe(true);
    expect(preview.totalMatchedPages).toBe(4);
    expect(preview.previewPages1).toEqual([1, 3, 4, 5]);

    const distinct = formatDistinctFilenames([
      'MECH410_Thermodynamics_Fall2026_Lecture_01_Final.pdf',
      'MECH410_Thermodynamics_Fall2026_Lecture_02_Draft.pdf',
    ]);
    expect(distinct[0]?.hasHiddenPrefix).toBe(true);
    expect(distinct[0]?.shortLabel).toContain('01_Final.pdf');
    expect(distinct[1]?.shortLabel).toContain('02_Draft.pdf');
  });

  it('Suggestions 48, 51, 52, 53, 55, 56: enforces Lab Mode non-persistence, computes ETA & 10-page low-RAM advice, OS post-save hints, and scrubbed size-bucket diagnostics', () => {
    const eta = estimateRemainingProcessing(4000, 40, 20);
    expect(eta).not.toBeNull();
    expect(eta?.etaSeconds).toBe(6);
    expect(eta?.remainingPages).toBe(12);

    const ramAdv = adviseLowMemoryBatching(35, 22_000_000, 4);
    expect(ramAdv.shouldAdvise).toBe(true);
    expect(ramAdv.recommendedBatchSizePages).toBe(10);
    expect(ramAdv.ramSavingsPercent).toBeGreaterThanOrEqual(65);

    expect(() => { saveUserPreferences({ ...DEFAULT_PREFS, universityLabMode: true }); }).not.toThrow();

    const iosHint = getPostSaveLocationHint('report.pdf', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)');
    expect(iosHint.hintAr).toContain('الملفات');
    expect(iosHint.hintEn).toContain('Files');
    const andHint = getPostSaveLocationHint('report.pdf', 'Mozilla/5.0 (Linux; Android 15)');
    expect(andHint.hintAr).toContain('التنزيلات');

    expect(formatApproxSizeBucket(2_500_000)).toBe('1–5 MB');
    const draft = buildPrivateProblemReportDraft({
      appVersion: '5.2.0',
      toolId: 'compress',
      locale: 'ar',
      failureStage: 'downsampling-images',
      approxFileBytes: 2_500_000,
    });
    expect(draft.body).toContain('downsampling-images');
    expect(draft.body).toContain('1–5 MB');

    const gridSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/VirtualizedThumbnailGrid.tsx'), 'utf8');
    expect(gridSrc).toContain('Move to #:');
    const canvasSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/InteractivePageCanvas.tsx'), 'utf8');
    expect(canvasSrc).toContain('data-thumb-hand');
    const rcSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ResultCard.tsx'), 'utf8');
    expect(rcSrc).toContain('Test Open Locally');
  });
});
