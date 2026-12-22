import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { TOOL_REGISTRY } from '../../src/core/registry/toolRegistry';

/**
 * Opens every tool in a real browser and uses it once, the way a person would: with the sample file,
 * or with a few words typed in. It must end with a result, not with an error. One browser is enough:
 * the other tests cover the differences between them.
 */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'once, on a computer with Chrome');

const fixture = (name: string): string => path.resolve('tests/fixtures', name);
const PICTURE = path.resolve('public/link/en/merge.png');
const NAMES = 'Salim Example,1001,14\nMaha Example,1002,17\nNoor Example,1003,19';

const fill = (text: string) => async (page: Page): Promise<void> => {
  await page.locator('.unified-tool-frame textarea:visible').first().waitFor(); // the settings arrive a moment after the page
  for (const box of await page.locator('.unified-tool-frame textarea:visible').all()) if (await box.isEditable()) await box.fill(text);
};
const pick = (...files: readonly string[]) => async (page: Page): Promise<void> => {
  const inputs = page.locator('.unified-tool-frame input[type="file"]');
  for (const [i, f] of files.entries()) await inputs.nth(i).setInputFiles(f);
};
const press = (name: RegExp) => async (page: Page): Promise<void> => { await page.locator('.unified-tool-frame').getByRole('button', { name }).first().click(); };

/** What a tool needs besides the sample file. */
const PREPARE: Readonly<Record<string, (page: Page) => Promise<void>>> = {
  'class-list-personalize': fill(NAMES),
  'report-card-merge': fill(NAMES),
  'grade-report-pdf': fill(NAMES),
  'signin-sheet-generator': fill(NAMES),
  'exam-room-labels': fill(NAMES),
  'moderate-rubric-grading': fill('1001,Method,8\n1002,Method,6'),
  'per-page-qr': fill('https://example.org/one\nhttps://example.org/two'),
  'redact-by-search': fill('Page'),
  'markdown-to-pdf': fill('# Title\n\nA line of text.'),
  'bibtex-references': fill('@book{a, title={A Book}, author={Salim Example}, year={2020}, publisher={Press}}'),
  'qr-stamper': async (page) => { await page.locator('.unified-tool-frame input[type="text"], .unified-tool-frame textarea').first().fill('https://example.org'); },
  encrypt: async (page) => { await page.locator('.unified-tool-frame input[type="password"]').first().waitFor(); for (const box of await page.locator('.unified-tool-frame input[type="password"]:visible').all()) await box.fill('a long password 42'); },
  'true-redaction': press(/Add Redaction Region/),
  'office-to-pdf': pick(fixture('arabic/libreoffice-report.docx')),
  'id-card-merge': pick(PICTURE, PICTURE),
  'passport-photo-sheet': pick(PICTURE),
  'receipts-binder': pick(PICTURE),
  'translated-layout-check': async (page) => {
    await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles([fixture('arabic/chrome-exam-notice.pdf'), fixture('arabic/chrome-exam-notice-v2.pdf')]);
  },
  'sign-handwritten': async (page) => {
    const pad = page.locator('.unified-tool-frame canvas').first();
    const box = await pad.boundingBox();
    if (box === null) throw new Error('no signature pad');
    await page.mouse.move(box.x + 30, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 20, { steps: 5 });
    await page.mouse.move(box.x + 150, box.y + 60, { steps: 5 });
    await page.mouse.up();
  },
};

/** These need marks on a page, a camera, a scan, or an earlier step. They must open and say what is missing. */
const SAYS_WHAT_IS_MISSING: ReadonlySet<string> = new Set([
  'application-packet', 'attendance-from-scan', 'camera-scanner', 'cheat-sheet-builder', 'extract-vector-region', 'fix-typo', 'image-occlusion-cards', 'omr-bubble-reader',
  'past-paper-selftest', 'photo-to-text', 'private-feedback-return', 'rescue-phone-photo', 'tap-to-grade', 'type-and-fill', 'unlock',
]);
/** Reading text in pictures first asks to download its language files. */
const ASKS_FIRST: ReadonlySet<string> = new Set(['offline-ocr']);

for (const tool of TOOL_REGISTRY.filter((t) => t.desktopOnly !== true)) {
  test(`${tool.id} can be used`, async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => { problems.push(e.message); });
    await page.addInitScript(() => {
      window.localStorage.setItem('pdftoolbox.locale', 'en');
      window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
    });
    await page.goto(`/?tool=${tool.id}`);
    await expect(page.locator('.tool-intro-title')).toBeVisible();

    const sample = page.getByRole('button', { name: 'Try it with a sample file' });
    if (await sample.isVisible()) {
      await sample.click();
      await expect(page.locator('.doc-item').first()).toBeVisible({ timeout: 15_000 });
    }
    await PREPARE[tool.id]?.(page);
    const confirm = page.getByLabel(/^Yes, I checked page 1/);
    if (await confirm.isVisible()) await confirm.check();

    const run = page.locator('.sticky-action-bar .btn--primary');
    if ((await run.count()) === 0) {
      // Tools that show their answer on the page itself.
      await expect(page.locator('.unified-tool-frame')).not.toBeEmpty();
    } else if (SAYS_WHAT_IS_MISSING.has(tool.id)) {
      await expect(run).toBeDisabled();
      // Either a note under the button, or the empty box that asks for a file.
      await expect(page.locator('.dropzone').or(page.getByText(/^ℹ/)).first()).toBeVisible();
    } else {
      await run.click();
      const failed = page.locator('.alert-banner--danger[role="alert"]');
      await expect(page.getByTestId('result-card').or(failed).first()).toBeVisible({ timeout: 45_000 });
      if (ASKS_FIRST.has(tool.id)) await expect(failed).toContainText('one-time download');
      else await expect(failed).toHaveCount(0);
    }
    expect(problems).toEqual([]);
  });
}
