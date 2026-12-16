import { describe, expect, it } from 'vitest';
import { buildCompressionReport } from '@core/engines/wasm/compressionProfiles';

describe('buildCompressionReport (Transparency Guarantee)', () => {
  it('reports real savings when compressed file is at least 2% smaller', () => {
    const report = buildCompressionReport(1_000_000, 650_000, true);
    expect(report.reason).toBe('SAVED_SPACE');
    expect(report.savedBytes).toBe(350_000);
    expect(report.savedPercent).toBe(35);
    expect(report.keptOriginal).toBe(false);
  });

  it('keeps original when compressed file is larger than original', () => {
    const report = buildCompressionReport(500_000, 520_000, true);
    expect(report.reason).toBe('COMPRESSED_WAS_LARGER');
    expect(report.savedBytes).toBe(0);
    expect(report.keptOriginal).toBe(true);
  });

  it('flags NO_SIGNIFICANT_GAIN when saving is below 2%', () => {
    const report = buildCompressionReport(1_000_000, 990_000, true);
    expect(report.reason).toBe('NO_SIGNIFICANT_GAIN');
    expect(report.savedPercent).toBe(1);
    expect(report.keptOriginal).toBe(true);
  });
});
