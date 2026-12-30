import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';

/** Edit Text: tap a paragraph, change its words, look at the page, save. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
});

test('a paragraph is changed on the page and in the saved file', async ({ page }) => {
  await page.goto('/?tool=edit-text');
  await page.locator('input[type=file][accept*=pdf]').first().setInputFiles('tests/fixtures/direction/chrome-spelling.pdf');
  const paragraphs = page.locator('.edit-text__paragraph');
  await expect(paragraphs).toHaveCount(5);
  await paragraphs.nth(4).click();
  const box = page.getByLabel('Text of the paragraph');
  await expect(box).toHaveValue('هذه الكلمات صحيحة: ضرورة. كتبوا. الأيام. أنه. هذا.');
  const before = await page.locator('.edit-text__page img').getAttribute('src');
  await box.fill('هذه الكلمات كبيرة.');
  await expect(page.locator('.edit-text__page img')).not.toHaveAttribute('src', before ?? '');
  await expect(page.getByRole('button', { name: 'Show the original' })).toBeVisible();

  const save = page.getByRole('button', { name: 'Save an edited copy (1)' });
  await save.click();
  const card = page.getByTestId('result-card');
  await expect(card).toContainText('Paragraphs changed: 1');
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /^Download/ }).first().click()]);
  expect(download.suggestedFilename()).toBe('chrome-spelling-edited.pdf');
  expect((await PDFDocument.load(readFileSync(await download.path()))).getPageCount()).toBe(1);
});

test('undo takes a change back, and the button to save goes away with the last one', async ({ page }) => {
  await page.goto('/?tool=edit-text');
  await page.locator('input[type=file][accept*=pdf]').first().setInputFiles('tests/fixtures/direction/chrome-spelling.pdf');
  await page.locator('.edit-text__paragraph').first().click();
  await page.getByLabel('Text of the paragraph').fill('');
  await expect(page.getByText('This paragraph will be deleted from the file.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(page.getByRole('button', { name: /^Save an edited copy/ })).toHaveCount(0);
  await expect(page.getByLabel('Text of the paragraph')).toHaveValue('تقرير المدرسه عن الرحلة');
});
