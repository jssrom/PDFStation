import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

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
    await page.goto('/');

    const cspContent = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');

    expect(cspContent).toContain("connect-src 'none'");

    const leakageResults = await page.evaluate(async () => {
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

      let beaconBlocked = false;
      try {
        const sent = navigator.sendBeacon('https://example.com/leak', 'data');
        beaconBlocked = !sent;
      } catch {
        beaconBlocked = true;
      }

      return { fetchBlocked, xhrBlocked, beaconBlocked };
    });

    expect(leakageResults.fetchBlocked).toBe(true);
    expect(leakageResults.xhrBlocked).toBe(true);
    expect(leakageResults.beaconBlocked).toBe(true);
  });

  test('processes a real PDF in Airplane Mode with strictly 0 outbound requests', async ({
    context,
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const outboundRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('blob:') && !url.startsWith('data:')) {
        outboundRequests.push(`${req.method()} ${url}`);
      }
    });

    await context.setOffline(true);

    const pdfBytes = await buildRealPdfBuffer();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'sensitive-contract.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBytes,
    });

    await expect(page.getByText('sensitive-contract.pdf')).toBeVisible();
    await page.getByRole('button', { name: /بدء المعالجة|Process Locally/ }).click();
    await expect(page.getByTestId('result-card')).toBeVisible({ timeout: 15_000 });

    expect(outboundRequests).toEqual([]);
  });
});
