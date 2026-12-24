import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Download, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

const FILES = path.resolve('tests/fixtures/office');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
});

/** Adds a file, presses the button of the tool and opens the file that comes back. */
async function convert(page: Page, tool: string, file: string, button: RegExp): Promise<{ readonly name: string; readonly part: (name: string) => string }> {
  await page.goto(`/?tool=${tool}`);
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.join(FILES, file));
  await page.getByRole('main').getByRole('button', { name: button }).last().click({ timeout: 20_000 });
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  const [download]: [Download, unknown] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /^Download/ }).first().click()]);
  const zip = unzipSync(new Uint8Array(await fs.readFile(await download.path())));
  return { name: download.suggestedFilename(), part: (name) => strFromU8(zip[name] ?? new Uint8Array()) };
}

test('a bank statement becomes one Excel sheet with numbers in it', async ({ page }) => {
  const { name, part } = await convert(page, 'extract-tables-csv', 'statement.pdf', /PDF to Excel/);
  expect(name).toMatch(/\.xlsx$/);
  expect(part('xl/workbook.xml').match(/<sheet /g)).toHaveLength(1);
  expect(part('xl/worksheets/sheet1.xml')).toContain('<v>1489.125</v>');
  await expect(page.getByTestId('result-card')).toContainText('XLSX');
});

test('slides keep their words, pictures and colours', async ({ page }) => {
  const { name, part } = await convert(page, 'pdf-to-powerpoint', 'slides.pdf', /PDF to PowerPoint/);
  expect(name).toMatch(/\.pptx$/);
  expect(part('ppt/slides/slide1.xml')).toContain('Our plan for the new year');
  expect(part('ppt/slides/slide2.xml').match(/<p:pic>/g)).toHaveLength(1);
});

test('a report comes to Word with its table and pictures', async ({ page }) => {
  const { name, part } = await convert(page, 'pdf-to-word', 'report.pdf', /PDF to Word/);
  expect(name).toMatch(/\.docx$/);
  const xml = part('word/document.xml');
  expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
  expect(xml.match(/<w:drawing>/g)).toHaveLength(3);
});
