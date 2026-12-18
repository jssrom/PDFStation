import { describe, expect, it } from 'vitest';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function wcagContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Stage 4 WCAG Contrast Tokens & Private UX Polish', () => {
  it('satisfies WCAG AA contrast for primary buttons, links, borders, and status banners in both themes', () => {
    expect(wcagContrastRatio('#ffffff', '#0369a1')).toBeGreaterThanOrEqual(5.9);
    expect(wcagContrastRatio('#0369a1', '#ffffff')).toBeGreaterThanOrEqual(5.9);
    expect(wcagContrastRatio('#5b6b84', '#111b2e')).toBeGreaterThanOrEqual(3.1);
    expect(wcagContrastRatio('#8492a6', '#ffffff')).toBeGreaterThanOrEqual(3.1);

    expect(wcagContrastRatio('#34d399', '#072920')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#7dd3fc', '#082438')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#c4b5fd', '#1f163b')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#fcd34d', '#2e2005')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#fca5a5', '#361015')).toBeGreaterThanOrEqual(7.0);

    expect(wcagContrastRatio('#065f46', '#ecfdf5')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#0369a1', '#f0f9ff')).toBeGreaterThanOrEqual(5.4);
    expect(wcagContrastRatio('#5b21b6', '#f5f3ff')).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrastRatio('#92400e', '#fffbeb')).toBeGreaterThanOrEqual(6.5);
    expect(wcagContrastRatio('#991b1b', '#fef2f2')).toBeGreaterThanOrEqual(7.0);
  });

  it('builds a private GitHub issue URL that strips filenames and includes version & tool ID', () => {
    const url = buildPrivateProblemReportUrl({
      appVersion: '3.0.0',
      toolId: 'compress',
      locale: 'ar',
      errorSummary: 'Failed to read secret_contract_2026.pdf cleanly',
    });
    expect(url).toContain('github.com/jssrom/PDFToolbox-WASM/issues/new');
    expect(url).toContain('compress');
    expect(url).toContain('3.0.0');
    expect(url).not.toContain('secret_contract_2026.pdf');
    expect(url).not.toContain('secret_contract');
    expect(url).toContain('PROCESSING_ERROR');
  });
});
