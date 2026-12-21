import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { asDocumentId } from '@core/types';
import {
  applyPlainLanguageText,
  buildCompactOutcomePill,
  buildConcreteJobSummary,
  buildErrorRescueCard,
  buildFileHealthChips,
  computeWorkspaceProgressStep,
  detectSmartDropSuggestion,
  ERRAND_RECIPES,
  NESTED_DRAWER_DIRECTORY,
  shouldShowOriginalSafeNote,
} from '@core/utils/uxPolishBatch1Utils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.5.0 Batch 1 UX & Navigation Core (#2–#12, #18, #21)', () => {
  it('#2 indexes all 47 nested Stage 3–5 & Phase 5 drawers (multi-PDF search is now its own tool) for Command Palette search with matching data-drawer-id attributes', () => {
    expect(NESTED_DRAWER_DIRECTORY.length).toBe(47);
    const panelBlob = [
      'src/ui/components/EverydayToolPanels.tsx',
      'src/ui/components/StudentToolPanels.tsx',
      'src/ui/components/TeacherToolPanels.tsx',
      'src/ui/components/DesignerToolPanels.tsx',
      'src/ui/components/EverydayAndClassroomDrawers.tsx',
      'src/ui/components/DesignerCheckDrawers.tsx',
    ]
      .map((rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'))
      .join('\n');

    for (const dr of NESTED_DRAWER_DIRECTORY) {
      expect(panelBlob).toContain(`data-drawer-id="${dr.drawerId}"`);
    }
  });

  it('#3 & #6 computes 3-step visual progress rail and applies plain-language replacements in Simple mode', () => {
    const s1 = computeWorkspaceProgressStep({ isGenerator: false, hasRequiredFiles: false, canRun: false, hasResult: false });
    expect(s1.currentStep).toBe(1);
    const s2 = computeWorkspaceProgressStep({ isGenerator: false, hasRequiredFiles: true, canRun: true, hasResult: false });
    expect(s2.currentStep).toBe(2);
    const s3 = computeWorkspaceProgressStep({ isGenerator: false, hasRequiredFiles: true, canRun: true, hasResult: true });
    expect(s3.currentStep).toBe(3);

    expect(applyPlainLanguageText('Rasterize AcroForm and wipe XMP Metadata', true, false)).toContain('Convert to flat image');
    expect(applyPlainLanguageText('Rasterize AcroForm and wipe XMP Metadata', true, false)).toContain('Fillable PDF form');
    expect(applyPlainLanguageText('Rasterize AcroForm', false, false)).toBe('Rasterize AcroForm');
  });

  it('#4, #5, #7, #9 verifies SecondaryToolsGroup, EditableCsvTable, and IntentHome 4th My Tools tab', () => {
    const intentSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/IntentHome.tsx'), 'utf8');
    expect(intentSrc).toContain('My Tools');
    expect(intentSrc).toContain('أدواتي');

    const csvSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/EditableCsvTable.tsx'), 'utf8');
    expect(csvSrc).toContain('Load example');
    expect(csvSrc).toContain('Import .csv');

    const groupSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/SecondaryToolsGroup.tsx'), 'utf8');
    expect(groupSrc).toContain('More tools for this task');
  });

  it('#8 & #10 generates concrete 1-line job summaries and smart file-type drop suggestions', () => {
    const mergeSum = buildConcreteJobSummary({
      activeTool: 'merge',
      toolLabel: 'Merge PDFs',
      docCount: 3,
      totalPages: 18,
      totalBytes: 2_400_000,
      isAr: false,
    });
    expect(mergeSum).toContain('Merging 3 PDF(s)');
    expect(mergeSum).toContain('18 pages');

    const imgDrop = detectSmartDropSuggestion('merge', [
      { name: 'photo1.jpg', type: 'image/jpeg' },
      { name: 'photo2.png', type: 'image/png' },
    ]);
    expect(imgDrop?.kind).toBe('images-on-pdf-tool');
    expect(imgDrop?.actions.some((a) => a.tool === 'images-to-pdf')).toBe(true);

    const multiPdfDrop = detectSmartDropSuggestion('compress', [
      { name: 'a.pdf', type: 'application/pdf' },
      { name: 'b.pdf', type: 'application/pdf' },
    ]);
    expect(multiPdfDrop?.kind).toBe('multi-pdf-on-single-tool');
    expect(multiPdfDrop?.actions.some((a) => a.tool === 'merge')).toBe(true);
  });

  it('#11, #12, #18, #21 provides 4 errand recipes, 2-part error rescue cards, 3-chip file health & original-safe outcome pill', () => {
    expect(ERRAND_RECIPES).toHaveLength(4);
    expect(ERRAND_RECIPES.some((r) => r.id === 'portal-upload-ready')).toBe(true);

    const lockedRescue = buildErrorRescueCard('PDF is encrypted and password-protected');
    expect(lockedRescue.fixTool).toBe('unlock');
    const ocrRescue = buildErrorRescueCard('This file has no text layer (scanned image-only)');
    expect(ocrRescue.fixTool).toBe('offline-ocr');
    const sizeRescue = buildErrorRescueCard('Still exceeds target size limit');
    expect(sizeRescue.fixTool).toBe('split-by-size');

    const chips = buildFileHealthChips({
      documentId: asDocumentId('scan-1'),
      fileName: 'scan.pdf',
      fileSizeBytes: 1_200_000,
      pageCount: 4,
      pdfVersion: '1.7',
      isEncrypted: false,
      isCorrupted: false,
      hasFormFields: true,
      hasEmbeddedScripts: false,
      detectedScriptTokens: [],
      hasDigitalSignature: false,
      signatureFieldCount: 0,
      estimatedHasTextLayer: false,
      firstPageGeometryMm: { widthMm: 210, heightMm: 297, rotation: 0, mixedSizes: true },
      metadata: { title: null, author: null, subject: null, keywords: [], creator: null, producer: null, creationDate: null, modificationDate: null },
      warnings: [],
    });
    expect(chips).toHaveLength(3);
    expect(chips[0]?.labelEn).toBe('Scanned image');
    expect(chips[1]?.labelEn).toBe('Mixed page sizes');
    expect(chips[2]?.labelEn).toBe('Fillable form');

    expect(shouldShowOriginalSafeNote('true-redaction')).toBe(true);
    expect(shouldShowOriginalSafeNote('split')).toBe(true);
    const pill = buildCompactOutcomePill({ originalBytes: 10_000_000, resultBytes: 2_000_000, isAr: false });
    expect(pill).toContain('-80%');
  });
});
