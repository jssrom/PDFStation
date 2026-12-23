import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';

/** Files far larger than usual: 1,000 pages and about 60 MB of data that cannot be squeezed. */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'once, on a computer with Chrome');

test('a file with 1,000 pages and 60 MB can be opened, joined and checked', async ({ page }, info) => {
  test.setTimeout(240_000);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 1000; i += 1) doc.addPage([595, 842]).drawText(`Page ${String(i)} of a very long file`, { x: 60, y: 780, size: 14, font });
  const noise = new Uint8Array(6_000_000);
  for (let i = 0, x = 1; i < noise.length; i += 1) { x = (x * 48271) % 2147483647; noise[i] = x & 255; }
  for (let i = 0; i < 10; i += 1) {
    noise[0] = i;
    await doc.attach(noise.slice(), `data-${String(i)}.bin`, { mimeType: 'application/octet-stream' });
  }
  // Playwright passes only small files by value, so this one goes through the disk.
  const file = info.outputPath('large.pdf');
  await (await import('node:fs/promises')).writeFile(file, await doc.save());

  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
  await page.goto('/?tool=merge');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(file);
  await expect(page.locator('.doc-item')).toContainText('1000 pages', { timeout: 60_000 });
  await page.locator('.sticky-action-bar .btn--primary').click();
  await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 120_000 });

  await page.goto('/?tool=check-redaction');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(file);
  await expect(page.locator('.redaction-words')).toBeVisible({ timeout: 120_000 });
});
