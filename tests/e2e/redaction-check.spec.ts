import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** "Check Redaction": is the text really gone, and can it be removed for good? Names are made up. */
const file = (name: string): string => path.resolve(`tests/fixtures/redaction/${name}.pdf`);

async function check(page: Page, name: string, locale: 'en' | 'ar' = 'en'): Promise<void> {
  await page.addInitScript((l) => {
    window.localStorage.setItem('pdftoolbox.locale', l);
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  }, locale);
  await page.goto('/?tool=check-redaction');
  await page.waitForLoadState('networkidle');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(file(name));
  await expect(page.getByTestId('redaction-check')).toBeVisible({ timeout: 20_000 });
}

test('finds text under black boxes, keeps it hidden until asked, and removes it for good', async ({ page }) => {
  await check(page, 'leak-black-box');
  const panel = page.getByTestId('redaction-check');
  await expect(panel).toContainText('Hidden parts can still be read: 2 places');
  await expect(panel).toContainText('looks like: bank account (IBAN)');
  expect(await page.content()).not.toContain('Salim Example');

  await panel.getByRole('button', { name: 'Show the hidden text' }).click();
  await expect(panel.locator('.redaction-text').first()).toHaveText('Salim Example');
  await panel.getByRole('button', { name: 'Hide the text' }).click();
  expect(await page.content()).not.toContain('Salim Example');

  await panel.getByRole('button', { name: 'Show the place on page 2' }).first().click();
  await expect(page.locator('.redaction-page span')).toHaveCount(2);

  await panel.getByRole('button', { name: /^Remove for good/ }).click();
  const after = page.getByTestId('redaction-after');
  await expect(after).toContainText('2 removed. The new file was checked again: nothing hidden in it', { timeout: 30_000 });
  await expect(after).toContainText('also written without a cover on page 1');
});

test('a truly redacted file gets a clean answer', async ({ page }) => {
  await check(page, 'clean-real-redaction');
  await expect(page.getByTestId('redaction-check')).toContainText('Nothing hidden was found in this file');
  await expect(page.getByRole('button', { name: /^Remove for good/ })).toHaveCount(0);
});

test('findings on one page go together, and the rest can be left out', async ({ page }) => {
  await check(page, 'leak-scan-text-layer');
  const boxes = page.locator('.redaction-finding input');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(1)).toBeChecked(); // the scan's text layer goes with the page
  await expect(boxes.nth(1)).toBeDisabled();
  await boxes.nth(0).uncheck();
  await expect(boxes.nth(1)).not.toBeChecked();
  await expect(page.getByRole('button', { name: /^Remove for good/ })).toHaveCount(0);
});

for (const locale of ['en', 'ar'] as const) {
  test(`the check can be used with a screen reader (${locale})`, async ({ page }) => {
    await check(page, 'leak-arabic-boxes', locale);
    await page.locator('.redaction-map').first().click();
    const { violations } = await new AxeBuilder({ page }).include('.redaction-check').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}
