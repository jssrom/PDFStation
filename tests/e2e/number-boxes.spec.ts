import { expect, test } from '@playwright/test';

/** A number can be typed key by key, and only then has to be within its limits. */
test('a number box keeps what is typed, and puts it right when the person is done', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
  await page.goto('/?tool=bubble-answer-sheet');
  const box = page.getByLabel('Number of Questions').first();
  const type = async (text: string): Promise<void> => { await box.click(); await box.press('ControlOrMeta+a'); await box.press('Delete'); await box.pressSequentially(text); };
  await type('50');
  await expect(box).toHaveValue('50');
  await box.blur();
  await expect(box).toHaveValue('50');
  await type('5');
  await expect(box).toHaveValue('5');
  await box.blur();
  await expect(box).toHaveValue('10');
});
