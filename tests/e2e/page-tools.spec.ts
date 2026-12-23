import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import * as mupdf from 'mupdf';

const FORM = path.resolve('tests/fixtures/forms/leave-request-en.pdf');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
});

async function open(page: Page, tool: string): Promise<Locator> {
  await page.goto(`/?tool=${tool}`);
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(FORM);
  const board = page.locator('.page-board__page');
  await expect(board).toBeVisible({ timeout: 20_000 });
  return board;
}

/** Draws from one place to another; both are parts of the page. */
async function draw(page: Page, board: Locator, from: readonly [number, number], to: readonly [number, number]): Promise<void> {
  await board.evaluate((el, y) => {
    const frame = el.parentElement;
    if (frame === null) return;
    frame.scrollTop = el.clientHeight * y - frame.clientHeight / 2;
    const place = el.getBoundingClientRect();
    window.scrollBy({ top: place.top + place.height * y - window.innerHeight / 2, behavior: 'instant' });
  }, from[1]);
  const box = await board.boundingBox();
  if (box === null) throw new Error('no page');
  const at = (p: readonly [number, number]): [number, number] => [box.x + p[0] * box.width, box.y + p[1] * box.height];
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
  await page.mouse.move(...at(to));
  await page.mouse.up();
}

async function save(page: Page): Promise<mupdf.PDFPage> {
  await page.locator('.page-work__run').click();
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 30_000 });
  const [download]: [Download, unknown] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /^Download/ }).first().click()]);
  const bytes = await fs.readFile(await download.path());
  return mupdf.PDFDocument.openDocument(bytes, 'application/pdf').loadPage(0) as unknown as mupdf.PDFPage;
}

test('words are highlighted, and a note is written, on the page itself', async ({ page }) => {
  const board = await open(page, 'mark-pdf');
  await expect(page.getByText('Reading the words on this page…')).toHaveCount(0, { timeout: 20_000 });
  await draw(page, board, [0.07, 0.146], [0.2, 0.146]);
  await expect(page.locator('.mark-list')).toContainText('Reason for leave');
  await page.getByRole('radio', { name: 'Note' }).click();
  await draw(page, board, [0.7, 0.6], [0.7, 0.6]);
  await expect(page.locator('.mark-list li')).toHaveCount(2);
  await page.locator('.mark-list textarea').last().fill('Please sign here');
  const marks = (await save(page)).getAnnotations();
  expect(marks.map((m) => m.getType())).toEqual(['Highlight', 'Text']);
  expect(marks[1]?.getContents()).toBe('Please sign here');
});

test('the empty places of a form become fields, and more can be drawn', async ({ page }) => {
  const board = await open(page, 'make-form');
  await expect(page.getByText(/Found 11 empty places/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('radio', { name: 'List' }).click();
  await draw(page, board, [0.1, 0.7], [0.5, 0.73]);
  await expect(page.locator('.form-spot')).toHaveCount(12);
  await page.getByLabel('Name of the field').fill('Branch');
  await page.getByLabel(/The choices/).fill('Muscat\nSohar');
  // One that is not wanted, chosen by touching it.
  await page.getByRole('button', { name: 'Tick box: Unpaid' }).focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.form-spot')).toHaveCount(11);
  const fields = (await save(page)).getWidgets().map((w) => w.getName());
  expect(fields).toContain('Employee name');
  expect(fields).toContain('Branch');
  expect(fields).not.toContain('Unpaid');
});

test('someone who lost their files is asked once, and gets them back the next time', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright’s WebKit has no private file store');
  const choose = (): Promise<void> => page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.resolve('tests/fixtures/arabic/libreoffice-report-3-pages.pdf'));
  page.on('dialog', (d) => { void d.accept(); });
  await page.goto('/?tool=organize');
  await choose();
  await expect(page.locator('.thumb-tile')).toHaveCount(3, { timeout: 20_000 });
  await page.reload();
  const offer = page.getByTestId('keep-files-offer');
  await expect(offer).toBeVisible();
  await offer.getByRole('button', { name: 'Yes, keep them' }).click();
  await expect(offer).toHaveCount(0);

  await choose();
  await expect(page.locator('.thumb-tile')).toHaveCount(3, { timeout: 20_000 });
  // Take out the first page, and leave without saving.
  const first = page.locator('.thumb-tile').first();
  if (!(await first.locator('.thumb-actions').isVisible())) await first.locator('.thumb-page-badge').click();
  await first.getByRole('button', { name: 'Delete page 1' }).click();
  await expect(page.locator('.thumb-tile')).toHaveCount(2);
  await page.waitForTimeout(900);
  await page.goto('/');
  await expect(offer).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore Last Session' }).click();
  await expect(page.locator('.tool-intro-title')).toContainText(/Organi[sz]e/, { timeout: 20_000 });
  await expect(page.locator('.thumb-tile')).toHaveCount(2, { timeout: 20_000 });
});
