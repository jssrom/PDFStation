import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** Audit of December 2026: steps people take every day that unit tests cannot see. */
const REPORT = path.resolve('tests/fixtures/arabic/libreoffice-report-3-pages.pdf');

async function open(page: Page, tool: string): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
  await page.goto(`/?tool=${tool}`);
  await page.waitForLoadState('networkidle');
}

async function addReport(page: Page): Promise<void> {
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(REPORT);
  await expect(page.locator('.doc-item')).toHaveCount(1);
}

test('a file dropped on the drop area is added once', async ({ page }) => {
  await open(page, 'merge');
  await page.locator('.dropzone').first().evaluate((zone) => {
    const data = new DataTransfer();
    data.items.add(new File(['%PDF-1.4 not a real file'], 'dropped.pdf', { type: 'application/pdf' }));
    for (const type of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(page.locator('.doc-item')).toHaveCount(1);
  await page.waitForTimeout(700);
  await expect(page.locator('.doc-item')).toHaveCount(1);
});

test('every button on a page card can be pressed', async ({ page }) => {
  await open(page, 'organize');
  await addReport(page);
  await expect(page.locator('.thumb-tile')).toHaveCount(3);
  const covered = await page.locator('.thumb-tile .thumb-actions button').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        button.scrollIntoView({ block: 'center' });
        const box = button.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top === null || !(button === top || button.contains(top));
      })
      .map((button) => button.getAttribute('aria-label')),
  );
  expect(covered).toEqual([]);
});

test('a page that carries its own rotation is shown upright, as every reader shows it', async ({ page }) => {
  await open(page, 'organize');
  // Portrait paper with /Rotate 90, 180, 270 and 360: page 1 is shown landscape, page 2 portrait.
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.resolve('tests/fixtures/arabic/weasyprint-habibi-rotated.pdf'));
  await expect(page.locator('.thumb-tile canvas').first()).toBeVisible();
  await expect.poll(() => page.locator('.thumb-tile canvas').evaluateAll((all) => all.slice(0, 2).map((c) => (c as HTMLCanvasElement).width > (c as HTMLCanvasElement).height))).toEqual([true, false]);
});

test('Undo after Continue brings back deleted and turned pages as they were', async ({ page }) => {
  await open(page, 'organize');
  await addReport(page);
  await page.getByRole('button', { name: 'Rotate page 1', exact: true }).click();
  await page.getByRole('button', { name: 'Delete page 3', exact: true }).click();
  await expect(page.locator('.thumb-tile')).toHaveCount(2);
  await page.locator('.sticky-action-bar .btn--primary').first().click();
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByRole('button', { name: /Continue with another tool/ }).first().click();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(page.locator('.thumb-tile')).toHaveCount(2);
  await expect(page.locator('.thumb-rot-badge')).toHaveText(['90°']);
});

test('auto-clear empties typed text when its time is up', async ({ page }) => {
  await page.clock.install();
  await open(page, 'letter-templates');
  const field = page.locator('.tool-panel input[type="text"]').first();
  await field.fill('Aisha Private');
  await page.getByTestId('header-menu-button').click();
  await page.locator('select').filter({ has: page.locator('option[value="10"]') }).first().selectOption('10');
  await page.getByTestId('header-menu-button').click();
  await page.clock.runFor(11 * 60_000);
  await expect.poll(() => page.locator('input[type="text"], textarea').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value).filter((v) => v.includes('Private')).length)).toBe(0);
});

test('the result offers a few clear buttons, and Clear All is far from Run', async ({ page }) => {
  await open(page, 'compress');
  await addReport(page);
  // The name and the size are written once, and the Run button only says what it does.
  await expect(page.locator('main').getByText('libreoffice-report-3-pages.pdf')).toHaveCount(1);
  await expect(page.locator('main').getByText('64 KB')).toHaveCount(1);
  await expect(page.locator('.sticky-action-bar button')).toHaveText(['Compress PDF']);
  await page.locator('.sticky-action-bar .btn--primary').click();
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  const choices = await card.locator('.result-primary-actions button').allInnerTexts();
  expect(choices.length).toBeLessThanOrEqual(3);
  expect(choices[0]?.trim()).toBe('Download');
  // Everything else is folded: only the page picture is another button.
  await expect(card.locator('button:visible')).toHaveCount(choices.length + 1);
  await expect(page.locator('.tool-intro').getByRole('button', { name: 'Clear All' })).toBeVisible();
});

test('a damaged file is flagged when it is added, with the fix beside it', async ({ page }) => {
  await open(page, 'compress');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 cut off') });
  const row = page.locator('.file-row');
  await expect(row).toContainText('damaged');
  await row.getByRole('button', { name: 'Repair' }).click();
  await expect(page.locator('.tool-intro-title')).toHaveText(/Repair/);
});

test('search understands everyday words', async ({ page }) => {
  await open(page, 'merge');
  for (const [words, tool] of [['باسورد', 'Protect with Password'], ['حذف صفحة', 'Organize & Rotate Pages'], ['تفريغ', 'OCR Scanned PDF or Photo'], ['make it smaller', 'Compress PDF']] as const) {
    await page.keyboard.press('Control+k');
    await page.locator('.command-input').fill(words);
    await expect(page.locator('.command-list [role="option"]').first()).toContainText(tool);
    await page.keyboard.press('Escape');
  }
});
