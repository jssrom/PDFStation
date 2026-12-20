import { describe, expect, it } from 'vitest';
import {
  getSourceDocBadge,
  mapWorkerStageToPhase,
  truncateFilenamePreserveExt,
} from '@core/utils/docIdentity';

describe('v5.0 Stage 1 Visual Design, Structure & Document Feedback Suite (Items 68–97)', () => {
  it('Visual 89: assigns deterministic A/B/C letters and distinct accessible colours to source documents', () => {
    const a = getSourceDocBadge(0);
    const b = getSourceDocBadge(1);
    const c = getSourceDocBadge(2);
    expect(a.letter).toBe('A');
    expect(b.letter).toBe('B');
    expect(c.letter).toBe('C');
    expect(new Set([a.colorHex, b.colorHex, c.colorHex]).size).toBe(3);
  });

  it('Visual 76: truncates long filenames while always preserving the .pdf extension', () => {
    const longName = '2026_Final_Submitted_Graduation_Thesis_Draft_v12_Updated.pdf';
    const truncated = truncateFilenamePreserveExt(longName, 26);
    expect(truncated.length).toBeLessThanOrEqual(26);
    expect(truncated.endsWith('.pdf')).toBe(true);
    expect(truncateFilenamePreserveExt('short.pdf', 26)).toBe('short.pdf');
  });

  it('Visual 96: maps worker stages cleanly to Reading, Processing, and Writing progress phases', () => {
    expect(mapWorkerStageToPhase('loading-sources', 10).phase).toBe('reading');
    expect(mapWorkerStageToPhase('compressing-images', 55).phase).toBe('processing');
    expect(mapWorkerStageToPhase('saving-output', 95).phase).toBe('writing');
  });
});
