import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import * as mupdf from 'mupdf';

/** What leaves the device after redacting, or after making a copy to share. Names are made up. */
const file = (name: string): string => path.resolve(`tests/fixtures/redaction/${name}.pdf`);

async function open(page: Page, tool: string, name: string): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
  await page.goto(`/?tool=${tool}`);
  await page.waitForLoadState('networkidle');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(file(name));
}

/** The text of each page of the file the person gets, covered or not. */
async function downloadedText(page: Page): Promise<readonly string[]> {
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('result-card').getByRole('button', { name: /^Download/ }).first().click()]);
  const doc = mupdf.Document.openDocument(await fs.readFile(await saved.path()), 'application/pdf');
  return Array.from({ length: doc.countPages() }, (_, i) => doc.loadPage(i).toStructuredText('').asText());
}

test('a share-safe copy no longer has the text that was under black boxes', async ({ page }) => {
  await open(page, 'share-safe-preset', 'leak-black-box');
  await expect(page.getByLabel(/text hidden/i).first()).toBeChecked();
  await page.locator('.sticky-action-bar .btn--primary').click();
  await expect(page.getByTestId('redaction-after')).toContainText('2 removed', { timeout: 30_000 });
  const [, second = ''] = await downloadedText(page);
  expect(second.length).toBeGreaterThan(20); // the rest of the page is still text
  expect(second).not.toContain('Salim Example');
});

test('blacking out a name leaves the rest of the page searchable', async ({ page }) => {
  await open(page, 'redact-by-search', 'leak-black-box');
  await page.getByLabel(/Words or \/regex\/ Patterns/).fill('Salim Example');
  await page.getByLabel(/^Yes, I checked page 1/).check();
  await page.locator('.sticky-action-bar .btn--primary').click();
  await expect(page.getByTestId('redaction-pages')).toContainText('the rest is still searchable', { timeout: 30_000 });
  const text = (await downloadedText(page)).join('\n');
  expect(text.length).toBeGreaterThan(40);
  expect(text).not.toContain('Salim Example');
});
