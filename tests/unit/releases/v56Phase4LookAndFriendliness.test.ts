import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getToolEntry, TOOL_JOB_GROUPS, TOOL_REGISTRY } from '@core/registry/toolRegistry';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import {
  estimateHeavyJobDuration,
  evaluateDeviceMemoryWarning,
  formatDisplayDigits,
  getToolCapabilityFacts,
  getToolIoFlowBadge,
} from '@core/utils/toolHintsUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.6.1 Phase 4 — Look, Organization, UI Clarity & Arabic Friendliness (23 Upgrades)', () => {
  it('Look #1, #4, #5, #6, #7, #10: unified brand violet, separate Print Studio group, clean regrouping, 280px sticky sidebar & compact 600px badge', () => {
    const groupIds = TOOL_JOB_GROUPS.map((g) => g.id);
    expect(groupIds).toContain('print-studio');
    expect(getToolEntry('print-preflight').group).toBe('print-studio');
    expect(getToolEntry('cmyk-soft-proof').group).toBe('print-studio');
    expect(getToolEntry('offline-ocr').group).toBe('arabic-studio');
    expect(getToolEntry('arabic-tech-glossary').group).toBe('arabic-studio');
    expect(getToolEntry('visual-diff').group).toBe('combine-split');
    expect(getToolEntry('run-pipeline').group).toBe('convert-scan');
    expect(TOOL_REGISTRY.length).toBe(139);

    const tokensCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/tokens.css'), 'utf8');
    expect(tokensCss).toContain('--accent-primary: #6835df');

    const compCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/components.css'), 'utf8');
    expect(compCss).toContain('grid-template-columns: 280px minmax(0, 1fr)');
    expect(compCss).toContain('max-block-size: calc(100vh - 32px)');

    const utilCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/utilities.css'), 'utf8');
    expect(utilCss).toContain('@media (max-width: 600px)');
    expect(utilCss).toContain('.privacy-badge-label--short');
  });

  it('UI #1–#5: live watermark placement preview, header font chip, tool capability chips, I/O badges & global digit style', () => {
    expect(formatDisplayDigits('15% (1/3)', 'arabic-indic')).toBe('١٥% (١/٣)');
    expect(formatDisplayDigits('١٥ (١/٣)', 'western')).toBe('15 (1/3)');

    const ocrFacts = getToolCapabilityFacts('offline-ocr');
    expect(ocrFacts.some((f) => f.id === 'ocr-download' && f.labelEn.includes('20.9 MB'))).toBe(true);
    const wmFacts = getToolCapabilityFacts('watermark-and-number');
    expect(wmFacts.some((f) => f.id === 'offline')).toBe(true);
    expect(wmFacts.some((f) => f.id === 'arabic-font')).toBe(true);

    expect(getToolIoFlowBadge('extract-tables-csv', false)).toBe('PDF → Excel');
    expect(getToolIoFlowBadge('images-to-pdf', false)).toBe('Photo → PDF');
    expect(getToolIoFlowBadge('office-to-pdf', false)).toBe('Office → PDF');

    // The watermark preview is drawn on the user's own first page now, not on a sample drawing.
    const toolPanelSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolPanel.tsx'), 'utf8');
    expect(toolPanelSrc).toContain('<WatermarkPreview');

    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    // v5.9: the font chip moved from the header into the header menu (design 2).
    // December 2026: the menu has three tabs; the font is under "More options" in Appearance.
    expect(appSrc).toContain('<MenuTabs');
    expect(appSrc).toContain('globalFontInputRef.current?.click()');
  });

  it('Friendliness #1–#8: clean Arabic errors (no English brackets), Arabic ARIA, plain helper panel, OCR ETA, mobile RAM warning & Gulf keywords', () => {
    const arZeroMatch = localizeToolboxError(
      { code: 'EMPTY_PAGE_SELECTION', message: '0 matches found for your search term(s).' },
      'ar',
    );
    expect(arZeroMatch).toContain('لم يُعثر على أي مطابقة');
    expect(arZeroMatch).not.toContain('0 matches');

    const arRange = localizeToolboxError({ code: 'INVALID_PAGE_RANGE', message: 'Page 99 out of bounds' }, 'ar');
    expect(arRange).not.toContain('out of bounds');

    const sidebarSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolSidebar.tsx'), 'utf8');
    expect(sidebarSrc).not.toContain("aria-label={isPinned ? 'Unpin tool' : 'Pin tool'}");
    expect(sidebarSrc).toContain('تثبيت');

    const tpSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolPanel.tsx'), 'utf8');
    expect(tpSrc).toContain('إظهار أو إخفاء الدليل الإرشادي');
    expect(tpSrc).toContain('لا نغير خطوط ملفك');

    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('الموقع رفض ملفك؟ احصل على حل');

    const ocrEta = estimateHeavyJobDuration('offline-ocr', 15, 'western', false);
    expect(ocrEta).toContain('2 minute(s)');
    const mobWarn = evaluateDeviceMemoryWarning({
      totalBytes: 35 * 1024 * 1024,
      totalPages: 120,
      isMobileOrConstrained: true,
      digitStyle: 'western',
      isAr: true,
    });
    expect(mobWarn).toContain('ذاكرة الهاتف');

    expect(getToolEntry('merge').keywords).toContain('أبي أدمج');
    expect(getToolEntry('compress').keywords).toContain('أصغر الملف');
    expect(getToolEntry('images-to-pdf').keywords).toContain('أبغى بي دي اف');
  });
});
