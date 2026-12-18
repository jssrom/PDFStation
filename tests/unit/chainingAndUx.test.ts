import { describe, expect, it } from 'vitest';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';

describe('Stage 4 Tool Chaining, Clean Output Naming & Localized Errors', () => {
  it('UX 9: builds clean non-stacking output names across chained tools', () => {
    const step1 = buildCleanOutputName('report.pdf', 'compressed');
    expect(step1).toBe('report-compressed.pdf');
    const step2 = buildCleanOutputName(step1, 'watermarked');
    expect(step2).toBe('report-watermarked.pdf');
    const step3 = buildCleanOutputName('compressed-watermarked-signed-thesis.pdf', 'signed');
    expect(step3).toBe('thesis-signed.pdf');
  });

  it('UX 4: maps engine error codes to actionable Arabic and English messages', () => {
    const arRange = localizeToolboxError({ code: 'INVALID_PAGE_RANGE', message: 'Page 9 out of bounds' }, 'ar');
    expect(arRange).toContain('نطاق الصفحات');
    expect(arRange).toContain('1-3');

    const enEnc = localizeToolboxError({ code: 'ENCRYPTED_PDF_REQUIRES_PASSWORD', message: 'Encrypted' }, 'en');
    expect(enEnc).toContain('Unlock PDF');
  });
});
