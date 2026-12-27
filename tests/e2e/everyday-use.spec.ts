import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

/** Audit of December 2026: steps people take every day that unit tests cannot see. */
const REPORT = path.resolve('tests/fixtures/arabic/libreoffice-report-3-pages.pdf');

async function open(page: Page, tool: string): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
  });
  await page.goto(`/?tool=${tool}`);
  await page.waitForLoadState('networkidle');
}

async function addReport(page: Page): Promise<void> {
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(REPORT);
  await expect(page.locator('.doc-item')).toHaveCount(1);
}

/** On phones the buttons of a page card show after a tap on the card; with a mouse they always show. */
async function showPageButtons(page: Page, pageNumber: number): Promise<void> {
  const actions = page.locator('.thumb-tile').nth(pageNumber - 1).locator('.thumb-actions');
  if (!(await actions.isVisible())) await page.locator('.thumb-tile').nth(pageNumber - 1).locator('.thumb-page-badge').click();
  await expect(actions).toBeVisible();
}

test('a file dropped on the drop area is added once', async ({ page }) => {
  await open(page, 'merge');
  await page.locator('.dropzone').first().evaluate((zone) => {
    const data = new DataTransfer();
    data.items.add(new File(['%PDF-1.4 not a real file'], 'dropped.pdf', { type: 'application/pdf' }));
    for (const type of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(page.locator('.doc-item')).toHaveCount(1);
  await page.waitForTimeout(700);
  await expect(page.locator('.doc-item')).toHaveCount(1);
});

test('every button on a page card can be pressed', async ({ page }) => {
  await open(page, 'organize');
  await addReport(page);
  await expect(page.locator('.thumb-tile')).toHaveCount(3);
  for (const n of [1, 2, 3]) {
    await showPageButtons(page, n);
    const covered = await page.locator('.thumb-tile').nth(n - 1).locator('.thumb-actions button').evaluateAll((buttons) =>
      buttons
        .filter((button) => {
          button.scrollIntoView({ block: 'center' });
          const box = button.getBoundingClientRect();
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return top === null || !(button === top || button.contains(top));
        })
        .map((button) => button.getAttribute('aria-label')),
    );
    expect(covered).toEqual([]);
  }
});

test('a page that carries its own rotation is shown upright, as every reader shows it', async ({ page }) => {
  await open(page, 'organize');
  // Portrait paper with /Rotate 90, 180, 270 and 360: page 1 is shown landscape, page 2 portrait.
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.resolve('tests/fixtures/arabic/weasyprint-habibi-rotated.pdf'));
  await expect(page.locator('.thumb-tile canvas').first()).toBeVisible();
  await expect.poll(() => page.locator('.thumb-tile canvas').evaluateAll((all) => all.slice(0, 2).map((c) => (c as HTMLCanvasElement).width > (c as HTMLCanvasElement).height))).toEqual([true, false]);
});

test('scans are shown, whichever way their pictures are stored', async ({ page }) => {
  await open(page, 'organize');
  // JPEG 2000 on the left (yellow in blue), JBIG2 on the right (white in black). Each needs a decoder of its own.
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles(path.resolve('tests/fixtures/scans/two-kinds-of-picture.pdf'));
  const canvas = page.locator('.thumb-tile canvas').first();
  await expect(canvas).toBeVisible();
  const colourAt = (x: number, y: number): Promise<string> => canvas.evaluate((c, [fx, fy]) => {
    const own = c as HTMLCanvasElement;
    const [r = 0, g = 0, b = 0] = own.getContext('2d')?.getImageData(Math.floor(own.width * fx), Math.floor(own.height * fy), 1, 1).data ?? [];
    return r > 200 && g > 200 && b > 200 ? 'white' : r + g + b < 90 ? 'black' : b > r ? 'blue' : 'yellow';
  }, [x, y] as const);
  await expect.poll(async () => [await colourAt(0.1, 0.5), await colourAt(0.25, 0.5), await colourAt(0.6, 0.5), await colourAt(0.75, 0.5)]).toEqual(['blue', 'yellow', 'black', 'white']);
});

test('Undo after Continue brings back deleted and turned pages as they were', async ({ page }) => {
  await open(page, 'organize');
  await addReport(page);
  await showPageButtons(page, 1);
  await page.getByRole('button', { name: 'Rotate page 1', exact: true }).click();
  await showPageButtons(page, 3);
  await page.getByRole('button', { name: 'Delete page 3', exact: true }).click();
  await expect(page.locator('.thumb-tile')).toHaveCount(2);
  await page.locator('.sticky-action-bar .btn--primary').first().click();
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByRole('button', { name: /Continue with another tool/ }).first().click();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(page.locator('.thumb-tile')).toHaveCount(2);
  await expect(page.locator('.thumb-rot-badge')).toHaveText(['90°']);
});

test('auto-clear empties typed text when its time is up', async ({ page }) => {
  await page.clock.install();
  await open(page, 'letter-templates');
  const field = page.locator('.tool-panel input[type="text"]').first();
  await field.fill('Aisha Private');
  await page.getByTestId('header-menu-button').click();
  await page.getByRole('tab', { name: 'Privacy' }).click();
  await page.locator('select').filter({ has: page.locator('option[value="10"]') }).first().selectOption('10');
  await page.getByTestId('header-menu-button').click();
  await page.clock.runFor(11 * 60_000);
  await expect.poll(() => page.locator('input[type="text"], textarea').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value).filter((v) => v.includes('Private')).length)).toBe(0);
});

test('the result offers a few clear buttons, and Clear All is far from Run', async ({ page }) => {
  await open(page, 'compress');
  await addReport(page);
  // The name and the size are written once, and the Run button only says what it does.
  await expect(page.locator('main').getByText('libreoffice-report-3-pages.pdf')).toHaveCount(1);
  await expect(page.locator('main').getByText('64 KB')).toHaveCount(1);
  await expect(page.locator('.sticky-action-bar button')).toHaveText(['Compress PDF']);
  await page.locator('.sticky-action-bar .btn--primary').click();
  const card = page.getByTestId('result-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  const choices = await card.locator('.result-primary-actions button').allInnerTexts();
  expect(choices.length).toBeLessThanOrEqual(3);
  expect(choices[0]?.trim()).toBe('Download');
  // Everything else is folded: only the page picture is another button.
  await expect(card.locator('button:visible')).toHaveCount(choices.length + 1);
  // On phones it is in the menu beside the tool's name.
  const more = page.getByRole('button', { name: 'More for this tool' });
  if (await more.isVisible()) {
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Clear All' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
  } else await expect(page.locator('.tool-intro').getByRole('button', { name: 'Clear All' })).toBeVisible();
});

test('the first-visit tour moves on by itself, and phones hear nothing about dragging', async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem('pdftoolbox.locale', 'en'); });
  await page.goto('/?tool=compress');
  await page.waitForLoadState('networkidle');
  const tour = page.getByRole('region', { name: 'Quick intro spotlight' });
  await expect(tour).toContainText('Start with a file');
  if (await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)) await expect(tour).not.toContainText(/drop|click/i);
  await addReport(page);
  await expect(tour).toContainText('Now press the big button');
  await page.locator('.sticky-action-bar .btn--primary').click();
  await expect(tour).toContainText('Your file is ready', { timeout: 60_000 });
  await tour.getByRole('button', { name: 'Got it' }).click();
  await expect(tour).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(tour).toHaveCount(0);
});

test('tool modes slide in one row on phones, with the chosen one in view', async ({ page }) => {
  await open(page, 'remove-blank-pages');
  const row = page.getByRole('tablist');
  await expect(row.getByRole('tab', { selected: true })).toBeInViewport();
  const tops = await row.getByRole('tab').evaluateAll((tabs) => tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
  if (await page.evaluate(() => window.innerWidth <= 700)) expect(new Set(tops).size).toBe(1);
});

test('a damaged file is flagged when it is added, with the fix beside it', async ({ page }) => {
  await open(page, 'compress');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 cut off') });
  const row = page.locator('.file-row');
  await expect(row).toContainText('damaged');
  await row.getByRole('button', { name: 'Repair' }).click();
  await expect(page.locator('.tool-intro-title')).toHaveText(/Repair/);
});

test('search understands everyday words', async ({ page }) => {
  await open(page, 'merge');
  for (const [words, tool] of [['باسورد', 'Protect with Password'], ['حذف صفحة', 'Organize & Rotate Pages'], ['تفريغ', 'Read Text in Scans & Photos'], ['make it smaller', 'Compress PDF']] as const) {
    await page.keyboard.press('Control+k');
    await page.locator('.command-input').fill(words);
    await expect(page.locator('.command-list [role="option"]').first()).toContainText(tool);
    await page.keyboard.press('Escape');
  }
});

test('the page jumps to the result after Run', async ({ page }) => {
  await open(page, 'compress');
  await addReport(page);
  await page.locator('.sticky-action-bar .btn--primary').click();
  const download = page.getByTestId('result-card').getByRole('button', { name: 'Download', exact: true });
  await expect(download).toBeVisible({ timeout: 60_000 });
  await expect(download).toBeInViewport();
  await expect(page.locator('.result-title')).toBeInViewport();
});

test('phones show two pages in a row, with buttons on the page that was tapped', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await open(page, 'organize');
  await addReport(page);
  const [first, second, third] = await page.locator('.thumb-tile').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, right: r.right })));
  // To the nearest pixel: browsers place cards with tiny fractions.
  expect(Math.abs((second?.y ?? 0) - (first?.y ?? 0))).toBeLessThan(1);
  expect(third?.y).toBeGreaterThan(first?.y ?? 0);
  expect(second?.right).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  await expect(page.locator('.thumb-actions:visible')).toHaveCount(0);
  await showPageButtons(page, 2);
  await expect(page.locator('.thumb-actions:visible')).toHaveCount(1);
  // The buttons follow the page when it moves.
  await page.getByRole('button', { name: 'Move page 2 earlier' }).click();
  await expect(page.locator('.thumb-tile').first().locator('.thumb-actions')).toBeVisible();
});

test('the menu has three short parts', async ({ page }) => {
  await open(page, 'merge');
  await page.getByTestId('header-menu-button').click();
  await expect(page.locator('.menu-tabs').getByRole('tab')).toHaveText(['Appearance', 'Privacy', 'About'], { useInnerText: true });
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  await page.getByRole('tab', { name: 'Appearance' }).press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Privacy' })).toBeFocused();
  await expect(page.getByTestId('privacy-badge')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveCount(0);
});

test('a search such as "under 2 MB" opens the tool with that size filled in', async ({ page }) => {
  await open(page, 'merge');
  await page.keyboard.press('Control+k');
  await page.locator('.command-input').fill('under 1.5 mb');
  await expect(page.locator('.command-list [role="option"]').first()).toContainText('Make the file smaller than 1.5 MB');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tool-intro-title')).toHaveText('Compress PDF');
  await expect(page.locator('.tool-panel input[type="number"]').first()).toHaveValue('1.5');
});

test('the home page leads to Check Redaction, and a link can choose the language', async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1'); });
  await page.goto('/?lang=ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.goto('/?lang=en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('.intent-card')).toHaveCount(8);
  await page.locator('.studio-lead').click();
  await expect(page.locator('.tool-intro-title')).toHaveText('Check Redaction');
});

test('after a download people are asked whether it worked, and nothing is sent', async ({ page }) => {
  await open(page, 'compress');
  await addReport(page);
  await page.locator('.sticky-action-bar .btn--primary').click();
  const card = page.getByTestId('result-card');
  await card.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 60_000 });
  const question = card.getByRole('group', { name: 'Did it work?' });
  await expect(question).toContainText('Your answer is not sent anywhere.');
  await question.getByRole('button', { name: 'No' }).click();
  await question.getByRole('button', { name: 'Tell us' }).click();
  await expect(page.getByRole('dialog')).toContainText('Exact draft that will open in GitHub');
});

test('on an iPhone or iPad, "Install the app" shows the three steps', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' });
  });
  await page.goto('/');
  test.skip(browserName === 'chromium' && (await page.getByRole('button', { name: 'Install the app' }).count()) === 0, 'installed or not offered');
  await page.getByRole('button', { name: 'Install the app' }).click();
  await expect(page.getByRole('dialog', { name: 'Install the app' }).getByRole('listitem')).toHaveCount(3);
});

test('a page for a tool leads into the app, in its own language', async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1'); });
  await page.goto('/ar/tools/merge/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('دمج ملفات PDF');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDFs');
  await page.getByRole('link', { name: /Open the tool/ }).click();
  await expect(page.locator('.tool-intro-title')).toHaveText('Merge PDFs');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('Arabic typed into the boxes of a form is in the saved file', async ({ page }) => {
  const blank = await PDFDocument.create();
  const paper = blank.addPage([420, 300]);
  for (const [i, name] of ['Name', 'City'].entries()) {
    const box = blank.getForm().createTextField(name);
    box.addToPage(paper, { x: 40, y: 220 - i * 50, width: 340, height: 26 });
  }
  await open(page, 'fill-acroform');
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({ name: 'form.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await blank.save()) });
  await page.getByLabel('Name', { exact: true }).fill('محمد بن أحمد');
  await page.getByLabel('City', { exact: true }).fill('مسقط Muscat 113');
  await page.getByRole('button', { name: 'Editable copy' }).or(page.getByRole('radio', { name: 'Editable copy' })).first().click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('محمد بن أحمد');
  await page.getByRole('button', { name: 'Fill Real AcroForm Fields', exact: true }).last().click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download', exact: true }).click()]);
  const saved = await PDFDocument.load(fs.readFileSync(await download.path()));
  expect(saved.getForm().getTextField('Name').getText()).toBe('محمد بن أحمد');
  expect(saved.getForm().getTextField('City').getText()).toBe('مسقط Muscat 113');
});
