import { describe, expect, it } from 'vitest';
import { generateSampleForTool } from '@core/utils/samplePdfGenerator';
import {
  describePageRangeSentence,
  dryRunPipelineSteps,
  getDestructiveCostPreview,
  matchEverydayQuestions,
} from '@core/utils/uxIntelligence';

describe('v5.0 Stage 2 UI, UX & Ease of Use Suite (Items 32–51)', () => {
  it('UX 39: previews destructive capability losses for Flatten, Grayscale, and Redaction', () => {
    const flat = getDestructiveCostPreview('flatten');
    expect(flat?.losesForms).toBe(true);
    expect(flat?.losesSearch).toBe(false);

    const gray = getDestructiveCostPreview('grayscale-pdf');
    expect(gray?.losesSearch).toBe(true);
    expect(gray?.losesLinks).toBe(true);

    expect(getDestructiveCostPreview('merge')).toBeNull();
  });

  it('UX 42: dry-runs a pipeline, flagging duplicate steps, stacked compress targets, and bad ordering', () => {
    const report = dryRunPipelineSteps(['normalize-a4', 'auto-crop', 'compress-target-5mb', 'compress-target-2mb']);
    expect(report.blockingErrors).toHaveLength(0);
    expect(report.warnings.length).toBeGreaterThanOrEqual(2);
    expect(report.items.some((it) => it.irreversible)).toBe(true);
  });

  it('Ease 44: maps everyday English & Gulf Arabic questions to the right tool', () => {
    const enMatch = matchEverydayQuestions('My file is too big for WhatsApp');
    expect(enMatch[0]?.toolId).toBe('compress-target-size');

    const arMatch = matchEverydayQuestions('الملف كبير ما ينرفع على البوابة');
    expect(arMatch[0]?.toolId).toBe('compress-target-size');

    const idMatch = matchEverydayQuestions('أبي أدمج وجهي البطاقة');
    expect(idMatch[0]?.toolId).toBe('id-card-merge');
  });

  it('Ease 47: formats a page-range sentence with output filenames in Western and Arabic-Indic digits', () => {
    const enInfo = describePageRangeSentence('1-3, 5', 10, 'thesis.pdf', 'western');
    expect(enInfo.valid).toBe(true);
    expect(enInfo.outputCount).toBe(2);
    expect(enInfo.highlightedPages).toEqual([1, 2, 3, 5]);
    expect(enInfo.previewFileNames[0]).toBe('thesis_part1_p1-3.pdf');

    const arInfo = describePageRangeSentence('1-3, 5', 10, 'thesis.pdf', 'arabic-indic');
    expect(arInfo.sentenceAr).toContain('٢');
    expect(arInfo.sentenceAr).toContain('٥');
  });

  it('Ease 46: generates tool-matched samples (filled form for Flatten, 2 drafts for Visual Diff)', async () => {
    const flatSample = await generateSampleForTool('flatten');
    expect(flatSample.files).toHaveLength(1);
    expect(flatSample.files[0]?.name).toBe('sample-filled-form.pdf');

    const diffSample = await generateSampleForTool('visual-diff');
    expect(diffSample.files).toHaveLength(2);
    expect(diffSample.files[0]?.name).toBe('draft-a-original.pdf');
    expect(diffSample.files[1]?.name).toBe('draft-b-revised.pdf');
  });
});
