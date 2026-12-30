import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { menuButton } from './menu';

/** The way of a new visitor: open a file from the start page, see what can be done with it, and go on after the result. */
const SAMPLE = path.resolve('public/samples/arabic-sample.pdf');

async function start(page: Page, locale: 'en' | 'ar', address = '/'): Promise<void> {
  await page.addInitScript((l) => {
    window.localStorage.setItem('pdftoolbox.locale', l);
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  }, locale);
  await page.goto(address);
  await page.waitForLoadState('networkidle');
}
const openFromStart = (page: Page, files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]): Promise<void> => page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(files);
const problems = async (page: Page, part: string): Promise<readonly string[]> => (await new AxeBuilder({ page }).include(part).analyze()).violations.map((v) => v.id);

test('the start page stands alone, and in Arabic it leads to the Arabic repair', async ({ page }) => {
  await start(page, 'ar');
  await expect(page.locator('.dropzone')).toBeHidden();
  await page.locator('.studio-lead').click();
  await expect(page.locator('.tool-intro-title')).toHaveText('إصلاح اتجاه العربية');
  await expect(page.locator('.dropzone')).toBeVisible();
});

test('an Arabic file is checked by itself, repaired with one button, and goes on to the next tool', async ({ page }) => {
  await start(page, 'en');
  await openFromStart(page, SAMPLE);
  const arabic = page.getByTestId('arabic-in-file');
  await expect(arabic).toContainText('The Arabic in this file can be fixed', { timeout: 30_000 });
  await expect(arabic).toContainText('5 spelling mistakes, 3 words in another font, two kinds of digits');
  expect(await problems(page, '[data-testid="file-start"]')).toEqual([]);

  await arabic.getByRole('button', { name: 'See and fix' }).click();
  const panel = page.getByTestId('fix-direction');
  await panel.getByRole('button', { name: /Fix everything \(\d+\)/ }).click();
  await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: /Continue with another tool/ }).click();
  const next = page.getByTestId('file-start');
  await expect(next).toContainText('What do you want to do with the result?', { timeout: 20_000 });
  await expect(next).toContainText('arabic-sample-rtl.pdf');
  await expect(arabic).toHaveCount(0);
  await next.getByRole('button', { name: /Compress PDF/ }).click();
  await expect(page.locator('.tool-intro-title')).toHaveText('Compress PDF');
  await expect(page.locator('main')).toContainText('arabic-sample-rtl.pdf');
  await expect(page.locator('main')).toContainText('There are no big pictures in this file');
});

test('a photo opened on the start page is asked about, and becomes a PDF', async ({ page }) => {
  await start(page, 'en');
  await openFromStart(page, path.resolve('public/icons/icon-512.png'));
  const ask = page.getByTestId('picture-start');
  await expect(ask).toContainText('icon-512.png');
  expect(await problems(page, '[data-testid="picture-start"]')).toEqual([]);
  await ask.getByRole('button', { name: /Images to PDF/ }).click();
  await page.locator('.sticky-action-bar .btn--primary').click();
  await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 30_000 });
});

test('a photo can go straight to the tool that straightens it', async ({ page }) => {
  await start(page, 'en');
  await openFromStart(page, path.resolve('public/icons/icon-512.png'));
  await page.getByTestId('picture-start').getByRole('button', { name: /Straighten a Photo of a Page/ }).click();
  await expect(page.locator('main canvas').first()).toBeVisible({ timeout: 20_000 });
});

test('a Word file opens the tool that turns it into a PDF, and an old one is explained', async ({ page }) => {
  await start(page, 'en');
  await openFromStart(page, path.resolve('tests/fixtures/arabic/libreoffice-report.docx'));
  await expect(page.locator('.tool-intro-title')).toHaveText('Word, Excel & PowerPoint to PDF');
  await expect(page.locator('main')).toContainText('libreoffice-report.docx');
  await expect(page.locator('.sticky-action-bar .btn--primary')).toBeEnabled();

  await page.goto('/');
  await openFromStart(page, { name: 'old.doc', mimeType: 'application/msword', buffer: Buffer.from('x') });
  await expect(page.getByText('is in the old Office format')).toBeVisible();
});

test('a search that finds nothing shows the most used tools instead', async ({ page }) => {
  await start(page, 'en');
  await page.keyboard.press('Control+k');
  await page.locator('.command-input').fill('zzzzqqqq');
  await expect(page.locator('.command-palette')).toContainText('No tool with these words');
  await expect(page.locator('.command-list [role="option"]')).toHaveCount(5);
  // Enter never opens something nobody asked for.
  await page.keyboard.press('Enter');
  await expect(page.locator('.command-palette')).toBeVisible();
});

test('the question about keeping files is asked once, also when nobody answers', async ({ page }) => {
  page.on('dialog', (d) => { void d.accept(); });
  await start(page, 'en', '/?tool=organize');
  await openFromStart(page, SAMPLE);
  await expect(page.locator('.thumb-tile')).toHaveCount(2, { timeout: 20_000 });
  await page.reload();
  await expect(page.getByTestId('keep-files-offer')).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('keep-files-offer')).toHaveCount(0);
});

test('one search and one Settings button, and the full list starts with the most used tools', async ({ page, isMobile }) => {
  await start(page, 'en');
  await expect(page.getByRole('button', { name: /Search/ })).toHaveCount(1);
  await menuButton(page).click();
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveCount(0);

  await page.getByRole('button', { name: /All Tools/ }).first().click();
  await expect(page.getByRole('group', { name: 'Most used' }).locator('.tool-tab')).toHaveCount(16);
  if (!isMobile) return;
  // On phones the list is a sheet over the start page, which stays as it is.
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.studio-lead')).toBeVisible();
});

test('the Arabic tools try themselves on an Arabic sample', async ({ page }) => {
  await start(page, 'ar', '/?tool=fix-arabic-direction');
  await page.getByRole('button', { name: 'جرّب بملف تجريبي' }).click();
  await expect(page.getByTestId('fix-direction').getByRole('button', { name: /أصلح كل شيء/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('fix-direction')).toContainText('5 أخطاء إملائية');
});
