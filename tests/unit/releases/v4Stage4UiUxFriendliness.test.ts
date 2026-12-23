import { describe, expect, it } from 'vitest';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';
import { formatSelectedIndicesToRange } from '@core/utils/pageSelectionFormatter';
import {
  CONFIRM_BEFORE_RUN_TOOLS,
  getFailureRecoveryActions,
  HONEST_TOOL_LIMITS,
} from '@core/utils/toolLimitsAndRecovery';

describe('v4.0 Stage 4 UI, UX & User-Friendliness Suite', () => {
  it('Friendliness 7: formats tapped 0-based page thumbnails into clean 1-based Split ranges', () => {
    expect(formatSelectedIndicesToRange(new Set([0, 1, 2, 4, 6, 7]))).toBe('1-3, 5, 7-8');
    expect(formatSelectedIndicesToRange(new Set([3]))).toBe('4');
    expect(formatSelectedIndicesToRange(new Set())).toBe('');
  });

  it('UX 3 & Friendliness 5: suggests smart recovery next steps when Repair or text tools fail', () => {
    const repairSteps = getFailureRecoveryActions('repair-pdf', 'Corrupted xref stream');
    expect(repairSteps.some((s) => s.targetTool === 'pdf-to-images')).toBe(true);

    const scanSteps = getFailureRecoveryActions('redact-by-search', 'No matching text found');
    expect(scanSteps.some((s) => s.targetTool === 'offline-ocr')).toBe(true);
  });

  it('Friendliness 4 & 6: defines confirmation-gated irreversible tools and honest tool limit notes', () => {
    expect(CONFIRM_BEFORE_RUN_TOOLS.has('true-redaction')).toBe(true);
    expect(CONFIRM_BEFORE_RUN_TOOLS.has('anonymous-marking')).toBe(true);
    // Since 5.10 both tools delete the old text; for secrets they still point to redaction, which checks its work.
    expect(HONEST_TOOL_LIMITS['fix-typo']?.en).toContain('redaction tool');
    expect(HONEST_TOOL_LIMITS['strip-header-footer']?.en).toContain('redaction tool');
  });

  it('UX 6: builds a privacy-safe report URL that never leaks filenames', () => {
    const url = buildPrivateProblemReportUrl({
      appVersion: '3.0.0',
      toolId: 'repair-pdf',
      locale: 'en',
      errorSummary: 'Failed on my_private_scan.pdf',
    });
    expect(url).not.toContain('my_private_scan.pdf');
    expect(url).toContain('repair-pdf');
  });
});
