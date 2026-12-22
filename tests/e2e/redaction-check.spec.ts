import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** "Check Redaction": is the text really gone, and can it be removed for good? Names are made up. */
const file = (name: string): string => path.resolve(`tests/fixtures/redaction/${name}.pdf`);

async function open(page: Page, names: readonly string[], locale: 'en' | 'ar' = 'en'): Promise<void> {
  await page.addInitScript((l) => {
    window.localStorage.setItem('pdftoolbox.locale', l);
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  }, locale);
  await page.goto('/?tool=check-redaction');
  await page.waitForLoadState('networkidle');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(names.map(file));
  await expect(page.getByTestId('redaction-check')).toBeVisible({ timeout: 20_000 });
}

/** One file, and its findings on the screen. */
async function check(page: Page, name: string, locale: 'en' | 'ar' = 'en'): Promise<void> {
  await open(page, [name], locale);
  await expect(page.locator('.redaction-words')).toBeVisible({ timeout: 20_000 });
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

test('findings can be left out, and a finding that needs a picture takes the rest of its page along', async ({ page }) => {
  await check(page, 'leak-scan-text-layer');
  const boxes = page.locator('.redaction-finding input');
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).uncheck();
  await expect(boxes.nth(1)).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Remove for good/ })).toHaveCount(0);
});

test('several files are checked one after another, each with its own answer', async ({ page }) => {
  await open(page, ['clean-real-redaction', 'leak-black-box', 'leak-white-box']);
  const list = page.locator('.redaction-files');
  await expect(list).toContainText('2 of 3 still have hidden text that can be read', { timeout: 40_000 });
  await expect(list.getByRole('button', { name: /clean-real-redaction\.pdf.*Nothing hidden/ })).toBeVisible();
  const leaking = list.getByRole('button', { name: /leak-black-box\.pdf.*Don’t send: 2 places/ });
  await leaking.click();
  await expect(leaking).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('redaction-check')).toContainText('Hidden parts can still be read: 2 places');

  const [saved] = await Promise.all([page.waitForEvent('download'), list.getByRole('button', { name: 'Save one report for all files' }).click()]);
  const report = await fs.readFile(await saved.path(), 'utf8');
  for (const name of ['clean-real-redaction.pdf', 'leak-black-box.pdf', 'leak-white-box.pdf']) expect(report).toContain(name);
  expect(report).not.toContain('Salim');
});

test('names a person types are looked for everywhere, and can be blacked out next', async ({ page }) => {
  await check(page, 'leak-black-box');
  const words = page.locator('.redaction-words');
  await words.getByRole('textbox').fill('salim example, Nobody Here');
  await expect(words.getByRole('listitem')).toHaveText([
    /salim example ✗ in plain sight on page 1, hidden but readable on page 2/,
    /Nobody Here ✓ not found/,
  ]);
  await words.getByRole('button', { name: 'Black out these words' }).click();
  await expect(page.getByLabel(/Words or \/regex\/ Patterns/)).toHaveValue('salim example');
});

// The app's own service worker would fetch the language files past the blocked route.
test.describe('without a connection', () => {
  test.use({ serviceWorkers: 'block' });

  test('reading pictures says what is wrong and can be tried again', async ({ page }) => {
    await page.route('**://cdn.jsdelivr.net/**', (route) => route.abort());
    await check(page, 'leak-box-on-scan');
    const words = page.locator('.redaction-words');
    await words.getByRole('textbox').fill('Salim');
    await words.getByRole('button', { name: /^Read the words in pictures/ }).click();
    await expect(words.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await expect(words.getByRole('button', { name: /^Read the words in pictures/ })).toBeVisible();
  });
});

for (const locale of ['en', 'ar'] as const) {
  test(`the check can be used with a screen reader (${locale})`, async ({ page }) => {
    await check(page, 'leak-arabic-boxes', locale);
    await page.locator('.redaction-map').first().click();
    const { violations } = await new AxeBuilder({ page }).include('.redaction-check').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
}
