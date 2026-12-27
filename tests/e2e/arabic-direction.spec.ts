import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** "Fix Arabic Direction": the check runs by itself, the page is shown before and after, and the new file is right. */
async function open(page: Page, name: string, locale: 'en' | 'ar'): Promise<void> {
  await page.addInitScript((l) => {
    window.localStorage.setItem('pdftoolbox.locale', l);
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  }, locale);
  await page.goto('/?tool=fix-arabic-direction');
  await page.waitForLoadState('networkidle');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.resolve(`tests/fixtures/${name}.pdf`));
  await expect(page.getByTestId('fix-direction')).toBeVisible({ timeout: 20_000 });
}

test('checks a file, shows a page before and after, and makes the new file', async ({ page }) => {
  await open(page, 'direction/libreoffice-slides-from-the-left', 'en');
  const panel = page.getByTestId('fix-direction');
  await expect(panel).toContainText('12 problems the button can fix, and 1 for you to look at', { timeout: 20_000 });
  await expect(page.getByTestId('direction-pictures').locator('img')).toHaveCount(2, { timeout: 20_000 });

  await panel.getByRole('checkbox', { name: 'Page 1' }).uncheck();
  const button = panel.getByRole('button', { name: 'Fix what is ticked (10)' });
  await button.click();
  await expect(page.getByText('Put right: 10.')).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('libreoffice-slides-from-the-left-rtl.pdf');
  expect((await fs.readFile(await download.path())).subarray(0, 5).toString()).toBe('%PDF-');
});

test('says so when a file is right, in Arabic, and everyone can use the page', async ({ page }) => {
  await open(page, 'arabic/chrome-two-columns', 'ar');
  await expect(page.getByTestId('fix-direction')).toContainText('لا مشاكل في اتجاه هذا الملف', { timeout: 20_000 });
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="fix-direction"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('the list with pictures passes the accessibility check', async ({ page }) => {
  await open(page, 'direction/libreoffice-minutes-from-the-left', 'ar');
  await expect(page.getByTestId('direction-pictures')).toBeVisible({ timeout: 20_000 });
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="fix-direction"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
});

test('offers to turn the design of the pages around, and does it only when asked', async ({ page }) => {
  await open(page, 'direction/libreoffice-design-from-the-left', 'en');
  const panel = page.getByTestId('fix-direction');
  await expect(panel).toContainText('14 problems the button can fix', { timeout: 20_000 });
  const after = page.getByTestId('direction-pictures').locator('img').nth(1);
  await expect(after).toBeVisible({ timeout: 20_000 });
  const plain = await after.getAttribute('src');
  const offer = panel.getByRole('checkbox', { name: 'Turn the design of the pages around too (3)' });
  await expect(offer).not.toBeChecked();
  await offer.check();
  await expect(after).not.toHaveAttribute('src', plain ?? '', { timeout: 20_000 });
  await panel.getByRole('button', { name: 'Fix what is ticked (17)' }).click();
  await expect(page.getByText('Put right: 17.')).toBeVisible({ timeout: 30_000 });
});
