import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { asDocumentId } from '@core/types';
import {
  applySmartNameChip,
  buildVisualRangePreset,
  computeBeforeYouPrintSummary,
  detectSidewaysPages,
  tourStep,
  formatBilingualDateChip,
  getNextBestStepChains,
  nudgeRatioByMm,
  SECURITY_INTENT_PRESETS,
  TAP_PLACE_ZONES_3X3,
  toArabicIndicDigits,
  WORKSPACE_PROFILES,
} from '@core/utils/uxPolishBatch2Utils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.5.0 Batch 2 Interactive Visuals, Controls & Mobile Ergonomics (#13–#29)', () => {
  it('#13, #14, #15: live layout diagram, smart output naming chips & contextual next-best-step chains', () => {
    const diagSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/LiveLayoutDiagram.tsx'), 'utf8');
    expect(diagSrc).toContain("kind === 'nup'");
    expect(diagSrc).toContain("kind === 'id-card'");
    expect(diagSrc).toContain("kind === 'stamp'");

    expect(applySmartNameChip('report.pdf', 'date', '2026-12-19')).toBe('report_2026-12-19.pdf');
    expect(applySmartNameChip('contract.pdf', 'signed')).toBe('contract_Signed.pdf');
    expect(applySmartNameChip('contract_Signed.pdf', 'signed')).toBe('contract_Signed.pdf');
    expect(applySmartNameChip('slides.pdf', 'small')).toBe('slides_Small.pdf');

    expect(getNextBestStepChains('merge').map((s) => s.targetTool)).toContain('compress-target-size');
    expect(getNextBestStepChains('sign-handwritten').map((s) => s.targetTool)).toContain('flatten');
    expect(getNextBestStepChains('camera-scanner').map((s) => s.targetTool)).toContain('offline-ocr');
  });

  it('#16, #17, #19, #22: clipboard paste listener, duplicate page action, mobile sticky bottom dock & 1:1 readability loupe', () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const pasteHookSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/hooks/useClipboardIngest.ts'), 'utf8');
    expect(pasteHookSrc).toContain("window.addEventListener('paste', onPaste)");
    expect(appSrc).toContain('handleDuplicatePage');

    const gridSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/VirtualizedThumbnailGrid.tsx'), 'utf8');
    expect(gridSrc).toContain('onDuplicatePage');

    const utilCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/utilities.css'), 'utf8');
    expect(utilCss).toContain('env(safe-area-inset-bottom');

    const loupeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ReadabilityLoupeModal.tsx'), 'utf8');
    expect(loupeSrc).toContain('Readability Loupe');
  });

  it('#20, #23, #24: bilingual Gregorian/Hijri date formatting, 3-step spotlight & workspace profiles', () => {
    expect(toArabicIndicDigits('2026-12-19')).toBe('٢٠٢٦-١٢-١٩');
    const fixedDate = new Date(Date.UTC(2026, 11, 19));
    expect(formatBilingualDateChip('gregorian', 'western', fixedDate)).toBe('2026-12-19');
    expect(formatBilingualDateChip('gregorian', 'arabic-indic', fixedDate)).toBe('٢٠٢٦-١٢-١٩');
    expect(formatBilingualDateChip('hijri', 'arabic-indic', fixedDate)).toContain('هـ');

    const at = { needsFile: true, hasFile: false, hasResult: false, touch: false };
    expect([at, { ...at, hasFile: true }, { ...at, hasFile: true, hasResult: true }].map((now) => tourStep(now).stepNumber)).toEqual([1, 2, 3]);
    expect(tourStep({ ...at, needsFile: false }).stepNumber).toBe(2);
    // Phones hear nothing about dragging or keys.
    for (const hasFile of [false, true]) expect(JSON.stringify(tourStep({ ...at, hasFile, touch: true }))).not.toMatch(/drag|drop|ctrl|اسحب/i);
    expect(WORKSPACE_PROFILES.map((p) => p.id)).toEqual(['personal', 'study', 'print-shop']);
  });

  it('#25–#29: visual range chips, Before You Print readout, sideways page detection, 3x3 tap-to-place & security intent presets', () => {
    expect(buildVisualRangePreset('first', 6, new Set()).rangeExpr).toBe('1');
    expect(buildVisualRangePreset('last', 6, new Set()).rangeExpr).toBe('6');
    expect(buildVisualRangePreset('odd', 6, new Set()).rangeExpr).toBe('1, 3, 5');
    expect(buildVisualRangePreset('even', 6, new Set()).rangeExpr).toBe('2, 4, 6');
    expect(buildVisualRangePreset('invert', 4, new Set([0, 2])).rangeExpr).toBe('2, 4');

    const printInfo = computeBeforeYouPrintSummary({ totalPages: 24, pagesPerSide: 4, monochromeOnly: true });
    expect(printInfo.physicalSheetsSimplex).toBe(6);
    expect(printInfo.physicalSheetsDuplex).toBe(3);
    expect(printInfo.paperSavingsPercent).toBe(88);
    expect(printInfo.labelEn).toContain('Black ink only');

    const docId = asDocumentId('scan-1');
    const sideways = detectSidewaysPages([
      { documentId: docId, sourcePageIndex: 0, rotation: 0 },
      { documentId: docId, sourcePageIndex: 1, rotation: 90 },
      { documentId: docId, sourcePageIndex: 2, rotation: 270 },
    ]);
    expect(sideways.count).toBe(2);
    expect(sideways.sidewaysIndices0).toEqual([1, 2]);

    expect(TAP_PLACE_ZONES_3X3).toHaveLength(9);
    const nudged = nudgeRatioByMm(0.5, 0.5, 21, -29.7, 210, 297);
    expect(nudged.xRatio).toBeCloseTo(0.6, 2);
    expect(nudged.yRatio).toBeCloseTo(0.4, 2);

    expect(SECURITY_INTENT_PRESETS).toHaveLength(3);
    expect(SECURITY_INTENT_PRESETS.find((p) => p.id === 'view-print-only')?.permissions.allowPrinting).toBe(true);
    expect(SECURITY_INTENT_PRESETS.find((p) => p.id === 'view-print-only')?.permissions.allowCopying).toBe(false);
  });
});
