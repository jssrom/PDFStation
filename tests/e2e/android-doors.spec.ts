import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import * as mupdf from 'mupdf';

/**
 * The page's side of the Android app, with stand-ins for the phone. The real app is tested on an Android
 * emulator by tests/android/app.mjs.
 */
const PDF = path.resolve('tests/fixtures/redaction/leak-black-box.pdf');

interface HandedOver { readonly how: string; readonly name: string; readonly type: string; readonly pieces: string[]; readonly message?: string }

async function openInApp(page: Page, waiting: string[]): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('pdftoolbox.locale', 'en');
    window.localStorage.setItem('pdfstation.spotlight.v55.dismissed', '1');
    const open = new Map<string, { name: string; type: string; pieces: string[] }>();
    const done: unknown[] = [];
    const finish = (how: string, id: string, message?: string): boolean => { done.push({ how, message, ...open.get(id) }); return open.delete(id); };
    Object.assign(window, {
      handedOver: done,
      PdfStationApp: {
        begin: (name: string, type: string) => { const id = String(done.length + open.size + 1); open.set(id, { name, type, pieces: [] }); return id; },
        write: (id: string, piece: string) => { open.get(id)?.pieces.push(piece); return open.has(id); },
        save: (id: string, message: string) => finish('save', id, message),
        share: (id: string) => finish('share', id),
        cancel: (id: string) => { finish('cancel', id); },
        print: (html: string, title: string) => { done.push({ how: 'print', name: title, type: 'text/html', pieces: [html] }); },
        theme: (dark: boolean) => { document.documentElement.dataset.bars = dark ? 'dark' : 'light'; },
      },
    });
  });
  const body = await fs.readFile(PDF);
  await page.route('**/__app/shared', async (route) => {
    const names = waiting.splice(0);
    await route.fulfill({ json: names.map((name, i) => ({ name, type: 'application/pdf', url: `/__app/shared/${String(i)}` })) });
  });
  await page.route('**/__app/shared/*', (route) => route.fulfill({ body, contentType: 'application/octet-stream' }));
  await page.goto('/');
}

const handedOver = (page: Page): Promise<HandedOver[]> => page.evaluate(() => (window as unknown as { handedOver: HandedOver[] }).handedOver);

test('files shared from another app open at once, also while the app is open', async ({ page }) => {
  const waiting = ['Contract عقد.pdf'];
  await openInApp(page, waiting);
  await expect(page.getByTestId('file-start')).toContainText('Contract عقد.pdf', { timeout: 20_000 });
  waiting.push('Second.pdf');
  await page.evaluate(() => { window.dispatchEvent(new Event('pdfstation:shared')); });
  await expect(page.getByTestId('file-start')).toContainText('Second.pdf', { timeout: 20_000 });
  await expect(page.locator('.file-start__file')).toHaveCount(2);
});

test('results go to Downloads and to the share menu through the app', async ({ page }) => {
  await openInApp(page, ['Contract.pdf']);
  await expect(page.getByTestId('file-start')).toBeVisible({ timeout: 20_000 });
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await page.locator('.file-start__grid button').filter({ hasText: /smaller|compress/i }).first().click();
  await page.locator('.sticky-action-bar .btn--primary').click();
  const card = page.getByTestId('result-card');
  await card.getByRole('button', { name: /^Download/ }).first().click();
  await expect.poll(async () => (await handedOver(page)).length, { timeout: 20_000 }).toBe(1);
  await card.getByRole('button', { name: /^(?:Share|Send by)/ }).first().click();
  await expect.poll(async () => (await handedOver(page)).length, { timeout: 20_000 }).toBe(2);
  const [saved, sent] = await handedOver(page);
  expect(saved).toMatchObject({ how: 'save', type: 'application/pdf', message: 'Saved in Downloads' });
  expect(sent).toMatchObject({ how: 'share', type: 'application/pdf' });
  for (const result of [saved, sent]) {
    expect(result?.name).toMatch(/\.pdf$/);
    const bytes = Buffer.concat((result?.pieces ?? []).map((piece) => Buffer.from(piece, 'base64')));
    expect(mupdf.Document.openDocument(bytes, 'application/pdf').countPages()).toBeGreaterThan(0);
  }
  expect(downloads).toBe(0);
});

test('the bars around the page follow the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openInApp(page, []);
  await expect(page.locator('html')).toHaveAttribute('data-bars', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-bars', 'light');
});
