import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boxOnPage, openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import { withSignsInPlace } from '@core/rendering/readerOrder';
import { drawBiDiText } from '@core/utils/bidiPdfDraw';

const ROOT = path.resolve(__dirname, '../..');

describe('older browsers', () => {
  const own = { withResolvers: Object.getOwnPropertyDescriptor(Promise, 'withResolvers'), transfer: Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'transferToFixedLength') };
  afterEach(() => {
    if (own.withResolvers !== undefined) Object.defineProperty(Promise, 'withResolvers', own.withResolvers);
    if (own.transfer !== undefined) Object.defineProperty(ArrayBuffer.prototype, 'transferToFixedLength', own.transfer);
  });

  it('get the two functions that PDF.js counts on', async () => {
    Reflect.deleteProperty(Promise, 'withResolvers');
    Reflect.deleteProperty(ArrayBuffer.prototype, 'transferToFixedLength');
    vi.resetModules();
    await import('@core/rendering/olderBrowsers');
    const late = (Promise as unknown as { withResolvers<T>(): { promise: Promise<T>; resolve(value: T): void } }).withResolvers<number>();
    late.resolve(7);
    await expect(late.promise).resolves.toBe(7);
    const bytes = (new Uint8Array([1, 2, 3]).buffer as unknown as { transferToFixedLength(n: number): ArrayBuffer }).transferToFixedLength(2);
    expect([...new Uint8Array(bytes)]).toEqual([1, 2]);
  });

  it('get them in the worker of PDF.js too, before it starts', () => {
    const worker = fs.readFileSync(path.join(ROOT, 'src/core/rendering/pdfjsWorker.ts'), 'utf8');
    expect(worker.indexOf('./olderBrowsers')).toBeGreaterThan(-1);
    expect(worker.indexOf('./olderBrowsers')).toBeLessThan(worker.indexOf('pdfjs-dist/legacy/'));
  });
});

describe('signs in Arabic lines', () => {
  // On the left what PDF.js 6 returns, on the right what the page says.
  it.each([
    ['نظام المشاريع CRM —', 'نظام المشاريع — CRM'],
    ['نظام CRM — جديد', 'نظام — CRM جديد'],
    ['نسخة — Excel 2021 مجانية', 'نسخة Excel 2021 — مجانية'],
    ['من ”Google Drive“ مباشرة', 'من “Google Drive” مباشرة'],
  ])('%s', (given, right) => {
    expect(withSignsInPlace(given)).toBe(right);
    expect(withSignsInPlace(right)).toBe(given);
  });

  it.each(['سري — للاستخدام الداخلي', 'اسم الملف Word Excel', '• البند الأول', '2026م — 2 رجب', 'الإصدار 1.0 – 2.0'])('%s stays', (text) => {
    expect(withSignsInPlace(text)).toBe(text);
  });

  it('are right in the text of a file', async () => {
    const out = await PDFDocument.create();
    out.registerFontkit(fontkit);
    const font = await out.embedFont(fs.readFileSync(path.join(ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf')), { subset: false });
    drawBiDiText(out.addPage([500, 100]), 'المشاريع — CRM', { x: 20, y: 50, size: 20, font });
    const doc = await openLocalPdfJsDocument(await out.save());
    const page = await doc.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => i.str ?? '').join('').normalize('NFKC');
    expect(text.replace(/\s+/g, ' ').trim()).toBe('المشاريع — CRM');
    expect(boxOnPage(page.getViewport({ scale: 2 }), [10, 20, 30, 40])).toEqual([20, 160, 60, 120]);
    await doc.destroy();
  });
});
