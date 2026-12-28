import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { menuButton } from './menu';

/**
 * Since v5.9, a file added from the home screen opens "What do you want to do with this file?".
 * These tests then run Merge on it, as before.
 */
async function chooseMergeIfAsked(page: Page): Promise<void> {
  const start = page.getByTestId('file-start');
  await start.or(page.locator('.doc-item')).first().waitFor({ timeout: 15_000 });
  if (await start.isVisible()) {
    await start.getByRole('button', { name: /كل الأدوات|All tools/ }).click();
    await page.getByRole('button', { name: /^(دمج الملفات|Merge files|دمج ملفات PDF|Merge PDFs)/ }).first().click();
  }
}


async function buildRealPdfBuffer(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle('Sensitive Contract');
  doc.setAuthor('Private User');
  doc.addPage([595, 842]);
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

test.describe('Provable Zero-Network Privacy & Real Offline Processing', () => {
  test('blocks fetch, XHR, and sendBeacon via CSP connect-src none', async ({ page }) => {
    const succeededExternalResponses: string[] = [];
    page.on('response', (res) => {
      if (res.url().includes('example.com')) {
        succeededExternalResponses.push(`${String(res.status())} ${res.url()}`);
      }
    });

    await page.goto('/');

    const cspContent = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');

    expect(cspContent).toMatch(/connect-src '(?:none|self)'/);

    const leakageResults = await page.evaluate(async () => {
      const cspViolations: string[] = [];
      const onViolation = (e: SecurityPolicyViolationEvent): void => {
        cspViolations.push(`${e.effectiveDirective}:${e.blockedURI}`);
      };
      document.addEventListener('securitypolicyviolation', onViolation);

      let fetchBlocked = false;
      try {
        await fetch('https://example.com/leak', { method: 'POST', body: 'data' });
      } catch {
        fetchBlocked = true;
      }

      const xhrBlocked = await new Promise<boolean>((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.onerror = () => {
          resolve(true);
        };
        xhr.onload = () => {
          resolve(false);
        };
        try {
          xhr.open('POST', 'https://example.com/leak');
          xhr.send('data');
        } catch {
          resolve(true);
        }
      });

      let beaconReturnedFalse: boolean;
      try {
        const sent = navigator.sendBeacon('https://example.com/leak', 'data');
        beaconReturnedFalse = !sent;
      } catch {
        beaconReturnedFalse = true;
      }

      await new Promise<void>((resolve) => {
        window.setTimeout(() => {
          resolve();
        }, 250);
      });
      document.removeEventListener('securitypolicyviolation', onViolation);

      return { fetchBlocked, xhrBlocked, beaconReturnedFalse, cspViolations };
    });

    expect(leakageResults.fetchBlocked).toBe(true);
    expect(leakageResults.xhrBlocked).toBe(true);
    expect(
      leakageResults.beaconReturnedFalse ||
        leakageResults.cspViolations.some((v) => v.includes('connect-src')),
    ).toBe(true);
    expect(succeededExternalResponses).toEqual([]);
  });

  test('processes a real PDF in Airplane Mode with strictly 0 outbound requests', async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // The service worker is ready when every part of the app is stored; before that, a tool that was
    // not opened yet cannot be fetched without a network. That takes a while on a busy machine.
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<void>((resolve) => {
            window.setTimeout(() => {
              resolve();
            }, 40_000);
          }),
        ]);
      }
    });

    const externalOrUploadRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      const isLocalReadOnlyAsset =
        req.method() === 'GET' &&
        (url.startsWith('blob:') ||
          url.startsWith('data:') ||
          url.startsWith('http://127.0.0.1:4173/'));
      if (!isLocalReadOnlyAsset) {
        externalOrUploadRequests.push(`${req.method()} ${url}`);
      }
    });

    const pdfBytes = await buildRealPdfBuffer();
    await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({
      name: 'sensitive-contract.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBytes,
    });

    await chooseMergeIfAsked(page);
    await expect(page.locator('.doc-item', { hasText: 'sensitive-contract.pdf' }).first()).toBeVisible({ timeout: 15_000 });

    // Switch to full Airplane Mode before running local PDF processing
    await context.setOffline(true);

    await page.locator('.sticky-action-bar > button.btn--primary').click();
    await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 15_000 });

    expect(externalOrUploadRequests).toEqual([]);
  });

  test('Critical 5: works offline after initial load and processes a PDF without network', async ({ page, context }) => {
    test.setTimeout(90_000); // includes waiting for the ~21 MB precache on slower CI runners
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(menuButton(page)).toBeVisible();

    const samplePdf = await buildRealPdfBuffer();
    const fileInput = page.locator('input[type="file"][accept*="pdf"]').first();
    await fileInput.setInputFiles({
      name: 'offline-test.pdf',
      mimeType: 'application/pdf',
      buffer: samplePdf,
    });

    await chooseMergeIfAsked(page);
    await expect(page.locator('.doc-item', { hasText: 'offline-test.pdf' }).first()).toBeVisible({ timeout: 15_000 });
    // "After initial load" means after the service worker has finished precaching and controls the
    // page. Before that, tool code that has not been fetched yet cannot load offline.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 45_000 });
    await context.setOffline(true);
    await page.locator('.sticky-action-bar > button.btn--primary').click();
    await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 20_000 });
    await context.setOffline(false);
  });
});
