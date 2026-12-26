import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { recoverInterruptedOcrCache, validateOcrAssetBytes } from '@core/engines/campus/ocrAssetCache';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.5.0 Batch 5 Testing, Security, CI & Release Polish (#43, #46–#47, #53–#56)', () => {
  it('#43 & #53: ships CI bundle budget script, chunk treemap upload & automated v* tag release workflow', () => {
    const budgetScript = fs.readFileSync(path.join(REPO_ROOT, 'scripts/check-bundle-budget.mjs'), 'utf8');
    expect(budgetScript).toContain('bundle-treemap.md');
    expect(budgetScript).toContain('300 * 1024');

    const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).toContain('npm run check:bundle');
    expect(ciYml).toContain('bundle-treemap-report');

    const relYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/release.yml'), 'utf8');
    expect(relYml).toContain("tags:\n      - 'v*.*.*'");
    expect(relYml).toContain('SHA256SUMS.txt');
    expect(relYml).toContain('action-gh-release');
  });

  it('#46: validates OCR asset magic/digest integrity and recovers cleanly when Cache API is unavailable', async () => {
    await expect(
      validateOcrAssetBytes('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js', new TextEncoder().encode('<html>404</html>'), {
        kind: 'js',
        minBytes: 5,
      }),
    ).rejects.toThrow();

    const rec = await recoverInterruptedOcrCache();
    expect(rec.purgedCorruptedCount).toBe(0);
  });

  it('#47: Playwright visual spec includes 320px/390px/768px/1280px responsive RTL/LTR overflow audit', () => {
    const e2eSrc = fs.readFileSync(path.join(REPO_ROOT, 'tests/e2e/visual-and-themes.spec.ts'), 'utf8');
    expect(e2eSrc).toContain('width: 320');
    expect(e2eSrc).toContain('width: 390');
    expect(e2eSrc).toContain('width: 768');
    expect(e2eSrc).toContain('width: 1280');
    expect(e2eSrc).toContain('scrollWidth');
  });

  it('#54–#56: ships single-command bump-version script, Architecture Guide, refreshed README & 15-min Physical-Device Checklist', () => {
    const bumpScript = fs.readFileSync(path.join(REPO_ROOT, 'scripts/bump-version.mjs'), 'utf8');
    expect(bumpScript).toContain('appVersionCode');
    expect(bumpScript).toContain('CURRENT_WHATS_NEW_VERSION');

    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      readonly version: string;
      readonly scripts: Readonly<Record<string, string>>;
    };
    expect(pkg.version).toBe('5.10.0');
    expect(pkg.scripts['check:bundle']).toContain('check-bundle-budget.mjs');
    expect(pkg.scripts['bump:version']).toContain('bump-version.mjs');

    const archDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs/ARCHITECTURE.md'), 'utf8');
    expect(archDoc).toContain('Zero-Backend Local-First Architecture');
    expect(archDoc).toContain('University Lab Mode');

    const checklistDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs/PHYSICAL_DEVICE_CHECKLIST.md'), 'utf8');
    expect(checklistDoc).toContain('iPhone Safari');
    expect(checklistDoc).toContain('4 GB RAM Android');
    expect(checklistDoc).toContain('University Lab Mode');
  });
});
