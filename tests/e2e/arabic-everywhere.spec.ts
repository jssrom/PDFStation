/** What people see of version 5.13: the score, what stayed, many files at once, the short menu and the exam tool. */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const FILES = path.resolve(import.meta.dirname, '../fixtures/direction');
const open = async (page: Page, query: string, files: readonly string[]): Promise<void> => {
  await page.goto(query);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.dropzone').click()]);
  await chooser.setFiles(files.map((f) => path.join(FILES, f)));
};

test('the Arabic of a file gets a score, and after the repair a better one and a list of what stayed', async ({ page }) => {
  await open(page, '/?lang=ar&tool=fix-arabic-direction', ['chrome-two-fonts.pdf']);
  const score = page.getByTestId('arabic-score');
  await expect(score).toContainText('/100', { timeout: 60_000 });
  const before = Number(await score.locator('bdi').first().textContent());
  await page.locator('.direction-all .btn').click();
  await expect(page.getByTestId('direction-left')).toBeVisible({ timeout: 60_000 });
  const after = page.getByTestId('arabic-score-after');
  await expect(after).toBeVisible({ timeout: 60_000 });
  expect(Number(await after.locator('bdi').nth(1).textContent())).toBeGreaterThan(before);
  await expect(after.getByRole('button', { name: 'شارك النتيجة صورةً' })).toBeVisible();
});

test('several files are repaired in one go, with a report', async ({ page }) => {
  await open(page, '/?lang=en&tool=fix-arabic-direction', ['chrome-notes-from-the-left.pdf', 'reportlab-broken-letters.pdf']);
  const batch = page.getByTestId('direction-batch');
  await batch.getByRole('button', { name: 'Repair all files (2)' }).click();
  await expect(batch.getByText(/Repaired \(\d+\) · score/)).toHaveCount(2, { timeout: 90_000 });
  const [zip] = await Promise.all([page.waitForEvent('download'), batch.getByRole('button', { name: 'Download files and report (2)' }).click()]);
  expect(zip.suggestedFilename()).toBe('repaired-files.zip');
});

test('the menu is short, specialists find theirs in one group, and exams are one tool', async ({ page }) => {
  await page.goto('/?lang=en');
  await page.locator('.intent-header .btn').click();
  await expect(page.locator('.sidebar-count:visible')).toHaveText('42 tools');
  const more = page.locator('[data-testid="specialist-tools"]:visible');
  await expect(more.getByRole('button', { name: 'Make a Portfolio', exact: true })).toHaveCount(0);
  await more.locator('.sidebar-group-toggle').click();
  await more.getByRole('button', { name: 'Make a Portfolio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make a Portfolio' }).first()).toBeVisible();
  // The address of a tool that moved into another one still opens it.
  await page.goto('/?lang=en&tool=tap-to-grade');
  await expect(page.getByRole('heading', { name: 'Exams: Make & Mark' }).first()).toBeVisible();
  await expect(page.locator('.unified-mode-tab--active')).toBeAttached();
});
