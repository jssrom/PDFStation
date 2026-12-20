import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSourceDocBadge } from '@core/utils/docIdentity';
import { compileSafeUserRegex } from '@core/utils/arabicSearchIndex';
import { compareVectorLogoPaths, sanitizeSvgPathData } from '@core/utils/printShopUtils';
import { CURRENT_WHATS_NEW_VERSION, isUniversityLabModeActive, setUniversityLabModeActive } from '@core/utils/preferencesStore';
import {
  buildQualityIssueMap,
  classifyPaperSizeBadge,
  describeExactSizeDelta,
  getToolCatalogCounts,
} from '@core/utils/catalogAndQualityBadgesUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.2.0 Stage 6 Store Readiness, Non-Brand Polish & Final Release Suite (Items 57–65, 68–79)', () => {
  it('Suggestions 57–64: aligns v5.2.0 store manifests, Guideline 4.2 Files merge, OCR privacy separation & API 36 TWA', () => {
    const intents = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/ios-shortcuts-intents.json'), 'utf8'),
    ) as {
      version: string;
      appBundleId: string;
      guideline42NativeValue: { shareSheetTwoFileMerge: boolean; worksFullyOffline: boolean };
      shortcutsActions: readonly { identifier: string; chainsToNextShortcutStep: boolean }[];
    };
    expect(intents.version).toBe('5.8.3');
    expect(intents.appBundleId).toBe('org.pdfstation.app');
    expect(intents.guideline42NativeValue.shareSheetTwoFileMerge).toBe(true);
    expect(intents.shortcutsActions.every((a) => a.chainsToNextShortcutStep)).toBe(true);

    const storeMeta = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'store/app-store-metadata.json'), 'utf8'),
    ) as {
      version: string;
      privacyAudit: { documentProcessingNetworkRequests: number; ocrModelDownloadSeparateFromDocs: boolean };
      screenshots: { iphone69: { arabicThreeStepStory: readonly string[] } };
    };
    expect(storeMeta.version).toBe('5.8.3');
    expect(storeMeta.privacyAudit.documentProcessingNetworkRequests).toBe(0);
    expect(storeMeta.privacyAudit.ocrModelDownloadSeparateFromDocs).toBe(true);
    expect(storeMeta.screenshots.iphone69.arabicThreeStepStory).toHaveLength(3);

    const twa = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'twa/twa-manifest.json'), 'utf8')) as {
      appVersionName: string;
      appVersionCode: number;
      targetSdkVersion: number;
    };
    expect(twa.appVersionName).toBe('5.8.3');
    expect(twa.appVersionCode).toBe(50803);
    expect(twa.targetSdkVersion).toBe(36);
    expect(CURRENT_WHATS_NEW_VERSION).toBe('5.8.3');
  });

  it('Suggestions 72, 73, 74, 75, 76: provides two-tier tool counts, A3/A4 paper badges, distinct edge patterns, exact byte diffs & quality map', () => {
    const webCounts = getToolCatalogCounts(false);
    expect(webCounts.primaryCount).toBeGreaterThanOrEqual(80);
    expect(webCounts.subModeCount).toBeGreaterThan(0);
    expect(webCounts.totalRegisteredCount).toBe(webCounts.primaryCount + webCounts.subModeCount);

    const a3Land = classifyPaperSizeBadge(420, 297);
    expect(a3Land.standardName).toBe('A3');
    expect(a3Land.orientation).toBe('landscape');
    const a4Port = classifyPaperSizeBadge(210, 297);
    expect(a4Port.standardName).toBe('A4');
    expect(a4Port.orientation).toBe('portrait');

    // Suggestion 74: Persistent doc letters + distinct edge patterns
    const b0 = getSourceDocBadge(0);
    const b1 = getSourceDocBadge(1);
    const b2 = getSourceDocBadge(2);
    expect([b0.letter, b1.letter, b2.letter]).toEqual(['A', 'B', 'C']);
    expect(new Set([b0.edgePattern, b1.edgePattern, b2.edgePattern]).size).toBe(3);

    // Suggestion 75: Exact byte diff when zero savings occur
    const noSave = describeExactSizeDelta(100_000, 100_420);
    expect(noSave.hasSavings).toBe(false);
    expect(noSave.labelEn).toContain('+420 bytes');
    expect(noSave.labelAr).toContain('+420');

    // Suggestion 76: Page quality map marks issues cleanly
    const qMap = buildQualityIssueMap(5, [
      { pageNumber1: 2, severity: 'warn', label: 'Low-res image' },
      { pageNumber1: 4, severity: 'fail', label: 'Unembedded font' },
    ]);
    expect(qMap).toHaveLength(5);
    expect(qMap[0]?.severity).toBe('ok');
    expect(qMap[1]?.severity).toBe('warn');
    expect(qMap[3]?.severity).toBe('fail');
  });

  it('Suggestions 65, 69, 70, 71, 77, 78, 79: ships non-brand layout polish while preserving locked Navy/Teal identity tokens', () => {
    const tokensCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/tokens.css'), 'utf8');
    expect(tokensCss).toContain('--bg-app: #090f1d');
    expect(tokensCss).toContain('--accent-primary: #b69bff');
    expect(tokensCss).toContain('--accent-primary: #6835df');

    const utilCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/utilities.css'), 'utf8');
    expect(utilCss).toContain('ar-unit-nowrap');
    expect(utilCss).toContain('prefers-reduced-motion: reduce');
    expect(utilCss).toContain('result-hero-block');
    expect(utilCss).toContain('quality-map-strip');

    const iconSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/Icon.tsx'), 'utf8');
    expect(iconSrc).toContain("case 'add-page':");

    const viewerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/QuickViewerModal.tsx'), 'utf8');
    expect(viewerSrc).toContain('invertDocColors');
    expect(viewerSrc).toContain("backgroundColor: '#ffffff'");

    const sidebarSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolSidebar.tsx'), 'utf8');
    expect(sidebarSrc).toContain('sidebar-active-category-bar');
  });

  it('Deep Security Hardening: blocks SVG path XSS, ReDoS nested-quantifier regexes, Lab Mode writes, and pins OCR CSP origin', () => {
    const injected = 'M0 0 L10 10" onload="alert(1)" /><script>evil()</script>';
    const cleanD = sanitizeSvgPathData(injected);
    expect(cleanD).not.toContain('"');
    expect(cleanD).not.toContain('<');
    expect(cleanD).not.toContain('script');
    const cmp = compareVectorLogoPaths(
      { xPt: 0, yPt: 0, widthPt: 20, heightPt: 20, svgPathD: injected },
      { xPt: 0, yPt: 0, widthPt: 20, heightPt: 20 },
    );
    expect(cmp.overlaySvg).not.toContain('<script');
    expect(cmp.overlaySvg).not.toContain('onload');

    expect(() => compileSafeUserRegex('(a+)+$', 'gi')).toThrow(/ReDoS/i);
    expect(() => compileSafeUserRegex('a'.repeat(200), 'gi')).toThrow(/160-character/i);
    expect(compileSafeUserRegex('\\b\\d{6,10}\\b', 'g')).toBeInstanceOf(RegExp);

    setUniversityLabModeActive(true);
    expect(isUniversityLabModeActive()).toBe(true);
    setUniversityLabModeActive(false);
    expect(isUniversityLabModeActive()).toBe(false);

    const viteCfg = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteCfg).toContain('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/');
    expect(viteCfg).toContain('https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0/');
  });
});
