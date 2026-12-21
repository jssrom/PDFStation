/**
 * Suggestion 16 (v5.9): picture-comparison tests for Arabic output.
 *
 * Text checks cannot see what a reader sees: Arabic drawn backwards, letters not joined, a missing
 * font or a stamp in the wrong place all still "contain the right text". These tests run real tools
 * on the Arabic fixtures, render page 1 with MuPDF and compare it with an approved picture in
 * tests/visual-baselines/. A change of more than a small number of pixels fails.
 *
 * After an intended visual change, look at the new pictures and approve them with:
 *   UPDATE_VISUAL_BASELINES=1 npx vitest run tests/unit/arabicVisualRegression.test.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { executeOfficeToPdf } from '@core/engines/everyday/officeToPdfEngine';
import { executeQuickStamp } from '@core/engines/everyday/everydayEngine';
import { executeWatermarkAndNumbering } from '@core/engines/structural/arabicWatermarkEngine';
import { asDocumentId, type OutputArtifact } from '@core/types';

const ROOT = path.resolve(__dirname, '../..');
const FIXTURES = path.join(ROOT, 'tests/fixtures/arabic');
const BASELINES = path.join(ROOT, 'tests/visual-baselines');
const UPDATE = process.env.UPDATE_VISUAL_BASELINES === '1';
const ID = asDocumentId('visual');
const SLOW = { timeout: 60_000 };
const DPI = 60;

const toBuffer = (u8: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
};
const load = (file: string): ArrayBuffer => toBuffer(fs.readFileSync(file));
const font = (): ArrayBuffer => load(path.join(ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf'));

function firstPdf(out: readonly OutputArtifact[]): ArrayBuffer {
  const pdf = out.find((a) => a.mimeType === 'application/pdf');
  if (pdf === undefined) throw new Error('tool returned no PDF');
  return pdf.buffer;
}

interface Gray {
  readonly w: number;
  readonly h: number;
  readonly px: Uint8Array;
}

function toGray(pix: mupdf.Pixmap): Gray {
  const w = pix.getWidth();
  const h = pix.getHeight();
  const n = pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0);
  const src = pix.getPixels();
  const px = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    px[i] = n >= 3 ? Math.round(((src[i * n] ?? 0) * 299 + (src[i * n + 1] ?? 0) * 587 + (src[i * n + 2] ?? 0) * 114) / 1000) : (src[i * n] ?? 0);
  }
  return { w, h, px };
}

function renderPage1(pdf: ArrayBuffer): { readonly gray: Gray; readonly png: Uint8Array } {
  const doc = mupdf.Document.openDocument(new Uint8Array(pdf), 'application/pdf');
  const pix = doc.loadPage(0).toPixmap(mupdf.Matrix.scale(DPI / 72, DPI / 72), mupdf.ColorSpace.DeviceGray, false, true);
  return { gray: toGray(pix), png: pix.asPNG() };
}

function loadBaseline(file: string): Gray {
  const img = new mupdf.Image(fs.readFileSync(file));
  return toGray(img.toPixmap());
}

/** Share of pixels whose grey level differs by more than 64 (of 255). */
function diffShare(a: Gray, b: Gray): number {
  if (a.w !== b.w || a.h !== b.h) return 1;
  let changed = 0;
  for (let i = 0; i < a.px.length; i += 1) if (Math.abs((a.px[i] ?? 0) - (b.px[i] ?? 0)) > 64) changed += 1;
  return changed / a.px.length;
}

function expectMatchesBaseline(name: string, pdf: ArrayBuffer): void {
  const { gray, png } = renderPage1(pdf);
  const file = path.join(BASELINES, `${name}.png`);
  if (UPDATE || !fs.existsSync(file)) {
    if (!UPDATE && process.env.CI !== undefined) throw new Error(`Missing approved picture ${name}.png; run with UPDATE_VISUAL_BASELINES=1 and commit it.`);
    fs.mkdirSync(BASELINES, { recursive: true });
    fs.writeFileSync(file, png);
    return;
  }
  const share = diffShare(gray, loadBaseline(file));
  if (share > 0.004) fs.writeFileSync(path.join(BASELINES, `${name}.actual.png`), png);
  expect(share, `${name}: ${(share * 100).toFixed(2)}% of pixels changed (see ${name}.actual.png)`).toBeLessThanOrEqual(0.004);
}

describe('Arabic output looks the same as the approved pictures', () => {
  it('watermark "سري للغاية" and Arabic-Indic page numbers on the LibreOffice report', SLOW, async () => {
    const out = await executeWatermarkAndNumbering(
      {
        tool: 'watermark-and-number',
        documentId: ID,
        arabicFontBytes: font(),
        watermark: { text: 'سري للغاية', fontSize: 48, opacity: 0.25, position: 'diagonal', colorRgb: [0.7, 0.1, 0.1] },
        pageNumbers: { startAt: 1, format: 'arabic-indic', template: 'صفحة {n} من {total}', fontSize: 11, marginBottomPt: 24 },
        outputFileName: 'w.pdf',
      },
      { [ID]: load(path.join(FIXTURES, 'libreoffice-report-3-pages.pdf')) },
      () => undefined,
    );
    expectMatchesBaseline('watermark-arabic', firstPdf(out));
  });

  it('Gulf round seal with an Arabic label on the Chrome notice', SLOW, async () => {
    const out = await executeQuickStamp(
      {
        tool: 'quick-stamp',
        documentId: ID,
        stampKind: 'approved',
        customLabel: 'نسخة طبق الأصل',
        placement: 'bottom-left',
        applyToAllPages: false,
        targetPageNumber: 1,
        scale: 1,
        sealStyle: 'gulf-round-seal',
        arabicFontBytes: font(),
        outputFileName: 's.pdf',
      },
      { [ID]: load(path.join(FIXTURES, 'chrome-exam-notice.pdf')) },
      () => undefined,
    );
    expectMatchesBaseline('stamp-arabic-seal', firstPdf(out));
  });

  it('Word to PDF of the Arabic report (right-to-left text, table, header)', SLOW, async () => {
    const out = await executeOfficeToPdf(
      {
        tool: 'office-to-pdf',
        fileName: 'libreoffice-report.docx',
        fileBuffer: load(path.join(FIXTURES, 'libreoffice-report.docx')),
        arabicFontBytes: font(),
        outputFileName: 'o.pdf',
      },
      () => undefined,
    );
    expectMatchesBaseline('word-to-pdf-arabic', firstPdf(out));
  });
});
